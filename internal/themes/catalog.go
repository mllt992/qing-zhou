package themes

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

const (
	DefaultCatalogURL = "https://raw.githubusercontent.com/mllt992/qing-zhou/main/themes/catalog.json"
	catalogCacheTTL   = 5 * time.Minute
)

// Catalog represents the project-maintained theme catalog JSON.
type Catalog struct {
	CatalogVersion int            `json:"catalogVersion"`
	UpdatedAt      string         `json:"updatedAt,omitempty"`
	Themes         []CatalogTheme `json:"themes"`
}

// CatalogTheme describes one theme family in the official catalog.
type CatalogTheme struct {
	ID          string           `json:"id"`
	Name        string           `json:"name"`
	Author      string           `json:"author"`
	Description string           `json:"description"`
	Homepage    string           `json:"homepage,omitempty"`
	PreviewURL  string           `json:"previewUrl,omitempty"`
	Pages       []string         `json:"pages"`
	Releases    []CatalogRelease `json:"releases"`
}

// CatalogRelease describes a pinned downloadable release with its trusted SHA-256 digest.
type CatalogRelease struct {
	Version         string `json:"version"`
	APIContract     int    `json:"apiContract"`
	ManifestVersion int    `json:"manifestVersion"`
	MinQingzhou     string `json:"minQingzhou,omitempty"`
	Notes           string `json:"notes,omitempty"`
	DownloadURL     string `json:"downloadUrl"`
	SHA256          string `json:"sha256"`
	SizeBytes       int64  `json:"sizeBytes,omitempty"`
	PublishedAt     string `json:"publishedAt,omitempty"`
}

// InstallJobStatus reports progress of an asynchronous remote theme installation.
type InstallJobStatus struct {
	Status    string          `json:"status"` // "idle" | "running" | "done" | "error"
	ThemeID   string          `json:"theme_id,omitempty"`
	Version   string          `json:"version,omitempty"`
	Message   string          `json:"message,omitempty"`
	StartedAt int64           `json:"started_at,omitempty"`
	UpdatedAt int64           `json:"updated_at,omitempty"`
	Installed *InstalledTheme `json:"installed,omitempty"`
}

// DefaultCatalog returns the built-in catalog metadata used when offline or before remote fetch.
func DefaultCatalog() Catalog {
	return Catalog{
		CatalogVersion: 1,
		Themes: []CatalogTheme{
			{
				ID:          "official-react",
				Name:        "轻舟 React (HeroUI)",
				Author:      "轻舟项目 / PR #150",
				Description: "基于 React 19 + HeroUI v3 + Tailwind CSS v4 + ECharts 的现代 Bento 风格全量主题，支持 Mouve / Glass 双质感、日夜模式与自定义主色。",
				Homepage:    "https://github.com/mllt992/qing-zhou/pull/150",
				Pages:       []string{"public", "user", "admin"},
				Releases: []CatalogRelease{
					{
						Version:         "1.0.0",
						APIContract:     SupportedAPIContract,
						ManifestVersion: SupportedManifestVersion,
						MinQingzhou:     "v0.3.2",
						Notes:           "首个官方 React 主题包：覆盖全部 31 个公开、用户与管理页面；可离线导入 ZIP 或配置官方发布源在线安装。",
						DownloadURL:     "",
						SHA256:          "",
					},
				},
			},
		},
	}
}

// FetchCatalog retrieves the official catalog JSON from QZ_THEME_CATALOG_URL or DefaultCatalogURL.
// If remote fetching fails (e.g. offline environment), it returns DefaultCatalog() along with the error.
func (m *Manager) FetchCatalog(ctx context.Context, client *http.Client) (Catalog, error) {
	rawURL := m.catalogURL
	if rawURL == "" {
		rawURL = DefaultCatalogURL
	}
	if err := validateCatalogURL(rawURL); err != nil {
		return DefaultCatalog(), err
	}
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return DefaultCatalog(), err
	}
	req.Header.Set("Accept", "application/json")
	resp, err := m.doCatalogRequest(client, req)
	if err != nil {
		return DefaultCatalog(), fmt.Errorf("获取主题目录失败（已回退内置目录）: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return DefaultCatalog(), fmt.Errorf("获取主题目录返回 HTTP %d（已回退内置目录）", resp.StatusCode)
	}
	var cat Catalog
	if err := json.NewDecoder(io.LimitReader(resp.Body, 2<<20)).Decode(&cat); err != nil {
		return DefaultCatalog(), fmt.Errorf("解析主题目录失败（已回退内置目录）: %w", err)
	}
	if cat.CatalogVersion != 1 || len(cat.Themes) == 0 {
		return DefaultCatalog(), errors.New("主题目录格式无效或为空（已回退内置目录）")
	}
	m.catMu.Lock()
	cp := cat
	m.catCache = &cp
	m.catCachedAt = time.Now()
	m.catMu.Unlock()
	return cat, nil
}

// CachedCatalog returns the recently fetched remote catalog if still fresh, or DefaultCatalog()
// immediately without making any network call.
func (m *Manager) CachedCatalog() Catalog {
	m.catMu.Lock()
	defer m.catMu.Unlock()
	if m.catCache != nil && time.Since(m.catCachedAt) < catalogCacheTTL {
		return *m.catCache
	}
	return DefaultCatalog()
}

// GetCatalog returns the cached remote catalog when fresh (unless forceRefresh is true),
// otherwise fetches the latest catalog from upstream.
func (m *Manager) GetCatalog(ctx context.Context, client *http.Client, forceRefresh bool) (Catalog, error) {
	if !forceRefresh {
		m.catMu.Lock()
		if m.catCache != nil && time.Since(m.catCachedAt) < catalogCacheTTL {
			cat := *m.catCache
			m.catMu.Unlock()
			return cat, nil
		}
		m.catMu.Unlock()
	}
	return m.FetchCatalog(ctx, client)
}

// FindRelease looks up a specific (id, version) entry in cat.
func (c Catalog) FindRelease(id, version string) (*CatalogTheme, *CatalogRelease) {
	for i := range c.Themes {
		if c.Themes[i].ID != id {
			continue
		}
		for j := range c.Themes[i].Releases {
			if c.Themes[i].Releases[j].Version == version {
				return &c.Themes[i], &c.Themes[i].Releases[j]
			}
		}
	}
	return nil, nil
}

// MatchesDigest reports whether shaHex matches a trusted catalog release for (id, version).
func (c Catalog) MatchesDigest(id, version, shaHex string) bool {
	_, rel := c.FindRelease(id, version)
	if rel == nil || strings.TrimSpace(rel.SHA256) == "" {
		return false
	}
	return strings.EqualFold(strings.TrimSpace(rel.SHA256), strings.TrimSpace(shaHex))
}

// InstallStatus returns a snapshot of the background remote-install job.
func (m *Manager) InstallStatus() InstallJobStatus {
	m.jobMu.RLock()
	defer m.jobMu.RUnlock()
	return m.job
}

func (m *Manager) setJob(fn func(*InstallJobStatus)) {
	m.jobMu.Lock()
	defer m.jobMu.Unlock()
	fn(&m.job)
	m.job.UpdatedAt = time.Now().Unix()
}

// StartRemoteInstall downloads a release from the trusted catalog in the background,
// verifies its SHA-256 digest, and installs it atomically.
func (m *Manager) StartRemoteInstall(themeID, version string, rel CatalogRelease, client *http.Client) error {
	if err := ValidateID(themeID); err != nil {
		return err
	}
	if err := ValidateVersion(version); err != nil {
		return err
	}
	if rel.APIContract != SupportedAPIContract {
		return fmt.Errorf("%w: 主题需要 apiContract=%d，当前轻舟支持 %d", ErrUnsupportedAPI, rel.APIContract, SupportedAPIContract)
	}
	if strings.TrimSpace(rel.DownloadURL) == "" {
		return errors.New("该主题版本尚未配置在线下载地址，请使用「离线上传 ZIP」导入")
	}
	if err := validateCatalogURL(rel.DownloadURL); err != nil {
		return fmt.Errorf("下载地址无效: %w", err)
	}
	if strings.TrimSpace(rel.SHA256) == "" {
		return errors.New("官方目录缺少该版本的 SHA-256 摘要，拒绝在线下载")
	}

	m.jobMu.Lock()
	if m.job.Status == "running" {
		m.jobMu.Unlock()
		return errors.New("已有主题正在下载安装，请稍候")
	}
	now := time.Now().Unix()
	m.job = InstallJobStatus{
		Status:    "running",
		ThemeID:   themeID,
		Version:   version,
		Message:   "正在下载主题包…",
		StartedAt: now,
		UpdatedAt: now,
	}
	m.jobMu.Unlock()

	go m.runRemoteInstall(themeID, version, rel, client)
	return nil
}

func (m *Manager) runRemoteInstall(themeID, version string, rel CatalogRelease, client *http.Client) {
	if client == nil {
		client = &http.Client{Timeout: 3 * time.Minute}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()

	tmpFile, err := os.CreateTemp("", "qz-theme-dl-*.zip")
	if err != nil {
		m.failJob("创建临时下载文件失败: " + err.Error())
		return
	}
	tmpPath := tmpFile.Name()
	defer os.Remove(tmpPath)

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rel.DownloadURL, nil)
	if err != nil {
		_ = tmpFile.Close()
		m.failJob("构造下载请求失败: " + err.Error())
		return
	}
	resp, err := m.doCatalogRequest(client, req)
	if err != nil {
		_ = tmpFile.Close()
		m.failJob("下载主题包失败: " + err.Error())
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		_ = tmpFile.Close()
		m.failJob(fmt.Sprintf("下载主题包失败：HTTP %d", resp.StatusCode))
		return
	}

	n, copyErr := io.Copy(tmpFile, io.LimitReader(resp.Body, MaxZIPBytes+1))
	closeErr := tmpFile.Close()
	if copyErr != nil {
		m.failJob("写入主题包失败: " + copyErr.Error())
		return
	}
	if closeErr != nil {
		m.failJob("关闭临时文件失败: " + closeErr.Error())
		return
	}
	if n > MaxZIPBytes {
		m.failJob(fmt.Sprintf("主题包体积超过上限（%d MB）", MaxZIPBytes>>20))
		return
	}

	m.setJob(func(j *InstallJobStatus) { j.Message = "正在校验摘要并解压安装…" })
	installed, err := m.InstallFromZIP(tmpPath, InstallOptions{
		ExpectedSHA256: rel.SHA256,
		ExpectedTheme:  &ThemeRef{ID: themeID, Version: version},
		Source:         "catalog",
		Verified:       true,
	})
	if err != nil {
		m.failJob(err.Error())
		return
	}

	m.setJob(func(j *InstallJobStatus) {
		j.Status = "done"
		j.Message = "安装完成"
		j.Installed = installed
	})
}

func (m *Manager) failJob(msg string) {
	m.setJob(func(j *InstallJobStatus) {
		j.Status = "error"
		j.Message = msg
	})
}

func validateCatalogURL(raw string) error {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" {
		return errors.New("URL 格式无效")
	}
	if u.Scheme != "https" {
		return errors.New("主题目录和下载地址仅支持 HTTPS 协议")
	}
	return nil
}

func (m *Manager) doCatalogRequest(client *http.Client, req *http.Request) (*http.Response, error) {
	if err := validateCatalogURL(req.URL.String()); err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "qingzhou-theme-manager")
	if m.tokenFn != nil && isGitHubHost(req.URL.Hostname()) {
		if tok := strings.TrimSpace(m.tokenFn()); tok != "" {
			req.Header.Set("Authorization", "Bearer "+tok)
		}
	}
	guarded := *client
	guarded.CheckRedirect = func(next *http.Request, via []*http.Request) error {
		if client.CheckRedirect != nil {
			if err := client.CheckRedirect(next, via); err != nil {
				return err
			}
		} else if len(via) >= 10 {
			return errors.New("stopped after 10 redirects")
		}
		if err := validateCatalogURL(next.URL.String()); err != nil {
			return err
		}
		if !isGitHubHost(next.URL.Hostname()) {
			next.Header.Del("Authorization")
		}
		return nil
	}
	return guarded.Do(req)
}

func isGitHubHost(host string) bool {
	h := strings.ToLower(strings.TrimSpace(host))
	return h == "github.com" || h == "api.github.com" || h == "raw.githubusercontent.com" || strings.HasSuffix(h, ".githubusercontent.com")
}
