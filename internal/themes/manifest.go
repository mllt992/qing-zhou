package themes

import (
	"errors"
	"fmt"
	"path"
	"regexp"
	"strings"
)

const (
	// SupportedManifestVersion is the theme package layout/schema version.
	SupportedManifestVersion = 1
	// SupportedAPIContract is the backend API + route contract version supported by this panel.
	SupportedAPIContract = 1
	// BuiltinID identifies the Go-embedded default Vue frontend.
	BuiltinID = "builtin-vue"
	// AssetPrefix is the versioned URL namespace for installed theme bundles.
	AssetPrefix = "/_qz/themes/"
	// RecoveryPath is the Go-embedded emergency recovery route.
	RecoveryPath = "/_qz/recovery"
)

var (
	idPattern      = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)
	versionPattern = regexp.MustCompile(`^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$`)
	reservedIDs    = map[string]bool{
		"builtin":     true,
		"builtin-vue": true,
		"default":     true,
		"vue":         true,
		"recovery":    true,
	}
	validPages = map[string]bool{
		"public": true,
		"user":   true,
		"admin":  true,
	}
)

var (
	ErrInvalidManifest  = errors.New("主题清单 theme.json 无效")
	ErrUnsupportedAPI   = errors.New("主题声明的接口契约版本与当前轻舟不兼容")
	ErrVersionConflict  = errors.New("同主题同版本已存在但摘要不一致，禁止覆盖安装")
	ErrThemeNotFound    = errors.New("指定主题版本未安装")
	ErrThemeProtected   = errors.New("当前默认主题或回滚目标版本不可直接删除")
	ErrChecksumMismatch = errors.New("主题包 SHA-256 摘要校验失败")
)

// ThemeRef uniquely identifies an installed theme version. An empty ID refers to built-in Vue.
type ThemeRef struct {
	ID      string `json:"id"`
	Version string `json:"version"`
}

// IsBuiltin reports whether r points to the embedded default Vue frontend.
func (r ThemeRef) IsBuiltin() bool {
	return strings.TrimSpace(r.ID) == "" || r.ID == BuiltinID
}

// Equal reports whether two ThemeRefs refer to the same target.
func (r ThemeRef) Equal(other ThemeRef) bool {
	if r.IsBuiltin() && other.IsBuiltin() {
		return true
	}
	return r.ID == other.ID && r.Version == other.Version
}

// AssetBasePath returns the versioned URL prefix for this theme, e.g. /_qz/themes/official-react/1.0.0/.
func (r ThemeRef) AssetBasePath() string {
	return AssetPrefix + r.ID + "/" + r.Version + "/"
}

// Manifest models theme.json inside a theme bundle ZIP.
type Manifest struct {
	ManifestVersion      int            `json:"manifestVersion"`
	ID                   string         `json:"id"`
	Name                 string         `json:"name"`
	Version              string         `json:"version"`
	Author               string         `json:"author"`
	Description          string         `json:"description,omitempty"`
	APIContract          int            `json:"apiContract"`
	Entry                string         `json:"entry"`
	Pages                []string       `json:"pages"`
	Preview              string         `json:"preview,omitempty"`
	MinQingzhou          string         `json:"minQingzhou,omitempty"`
	Capabilities         map[string]int `json:"capabilities,omitempty"`
	RequiresCapabilities map[string]int `json:"requiresCapabilities,omitempty"`
}

// InstalledTheme describes a validated theme version residing on disk.
type InstalledTheme struct {
	ID                   string         `json:"id"`
	Version              string         `json:"version"`
	Name                 string         `json:"name"`
	Author               string         `json:"author"`
	Description          string         `json:"description,omitempty"`
	APIContract          int            `json:"apiContract"`
	Entry                string         `json:"entry"`
	Pages                []string       `json:"pages"`
	PreviewURL           string         `json:"preview_url,omitempty"`
	Capabilities         map[string]int `json:"capabilities,omitempty"`
	RequiresCapabilities map[string]int `json:"requires_capabilities,omitempty"`
	MinQingzhou          string         `json:"min_qingzhou,omitempty"`
	Compat               *Compat        `json:"compat,omitempty"`
	SHA256               string         `json:"sha256"`
	InstalledAt          int64          `json:"installed_at"`
	Source               string         `json:"source"`   // "catalog" | "upload" | "local"
	Verified             bool           `json:"verified"` // matches official catalog digest
	FileCount            int            `json:"file_count"`
	TotalBytes           int64          `json:"total_bytes"`
}

// ValidateID checks that an external theme ID is safe for filesystem and URL paths.
func ValidateID(id string) error {
	if !idPattern.MatchString(id) || reservedIDs[id] {
		return fmt.Errorf("%w: 非法主题 ID %q（仅允许小写字母、数字和短横线，且不能使用保留名）", ErrInvalidManifest, id)
	}
	return nil
}

// ValidateVersion checks that a theme version segment is safe for filesystem and URL paths.
func ValidateVersion(v string) error {
	if !versionPattern.MatchString(v) || v == "." || v == ".." || strings.Contains(v, "..") {
		return fmt.Errorf("%w: 非法主题版本号 %q", ErrInvalidManifest, v)
	}
	return nil
}

// ValidateRelPath ensures a relative path inside a theme bundle cannot escape its root.
func ValidateRelPath(rel string) (string, error) {
	if rel == "" {
		return "", fmt.Errorf("%w: 路径不能为空", ErrInvalidManifest)
	}
	if strings.ContainsRune(rel, '\\') || strings.HasPrefix(rel, "/") {
		return "", fmt.Errorf("%w: 路径必须为相对 POSIX 路径: %q", ErrInvalidManifest, rel)
	}
	clean := path.Clean(rel)
	if clean == "." || clean == ".." || strings.HasPrefix(clean, "../") || strings.HasPrefix(clean, "/") {
		return "", fmt.Errorf("%w: 路径越界: %q", ErrInvalidManifest, rel)
	}
	return clean, nil
}

// ValidateManifest checks schema version, compatibility, identifier safety, and required v1 page coverage.
func ValidateManifest(m *Manifest) error {
	if m == nil {
		return ErrInvalidManifest
	}
	if m.ManifestVersion != SupportedManifestVersion {
		return fmt.Errorf("%w: 不支持的 manifestVersion=%d（当前仅支持 %d）", ErrInvalidManifest, m.ManifestVersion, SupportedManifestVersion)
	}
	if m.APIContract != SupportedAPIContract {
		return fmt.Errorf("%w: 主题需要 apiContract=%d，当前轻舟支持 %d", ErrUnsupportedAPI, m.APIContract, SupportedAPIContract)
	}
	if err := ValidateID(m.ID); err != nil {
		return err
	}
	if err := ValidateVersion(m.Version); err != nil {
		return err
	}
	m.Name = strings.TrimSpace(m.Name)
	if m.Name == "" || len([]rune(m.Name)) > 64 {
		return fmt.Errorf("%w: 主题名称不能为空且不超过 64 字", ErrInvalidManifest)
	}
	m.Author = strings.TrimSpace(m.Author)
	if m.Author == "" {
		m.Author = "未知作者"
	}
	if strings.TrimSpace(m.Entry) == "" {
		m.Entry = "index.html"
	}
	cleanEntry, err := ValidateRelPath(m.Entry)
	if err != nil {
		return fmt.Errorf("%w: entry %v", ErrInvalidManifest, err)
	}
	if !strings.HasSuffix(strings.ToLower(cleanEntry), ".html") {
		return fmt.Errorf("%w: entry 必须是 .html 文件", ErrInvalidManifest)
	}
	m.Entry = cleanEntry

	if m.Preview != "" {
		cleanPrev, err := ValidateRelPath(m.Preview)
		if err != nil {
			return fmt.Errorf("%w: preview %v", ErrInvalidManifest, err)
		}
		m.Preview = cleanPrev
	}

	seen := map[string]bool{}
	for _, p := range m.Pages {
		p = strings.TrimSpace(strings.ToLower(p))
		if !validPages[p] {
			return fmt.Errorf("%w: 未知页面范围 %q", ErrInvalidManifest, p)
		}
		seen[p] = true
	}
	// First version requires full-site theme coverage (public + user + admin).
	if !seen["public"] || !seen["user"] || !seen["admin"] {
		return fmt.Errorf("%w: 首版主题必须完整覆盖 public、user、admin 三个区域", ErrInvalidManifest)
	}
	m.Pages = []string{"public", "user", "admin"}
	if err := validateCapabilityMap(m.Capabilities); err != nil {
		return err
	}
	if err := validateCapabilityMap(m.RequiresCapabilities); err != nil {
		return err
	}
	if err := CheckRequired(m.RequiresCapabilities); err != nil {
		return err
	}
	return nil
}

func validateCapabilityMap(values map[string]int) error {
	for name, n := range values {
		if strings.TrimSpace(name) == "" {
			return fmt.Errorf("%w: 能力名不能为空", ErrInvalidManifest)
		}
		if n < 0 {
			return fmt.Errorf("%w: 能力 %s 的版本不能为负数", ErrInvalidManifest, name)
		}
	}
	return nil
}
