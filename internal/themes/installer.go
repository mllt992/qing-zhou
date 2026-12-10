package themes

import (
	"archive/zip"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	MaxZIPBytes          = 32 << 20 // 32 MiB compressed ZIP cap
	MaxUncompressedBytes = 50 << 20 // 50 MiB total extracted bytes cap
	MaxSingleFileBytes   = 20 << 20 // 20 MiB single file cap
	MaxFiles             = 512      // file count cap against zip bombs
	metaFileName         = ".qz-meta.json"
)

// InstallOptions controls verification and provenance metadata during installation.
type InstallOptions struct {
	ExpectedSHA256 string
	ExpectedTheme  *ThemeRef
	Source         string // "catalog" | "upload" | "local"
	Verified       bool
}

type storedMeta struct {
	Manifest    Manifest `json:"manifest"`
	SHA256      string   `json:"sha256"`
	InstalledAt int64    `json:"installed_at"`
	Source      string   `json:"source"`
	Verified    bool     `json:"verified"`
	FileCount   int      `json:"file_count"`
	TotalBytes  int64    `json:"total_bytes"`
}

// Manager owns the on-disk theme directory (<ThemesDir>/<id>/<version>/).
type Manager struct {
	dir         string
	catalogURL  string
	tokenFn     func() string
	mu          sync.RWMutex
	catMu       sync.Mutex
	catCache    *Catalog
	catCachedAt time.Time
	jobMu       sync.RWMutex
	job         InstallJobStatus
}

// NewManager constructs a theme Manager rooted at dir.
func NewManager(dir, catalogURL string, tokenFn func() string) *Manager {
	return &Manager{
		dir:        dir,
		catalogURL: strings.TrimSpace(catalogURL),
		tokenFn:    tokenFn,
		job:        InstallJobStatus{Status: "idle"},
	}
}

// Dir returns the configured root directory for installed themes.
func (m *Manager) Dir() string { return m.dir }

// ThemeDir returns the on-disk directory path for a validated (id, version) pair.
func (m *Manager) ThemeDir(id, version string) (string, error) {
	if err := ValidateID(id); err != nil {
		return "", err
	}
	if err := ValidateVersion(version); err != nil {
		return "", err
	}
	return filepath.Join(m.dir, id, version), nil
}

// InstallFromZIP verifies, extracts safely into a staging dir, and atomically publishes a theme bundle.
func (m *Manager) InstallFromZIP(zipPath string, opts InstallOptions) (*InstalledTheme, error) {
	if m.dir == "" {
		return nil, errors.New("未配置主题存储目录")
	}
	digest, err := fileSHA256(zipPath)
	if err != nil {
		return nil, fmt.Errorf("读取主题包失败: %w", err)
	}
	if exp := strings.ToLower(strings.TrimSpace(opts.ExpectedSHA256)); exp != "" {
		if subtle.ConstantTimeCompare([]byte(digest), []byte(exp)) != 1 {
			return nil, fmt.Errorf("%w: 期望 %s，实际 %s", ErrChecksumMismatch, exp, digest)
		}
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	if err := os.MkdirAll(m.dir, 0o755); err != nil {
		return nil, fmt.Errorf("创建主题目录失败: %w", err)
	}

	stageDir := filepath.Join(m.dir, ".staging-"+randHex(8))
	if err := os.MkdirAll(stageDir, 0o755); err != nil {
		return nil, fmt.Errorf("创建临时解压目录失败: %w", err)
	}
	defer os.RemoveAll(stageDir)

	fileCount, totalBytes, err := extractSafeZIP(zipPath, stageDir)
	if err != nil {
		return nil, err
	}

	manifest, err := readAndValidateManifest(stageDir)
	if err != nil {
		return nil, err
	}

	if exp := opts.ExpectedTheme; exp != nil && (manifest.ID != exp.ID || manifest.Version != exp.Version) {
		return nil, fmt.Errorf("主题包清单(%s@%s)与目录声明(%s@%s)不一致", manifest.ID, manifest.Version, exp.ID, exp.Version)
	}

	entryAbs := filepath.Join(stageDir, filepath.FromSlash(manifest.Entry))
	st, err := os.Stat(entryAbs)
	if err != nil || st.IsDir() || st.Size() == 0 {
		return nil, fmt.Errorf("%w: 入口文件 %q 不存在或为空", ErrInvalidManifest, manifest.Entry)
	}

	// Auto-detect preview image if not explicitly listed in theme.json.
	if manifest.Preview == "" {
		for _, cand := range []string{"preview.webp", "preview.png", "preview.jpg"} {
			if pst, err := os.Stat(filepath.Join(stageDir, cand)); err == nil && !pst.IsDir() {
				manifest.Preview = cand
				break
			}
		}
	} else {
		if pst, err := os.Stat(filepath.Join(stageDir, filepath.FromSlash(manifest.Preview))); err != nil || pst.IsDir() {
			manifest.Preview = ""
		}
	}

	targetDir, err := m.ThemeDir(manifest.ID, manifest.Version)
	if err != nil {
		return nil, err
	}

	// Existing version check: identical digest is idempotent only when the
	// on-disk tree still matches the metadata. A missing or truncated asset
	// is republished from the verified staging directory. A different digest
	// is always rejected, including after the version was deleted.
	if existing, err := m.loadMetaLocked(targetDir); err == nil {
		if subtle.ConstantTimeCompare([]byte(existing.SHA256), []byte(digest)) != 1 {
			return nil, fmt.Errorf("%w (%s@%s)", ErrVersionConflict, manifest.ID, manifest.Version)
		}
		if installationIntact(targetDir, existing) {
			if opts.Verified && !existing.Verified {
				existing.Verified = true
				if err := writeMetaFile(targetDir, existing); err != nil {
					return nil, fmt.Errorf("更新主题验证标记失败: %w", err)
				}
			}
			it := metaToInstalled(existing)
			return &it, nil
		}
		if existing.Verified {
			opts.Verified = true
		}
	} else if err := m.tombstoneConflict(manifest.ID, manifest.Version, digest); err != nil {
		return nil, err
	}

	src := opts.Source
	if src == "" {
		src = "local"
	}
	meta := storedMeta{
		Manifest:    *manifest,
		SHA256:      digest,
		InstalledAt: time.Now().Unix(),
		Source:      src,
		Verified:    opts.Verified,
		FileCount:   fileCount,
		TotalBytes:  totalBytes,
	}
	if err := writeMetaFile(stageDir, meta); err != nil {
		return nil, fmt.Errorf("写入主题元数据失败: %w", err)
	}

	if err := publishStaged(stageDir, targetDir); err != nil {
		return nil, err
	}

	it := metaToInstalled(meta)
	return &it, nil
}

// MarkVerified marks an already-installed theme version as catalog-verified without
// re-extracting the ZIP, provided its stored SHA-256 digest matches expectedSHA.
func (m *Manager) MarkVerified(id, version, expectedSHA string) (*InstalledTheme, error) {
	exp := strings.ToLower(strings.TrimSpace(expectedSHA))
	if exp == "" {
		return nil, ErrChecksumMismatch
	}
	dir, err := m.ThemeDir(id, version)
	if err != nil {
		return nil, ErrThemeNotFound
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	meta, err := m.loadMetaLocked(dir)
	if err != nil {
		return nil, ErrThemeNotFound
	}
	if subtle.ConstantTimeCompare([]byte(meta.SHA256), []byte(exp)) != 1 {
		return nil, ErrChecksumMismatch
	}
	if !meta.Verified {
		meta.Verified = true
		if err := writeMetaFile(dir, meta); err != nil {
			return nil, err
		}
	}
	it := metaToInstalled(meta)
	return &it, nil
}

// Get returns metadata for an installed theme version and verifies its entry file exists.
func (m *Manager) Get(id, version string) (*InstalledTheme, error) {
	dir, err := m.ThemeDir(id, version)
	if err != nil {
		return nil, ErrThemeNotFound
	}
	m.mu.RLock()
	defer m.mu.RUnlock()
	meta, err := m.loadMetaLocked(dir)
	if err != nil {
		return nil, ErrThemeNotFound
	}
	entryAbs := filepath.Join(dir, filepath.FromSlash(meta.Manifest.Entry))
	if st, err := os.Stat(entryAbs); err != nil || st.IsDir() || st.Size() == 0 {
		return nil, ErrThemeNotFound
	}
	it := metaToInstalled(meta)
	return &it, nil
}

// List scans ThemesDir for all valid installed theme versions.
func (m *Manager) List() ([]InstalledTheme, error) {
	if m.dir == "" {
		return []InstalledTheme{}, nil
	}
	idEntries, err := os.ReadDir(m.dir)
	if err != nil {
		if os.IsNotExist(err) {
			return []InstalledTheme{}, nil
		}
		return nil, err
	}
	out := make([]InstalledTheme, 0)
	for _, idEnt := range idEntries {
		if !idEnt.IsDir() || strings.HasPrefix(idEnt.Name(), ".") {
			continue
		}
		if ValidateID(idEnt.Name()) != nil {
			continue
		}
		verEntries, err := os.ReadDir(filepath.Join(m.dir, idEnt.Name()))
		if err != nil {
			continue
		}
		for _, verEnt := range verEntries {
			if !verEnt.IsDir() || strings.HasPrefix(verEnt.Name(), ".") {
				continue
			}
			if it, err := m.Get(idEnt.Name(), verEnt.Name()); err == nil {
				out = append(out, *it)
			}
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].ID != out[j].ID {
			return out[i].ID < out[j].ID
		}
		if out[i].InstalledAt != out[j].InstalledAt {
			return out[i].InstalledAt > out[j].InstalledAt
		}
		return out[i].Version > out[j].Version
	})
	return out, nil
}

func (m *Manager) installedRef(ref ThemeRef) (ThemeRef, error) {
	if ref.IsBuiltin() {
		return ThemeRef{}, nil
	}
	if m == nil {
		return ThemeRef{}, ErrThemeNotFound
	}
	it, err := m.Get(ref.ID, ref.Version)
	if err != nil {
		return ThemeRef{}, err
	}
	return ThemeRef{ID: it.ID, Version: it.Version}, nil
}

// delete removes an installed theme version unless it matches any protected ThemeRef.
func (m *Manager) delete(id, version string, protected ...ThemeRef) error {
	ref := ThemeRef{ID: id, Version: version}
	for _, p := range protected {
		if !p.IsBuiltin() && p.Equal(ref) {
			return ErrThemeProtected
		}
	}
	dir, err := m.ThemeDir(id, version)
	if err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, err := os.Stat(dir); os.IsNotExist(err) {
		return ErrThemeNotFound
	}
	digest := ""
	if meta, metaErr := m.loadMetaLocked(dir); metaErr == nil {
		digest = meta.SHA256
	}
	// Record the digest before removing files. A crash in between still
	// refuses a later upload of different bytes at the same version.
	if err := m.recordTombstone(id, version, digest); err != nil {
		return err
	}
	if err := os.RemoveAll(dir); err != nil {
		return err
	}
	// Best-effort prune empty parent <id> directory.
	parent := filepath.Dir(dir)
	if entries, err := os.ReadDir(parent); err == nil && len(entries) == 0 {
		_ = os.Remove(parent)
	}
	return nil
}

func (m *Manager) loadMetaLocked(dir string) (storedMeta, error) {
	var meta storedMeta
	raw, err := os.ReadFile(filepath.Join(dir, metaFileName))
	if err != nil {
		return meta, err
	}
	if err := json.Unmarshal(raw, &meta); err != nil {
		return meta, err
	}
	if err := ValidateManifest(&meta.Manifest); err != nil {
		return meta, err
	}
	if err := metaMatchesDir(dir, meta); err != nil {
		return meta, err
	}
	return meta, nil
}

func metaMatchesDir(dir string, meta storedMeta) error {
	version := filepath.Base(dir)
	id := filepath.Base(filepath.Dir(dir))
	if meta.Manifest.ID != id || meta.Manifest.Version != version {
		return fmt.Errorf("%w: 元数据声明 %s@%s，目录为 %s@%s", ErrInvalidManifest, meta.Manifest.ID, meta.Manifest.Version, id, version)
	}
	return nil
}

func writeMetaFile(dir string, meta storedMeta) error {
	b, err := json.MarshalIndent(meta, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".qz-meta-*.tmp")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()
	if _, err := tmp.Write(b); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Chmod(tmpPath, 0o644); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, filepath.Join(dir, metaFileName)); err != nil {
		return err
	}
	cleanup = false
	return nil
}

func metaToInstalled(meta storedMeta) InstalledTheme {
	it := InstalledTheme{
		ID:                   meta.Manifest.ID,
		Version:              meta.Manifest.Version,
		Name:                 meta.Manifest.Name,
		Author:               meta.Manifest.Author,
		Description:          meta.Manifest.Description,
		APIContract:          meta.Manifest.APIContract,
		Entry:                meta.Manifest.Entry,
		Pages:                meta.Manifest.Pages,
		Capabilities:         meta.Manifest.Capabilities,
		RequiresCapabilities: meta.Manifest.RequiresCapabilities,
		MinQingzhou:          meta.Manifest.MinQingzhou,
		SHA256:               meta.SHA256,
		InstalledAt:          meta.InstalledAt,
		Source:               meta.Source,
		Verified:             meta.Verified,
		FileCount:            meta.FileCount,
		TotalBytes:           meta.TotalBytes,
	}
	it.Annotate()
	if meta.Manifest.Preview != "" {
		it.PreviewURL = (ThemeRef{ID: it.ID, Version: it.Version}).AssetBasePath() + meta.Manifest.Preview
	}
	return it
}

func readAndValidateManifest(dir string) (*Manifest, error) {
	raw, err := os.ReadFile(filepath.Join(dir, "theme.json"))
	if err != nil {
		return nil, fmt.Errorf("%w: 缺少 theme.json", ErrInvalidManifest)
	}
	var m Manifest
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, fmt.Errorf("%w: theme.json 解析失败: %v", ErrInvalidManifest, err)
	}
	if err := ValidateManifest(&m); err != nil {
		return nil, err
	}
	return &m, nil
}

// extractSafeZIP unpacks zipPath into dst while rejecting symlinks, ZipSlip, and zip bombs.
// If the ZIP wraps everything inside a single top-level directory containing theme.json,
// that wrapper prefix is stripped cleanly.
func extractSafeZIP(zipPath, dst string) (int, int64, error) {
	zr, err := zip.OpenReader(zipPath)
	if err != nil {
		return 0, 0, fmt.Errorf("无法打开 ZIP 文件: %w", err)
	}
	defer zr.Close()

	stripPrefix := detectSingleRootPrefix(zr.File)
	dstClean := filepath.Clean(dst) + string(os.PathSeparator)

	var fileCount int
	var totalBytes int64

	for _, f := range zr.File {
		mode := f.Mode()
		if mode&os.ModeSymlink != 0 {
			return 0, 0, fmt.Errorf("主题包包含非法符号链接: %q", f.Name)
		}
		name := strings.ReplaceAll(f.Name, "\\", "/")
		if strings.HasPrefix(name, "/") {
			return 0, 0, fmt.Errorf("主题包包含绝对路径: %q", f.Name)
		}
		if stripPrefix != "" {
			if !strings.HasPrefix(name, stripPrefix) {
				continue
			}
			name = strings.TrimPrefix(name, stripPrefix)
		}
		if name == "" || strings.HasSuffix(name, "/") {
			continue
		}
		cleanRel := path.Clean(name)
		if cleanRel == "." || cleanRel == ".." || strings.HasPrefix(cleanRel, "../") || strings.HasPrefix(cleanRel, "/") {
			return 0, 0, fmt.Errorf("主题包路径越界: %q", f.Name)
		}
		// Skip macOS AppleDouble / metadata noise; refuse internal meta file spoofing.
		if strings.HasPrefix(cleanRel, "__MACOSX/") || path.Base(cleanRel) == ".DS_Store" {
			continue
		}
		if cleanRel == metaFileName {
			return 0, 0, fmt.Errorf("主题包不能包含保留文件 %q", metaFileName)
		}
		if !mode.IsRegular() && mode != 0 {
			return 0, 0, fmt.Errorf("主题包包含非普通文件: %q", f.Name)
		}

		fileCount++
		if fileCount > MaxFiles {
			return 0, 0, fmt.Errorf("主题包文件数量超过上限（%d）", MaxFiles)
		}

		outPath := filepath.Join(dst, filepath.FromSlash(cleanRel))
		if !strings.HasPrefix(filepath.Clean(outPath), dstClean) {
			return 0, 0, fmt.Errorf("主题包目标路径越界: %q", f.Name)
		}
		if err := os.MkdirAll(filepath.Dir(outPath), 0o755); err != nil {
			return 0, 0, err
		}

		n, err := copyZipEntry(f, outPath, MaxSingleFileBytes, MaxUncompressedBytes-totalBytes)
		if err != nil {
			return 0, 0, err
		}
		totalBytes += n
	}

	if fileCount == 0 {
		return 0, 0, fmt.Errorf("%w: 主题包为空", ErrInvalidManifest)
	}
	return fileCount, totalBytes, nil
}

func detectSingleRootPrefix(files []*zip.File) string {
	var root string
	hasRootManifest := false
	for _, f := range files {
		name := strings.ReplaceAll(f.Name, "\\", "/")
		if strings.HasPrefix(name, "__MACOSX/") || name == "" {
			continue
		}
		if name == "theme.json" {
			hasRootManifest = true
			break
		}
		parts := strings.SplitN(name, "/", 2)
		if len(parts) < 2 || parts[0] == "" {
			return ""
		}
		if root == "" {
			root = parts[0]
		} else if root != parts[0] {
			return ""
		}
	}
	if hasRootManifest || root == "" {
		return ""
	}
	return root + "/"
}

func copyZipEntry(f *zip.File, outPath string, maxSingle, remaining int64) (int64, error) {
	rc, err := f.Open()
	if err != nil {
		return 0, err
	}
	defer rc.Close()

	limit := maxSingle
	if remaining < limit {
		limit = remaining
	}
	if limit < 0 {
		return 0, fmt.Errorf("主题包解压总大小超过上限（%d MB）", MaxUncompressedBytes>>20)
	}

	out, err := os.OpenFile(outPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		return 0, err
	}
	n, copyErr := io.Copy(out, io.LimitReader(rc, limit+1))
	closeErr := out.Close()
	if copyErr != nil {
		return 0, copyErr
	}
	if closeErr != nil {
		return 0, closeErr
	}
	if n > limit {
		return 0, fmt.Errorf("主题包文件过大或总解压大小超过上限（%d MB）", MaxUncompressedBytes>>20)
	}
	return n, nil
}

func fileSHA256(p string) (string, error) {
	f, err := os.Open(p)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func randHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func installationIntact(dir string, meta storedMeta) bool {
	entryAbs := filepath.Join(dir, filepath.FromSlash(meta.Manifest.Entry))
	est, err := os.Stat(entryAbs)
	if err != nil || est.IsDir() || est.Size() == 0 {
		return false
	}
	var count int
	var total int64
	err = filepath.WalkDir(dir, func(_ string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() {
			return nil
		}
		name := d.Name()
		if name == metaFileName || strings.HasPrefix(name, ".") {
			return nil
		}
		info, infoErr := d.Info()
		if infoErr != nil {
			return infoErr
		}
		count++
		total += info.Size()
		return nil
	})
	if err != nil {
		return false
	}
	return count == meta.FileCount && total == meta.TotalBytes
}

// publishStaged moves the old version aside before the new tree takes its place.
// A failed rename puts the old tree back. The backup name starts with "." so
// List does not treat it as an installed version.
func publishStaged(stageDir, targetDir string) error {
	parent := filepath.Dir(targetDir)
	if err := os.MkdirAll(parent, 0o755); err != nil {
		return fmt.Errorf("创建主题父目录失败: %w", err)
	}
	backup := ""
	if st, err := os.Stat(targetDir); err == nil {
		if !st.IsDir() {
			return fmt.Errorf("发布主题目录失败: %s 已存在且不是目录", targetDir)
		}
		backup = filepath.Join(parent, ".old-"+randHex(4))
		if err := os.Rename(targetDir, backup); err != nil {
			return fmt.Errorf("移开旧主题目录失败: %w", err)
		}
	} else if !os.IsNotExist(err) {
		return fmt.Errorf("检查旧主题目录失败: %w", err)
	}
	if err := os.Rename(stageDir, targetDir); err != nil {
		if backup != "" {
			if rbErr := os.Rename(backup, targetDir); rbErr != nil {
				return fmt.Errorf("发布主题目录失败: %w（恢复旧目录也失败: %v）", err, rbErr)
			}
		}
		return fmt.Errorf("发布主题目录失败: %w", err)
	}
	if backup != "" {
		if err := os.RemoveAll(backup); err != nil {
			log.Printf("theme: 删除旧版本备份 %s 失败: %v", backup, err)
		}
	}
	fsyncDir(parent)
	return nil
}

func fsyncDir(dir string) {
	f, err := os.Open(dir)
	if err != nil {
		log.Printf("theme: 打开主题目录 %s 以便同步失败: %v", dir, err)
		return
	}
	if err := f.Sync(); err != nil {
		log.Printf("theme: 同步主题目录 %s 失败: %v", dir, err)
	}
	_ = f.Close()
}

type versionTombstone struct {
	ID        string `json:"id"`
	Version   string `json:"version"`
	SHA256    string `json:"sha256"`
	DeletedAt int64  `json:"deleted_at"`
}

func (m *Manager) tombstonePath() string {
	return filepath.Join(m.dir, ".tombstones.json")
}

func (m *Manager) readTombstones() ([]versionTombstone, error) {
	raw, err := os.ReadFile(m.tombstonePath())
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	var list []versionTombstone
	if err := json.Unmarshal(raw, &list); err != nil {
		return nil, err
	}
	return list, nil
}

func (m *Manager) tombstoneConflict(id, version, digest string) error {
	list, err := m.readTombstones()
	if err != nil {
		return fmt.Errorf("读取主题版本记录失败: %w", err)
	}
	for _, ts := range list {
		if ts.ID != id || ts.Version != version {
			continue
		}
		if ts.SHA256 != "" && subtle.ConstantTimeCompare([]byte(ts.SHA256), []byte(digest)) == 1 {
			return nil
		}
		return fmt.Errorf("%w (%s@%s)：该版本曾安装后删除，请升级版本号后再导入", ErrVersionConflict, id, version)
	}
	return nil
}

func (m *Manager) recordTombstone(id, version, digest string) error {
	list, err := m.readTombstones()
	if err != nil {
		return fmt.Errorf("读取主题版本记录失败: %w", err)
	}
	next := make([]versionTombstone, 0, len(list)+1)
	replaced := false
	now := time.Now().Unix()
	for _, ts := range list {
		if ts.ID == id && ts.Version == version {
			ts.SHA256 = digest
			ts.DeletedAt = now
			replaced = true
		}
		next = append(next, ts)
	}
	if !replaced {
		next = append(next, versionTombstone{ID: id, Version: version, SHA256: digest, DeletedAt: now})
	}
	b, err := json.MarshalIndent(next, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(m.dir, 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(m.dir, ".tombstones-*.tmp")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()
	if _, err := tmp.Write(b); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, m.tombstonePath()); err != nil {
		return err
	}
	cleanup = false
	return nil
}
