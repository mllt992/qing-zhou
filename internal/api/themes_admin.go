package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"qingzhou/internal/themes"
)

func (a *API) ensureThemesEnabled(w http.ResponseWriter) bool {
	if a.themes == nil || a.themeState == nil {
		fail(w, http.StatusServiceUnavailable, "主题管理未初始化")
		return false
	}
	return true
}

func (a *API) themeCatalogHTTPClient() *http.Client {
	if a.themeHTTPClient != nil {
		return a.themeHTTPClient
	}
	return &http.Client{Timeout: 15 * time.Second}
}

func (a *API) themeDownloadHTTPClient() *http.Client {
	if a.themeHTTPClient != nil {
		return a.themeHTTPClient
	}
	return &http.Client{Timeout: 3 * time.Minute}
}

func (a *API) handleAdminThemesList(w http.ResponseWriter, r *http.Request) {
	if !a.ensureThemesEnabled(w) {
		return
	}
	installed, err := a.themes.List()
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取已安装主题失败")
		return
	}
	st := a.themeState.Load()
	var trial any
	if sel := themes.ParseTrialCookie(a.secret, r); sel != nil {
		if _, err := a.themes.Get(sel.ID, sel.Version); err == nil {
			trial = sel
		}
	}

	cat := a.themes.CachedCatalog()
	catErr := ""
	if r.URL.Query().Get("catalog") == "1" {
		ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
		defer cancel()
		fetched, err := a.themes.GetCatalog(ctx, a.themeCatalogHTTPClient(), true)
		cat = fetched
		if err != nil {
			catErr = err.Error()
		}
	}

	activeMissing := false
	if !st.Active.IsBuiltin() {
		if _, err := a.themes.Get(st.Active.ID, st.Active.Version); err != nil {
			activeMissing = true
		}
	}

	ok(w, J{
		"builtin": J{
			"id":          themes.BuiltinID,
			"name":        "内置默认（Vue 3）",
			"description": "随轻舟二进制内嵌的经典默认界面，无需外部文件，始终可用作安全回退。",
		},
		"active":           st.Active,
		"previous":         st.Previous,
		"active_missing":   activeMissing,
		"web_dir_override": strings.TrimSpace(os.Getenv("QZ_WEB_DIR")) != "",
		"trial":            trial,
		"installed":        installed,
		"catalog":          cat,
		"catalog_error":    catErr,
		"install_job":      a.themes.InstallStatus(),
		"themes_dir":       a.themes.Dir(),
		"recovery_url":     themes.RecoveryPath,
		"api_contract":     themes.SupportedAPIContract,
	})
}

func (a *API) handleAdminThemesCatalog(w http.ResponseWriter, r *http.Request) {
	if !a.ensureThemesEnabled(w) {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	cat, err := a.themes.FetchCatalog(ctx, a.themeCatalogHTTPClient())
	catErr := ""
	if err != nil {
		catErr = err.Error()
	}
	ok(w, J{
		"catalog":       cat,
		"catalog_error": catErr,
	})
}

func (a *API) handleAdminThemeUpload(w http.ResponseWriter, r *http.Request) {
	if !a.ensureThemesEnabled(w) {
		return
	}
	deadline := time.Now().Add(themeUploadTimeout)
	rc := http.NewResponseController(w)
	_ = rc.SetReadDeadline(deadline)
	_ = rc.SetWriteDeadline(deadline)

	if err := r.ParseMultipartForm(4 << 20); err != nil {
		fail(w, http.StatusBadRequest, "解析上传文件失败：请上传不超过 32 MB 的 ZIP 主题包")
		return
	}
	if r.MultipartForm != nil {
		defer r.MultipartForm.RemoveAll()
	}
	file, _, err := r.FormFile("file")
	if err != nil {
		fail(w, http.StatusBadRequest, "请选择要上传的 ZIP 主题包（表单字段 file）")
		return
	}
	defer file.Close()

	tmp, err := os.CreateTemp("", "qz-theme-up-*.zip")
	if err != nil {
		fail(w, http.StatusInternalServerError, "创建临时文件失败")
		return
	}
	tmpPath := tmp.Name()
	defer os.Remove(tmpPath)

	n, copyErr := io.Copy(tmp, io.LimitReader(file, themes.MaxZIPBytes+1))
	closeErr := tmp.Close()
	if copyErr != nil || closeErr != nil {
		fail(w, http.StatusBadRequest, "读取上传内容失败")
		return
	}
	if n > themes.MaxZIPBytes {
		fail(w, http.StatusRequestEntityTooLarge, "主题包体积超过 32 MB 上限")
		return
	}

	installed, err := a.themes.InstallFromZIP(tmpPath, themes.InstallOptions{
		Source:   "upload",
		Verified: false,
	})
	if err != nil {
		code := http.StatusBadRequest
		if errors.Is(err, themes.ErrVersionConflict) {
			code = http.StatusConflict
		}
		fail(w, code, err.Error())
		return
	}

	// Non-blocking check against the cached/built-in catalog so offline uploads never stall
	// waiting on external GitHub requests or re-extract the ZIP twice.
	catalogVerified := false
	cat := a.themes.CachedCatalog()
	if cat.MatchesDigest(installed.ID, installed.Version, installed.SHA256) {
		if updated, err := a.themes.MarkVerified(installed.ID, installed.Version, installed.SHA256); err == nil {
			installed = updated
			catalogVerified = true
		}
	}

	ok(w, J{
		"installed":        installed,
		"catalog_verified": catalogVerified,
		"message": func() string {
			if catalogVerified {
				return "主题包已导入，且 SHA-256 与官方已审核目录完全一致"
			}
			return "离线主题包已导入（未匹配官方目录摘要，请确认来源可信后再试用或启用）"
		}(),
	})
}

func (a *API) handleAdminThemeInstall(w http.ResponseWriter, r *http.Request) {
	if !a.ensureThemesEnabled(w) {
		return
	}
	var req struct {
		ID      string `json:"id"`
		Version string `json:"version"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	req.ID = strings.TrimSpace(req.ID)
	req.Version = strings.TrimSpace(req.Version)
	if err := themes.ValidateID(req.ID); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := themes.ValidateVersion(req.Version); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	cat, _ := a.themes.GetCatalog(ctx, a.themeCatalogHTTPClient(), false)
	_, rel := cat.FindRelease(req.ID, req.Version)
	if rel == nil {
		fail(w, http.StatusNotFound, "官方目录中未找到指定主题版本")
		return
	}

	if err := a.themes.StartRemoteInstall(req.ID, req.Version, *rel, a.themeDownloadHTTPClient()); err != nil {
		code := http.StatusBadRequest
		if strings.Contains(err.Error(), "正在下载") {
			code = http.StatusConflict
		}
		fail(w, code, err.Error())
		return
	}
	ok(w, J{"started": true, "job": a.themes.InstallStatus()})
}

func (a *API) handleAdminThemeInstallStatus(w http.ResponseWriter, r *http.Request) {
	if !a.ensureThemesEnabled(w) {
		return
	}
	ok(w, a.themes.InstallStatus())
}

func (a *API) handleAdminThemeStartTrial(w http.ResponseWriter, r *http.Request) {
	if !a.ensureThemesEnabled(w) {
		return
	}
	var req struct {
		ID      string `json:"id"`
		Version string `json:"version"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	it, err := a.themes.Get(strings.TrimSpace(req.ID), strings.TrimSpace(req.Version))
	if err != nil {
		fail(w, http.StatusNotFound, "指定主题版本未安装或文件不完整")
		return
	}
	uid, _ := r.Context().Value(ctxUserID).(int64)
	sel, err := themes.SetTrialCookie(w, a.secret, themes.ThemeRef{ID: it.ID, Version: it.Version}, uid, themes.DefaultTrialTTL, a.isHTTPS(r))
	if err != nil {
		fail(w, http.StatusInternalServerError, "签发试用 Cookie 失败")
		return
	}
	ok(w, J{"trial": sel, "theme": it})
}

func (a *API) handleAdminThemeStopTrial(w http.ResponseWriter, r *http.Request) {
	themes.ClearTrialCookie(w, a.isHTTPS(r))
	ok(w, J{"cleared": true})
}

func (a *API) handleAdminThemeActivate(w http.ResponseWriter, r *http.Request) {
	if !a.ensureThemesEnabled(w) {
		return
	}
	var req struct {
		Builtin bool   `json:"builtin"`
		ID      string `json:"id"`
		Version string `json:"version"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}

	var target themes.ThemeRef
	if !req.Builtin && strings.TrimSpace(req.ID) != "" && req.ID != themes.BuiltinID {
		target = themes.ThemeRef{ID: strings.TrimSpace(req.ID), Version: strings.TrimSpace(req.Version)}
	}

	next, err := a.themeState.Activate(target, a.themes)
	if errors.Is(err, themes.ErrThemeNotFound) {
		fail(w, http.StatusNotFound, "指定主题版本未安装或文件不完整，无法启用")
		return
	}
	if err != nil {
		fail(w, http.StatusInternalServerError, "保存默认主题失败")
		return
	}
	// Clear any trial cookie so the admin's browser immediately reflects the site default.
	themes.ClearTrialCookie(w, a.isHTTPS(r))
	ok(w, J{"active": next.Active, "previous": next.Previous})
}

func (a *API) handleAdminThemeRollback(w http.ResponseWriter, r *http.Request) {
	if !a.ensureThemesEnabled(w) {
		return
	}
	next, err := a.themeState.Rollback(a.themes)
	if errors.Is(err, themes.ErrThemeNotFound) {
		fail(w, http.StatusConflict, "上一版本主题文件已缺失，请改用「恢复内置默认」")
		return
	}
	if err != nil {
		fail(w, http.StatusInternalServerError, "回滚主题失败")
		return
	}
	themes.ClearTrialCookie(w, a.isHTTPS(r))
	ok(w, J{"active": next.Active, "previous": next.Previous})
}

func (a *API) handleAdminThemeDelete(w http.ResponseWriter, r *http.Request) {
	if !a.ensureThemesEnabled(w) {
		return
	}
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	ver := strings.TrimSpace(chi.URLParam(r, "version"))
	if err := a.themeState.Delete(a.themes, id, ver); err != nil {
		switch {
		case errors.Is(err, themes.ErrThemeProtected):
			fail(w, http.StatusConflict, err.Error())
		case errors.Is(err, themes.ErrThemeNotFound):
			fail(w, http.StatusNotFound, err.Error())
		default:
			fail(w, http.StatusBadRequest, err.Error())
		}
		return
	}
	ok(w, J{"deleted": true})
}
