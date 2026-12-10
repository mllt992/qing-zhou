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

	"qingzhou/internal/config"
	"qingzhou/internal/safehttp"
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
	return safehttp.NewClient(15 * time.Second)
}

func (a *API) themeDownloadHTTPClient() *http.Client {
	if a.themeHTTPClient != nil {
		return a.themeHTTPClient
	}
	return safehttp.NewClient(3 * time.Minute)
}

// themeTrialAllowed reports whether a signed trial cookie still belongs to a
// live admin session. Logout, revocation, demotion, and a banned account all
// drop the trial even if the cookie has not expired.
func (a *API) themeTrialAllowed(sel *themes.TrialSelection) bool {
	if a == nil || a.st == nil || sel == nil || sel.UserID <= 0 || strings.TrimSpace(sel.SessionID) == "" {
		return false
	}
	owner, ok := a.st.SessionOwner(sel.SessionID)
	if !ok || owner != sel.UserID {
		return false
	}
	u, err := a.st.UserByID(sel.UserID)
	if err != nil || u == nil || u.Role != "admin" || u.Status != "active" {
		return false
	}
	return true
}

func themeNeedsConfirm(it *themes.InstalledTheme) bool {
	return it != nil && !it.Verified
}

// confirmThemeUse enforces two independent gates: a theme that requires a
// panel capability we do not have is refused, and a theme with no routing UI
// (or an unverified package) must send confirm=true. Builtin activation does
// not call this.
func confirmThemeUse(w http.ResponseWriter, it *themes.InstalledTheme, confirm bool) bool {
	if it == nil {
		fail(w, http.StatusNotFound, "指定主题版本未安装或文件不完整")
		return false
	}
	if err := themes.CheckRequired(it.RequiresCapabilities); err != nil {
		fail(w, http.StatusUnprocessableEntity, err.Error())
		return false
	}
	missingRouting := it.Compat == nil || it.Compat.RoutingRules == "missing"
	if (themeNeedsConfirm(it) || missingRouting) && !confirm {
		var parts []string
		if themeNeedsConfirm(it) {
			parts = append(parts, unverifiedThemeConfirmMsg)
		}
		if missingRouting {
			parts = append(parts, "该主题没有自己的分流规则界面。订阅里的分流规则仍会生效；面板托管的分流页面将在后续版本提供。请在请求中设置 confirm=true 再次提交。")
		}
		fail(w, http.StatusBadRequest, strings.Join(parts, ""))
		return false
	}
	return true
}

const unverifiedThemeConfirmMsg = "该主题未通过官方目录签名校验（离线上传，或来自未签名/自定义目录）。主题包是在浏览器中以管理员完整权限运行的第三方代码，请只确认你信任的来源。确认后请在请求中设置 confirm=true 再次提交。"

func (a *API) handleAdminThemesList(w http.ResponseWriter, r *http.Request) {
	if !a.ensureThemesEnabled(w) {
		return
	}
	installed, err := a.themes.List()
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取已安装主题失败")
		return
	}
	st, err := a.themeState.Load()
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取主题状态失败")
		return
	}
	var trial any
	if sel := themes.ParseTrialCookie(a.secret, r); sel != nil && a.themeTrialAllowed(sel) {
		if _, err := a.themes.Get(sel.ID, sel.Version); err == nil {
			trial = sel.Public()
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
		"active":               st.Active,
		"previous":             st.Previous,
		"active_missing":       activeMissing,
		"web_dir_override":     strings.TrimSpace(os.Getenv("QZ_WEB_DIR")) != "" && !config.BuiltinThemeForced(),
		"theme_forced_builtin": config.BuiltinThemeForced(),
		"trust_warning":        themes.ThirdPartyTrustWarning,
		"catalog_trust":        cat.Trust,
		"catalog_signature":    cat.Signature,
		"trial":                trial,
		"installed":            installed,
		"catalog":              themes.WithCompat(cat),
		"catalog_error":        catErr,
		"install_job":          a.themes.InstallStatus(),
		"themes_dir":           a.themes.Dir(),
		"recovery_url":         themes.RecoveryPath,
		"api_contract":         themes.SupportedAPIContract,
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
		"catalog":           themes.WithCompat(cat),
		"catalog_error":     catErr,
		"catalog_trust":     cat.Trust,
		"catalog_signature": cat.Signature,
		"trust_warning":     themes.ThirdPartyTrustWarning,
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

	// The theme is already on disk. A short catalog lookup can mark an official
	// ZIP verified; a network failure must not fail or stall the upload, and
	// must not be described as a digest mismatch.
	catalogVerified := false
	catalogChecked := false
	catalogErr := ""
	cat := a.themes.CachedCatalog()
	if !cat.AllowsVerifiedInstall() {
		ctx, cancel := context.WithTimeout(r.Context(), 4*time.Second)
		fetched, err := a.themes.GetCatalog(ctx, a.themeCatalogHTTPClient(), false)
		cancel()
		if err != nil {
			catalogErr = err.Error()
		} else {
			cat = fetched
		}
	}
	if cat.AllowsVerifiedInstall() {
		catalogChecked = true
		if cat.MatchesDigest(installed.ID, installed.Version, installed.SHA256) {
			if updated, err := a.themes.MarkVerified(installed.ID, installed.Version, installed.SHA256); err == nil {
				installed = updated
				catalogVerified = true
			}
		}
	}

	ok(w, J{
		"installed":        installed,
		"catalog_verified": catalogVerified,
		"catalog_checked":  catalogChecked,
		"catalog_error":    catalogErr,
		"message": func() string {
			if catalogVerified {
				return "主题包已导入，且 SHA-256 与官方已审核目录完全一致"
			}
			if !catalogChecked {
				return "离线主题包已导入。未获取到官方目录，无法比对摘要；确认来源可信后再试用或启用。"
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
		fail(w, http.StatusNotFound, "主题目录中未找到指定主题版本")
		return
	}

	if err := a.themes.StartRemoteInstall(req.ID, req.Version, *rel, a.themeDownloadHTTPClient(), cat.AllowsVerifiedInstall()); err != nil {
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
		Confirm bool   `json:"confirm"`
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
	if !confirmThemeUse(w, it, req.Confirm) {
		return
	}
	uid, _ := r.Context().Value(ctxUserID).(int64)
	jti, _ := r.Context().Value(ctxJti).(string)
	if uid == 0 || strings.TrimSpace(jti) == "" {
		fail(w, http.StatusForbidden, "试用主题需要管理员浏览器登录会话，不能使用 API Token 开启")
		return
	}
	sel, err := themes.SetTrialCookie(w, a.secret, themes.ThemeRef{ID: it.ID, Version: it.Version}, uid, jti, themes.DefaultTrialTTL, a.isHTTPS(r))
	if err != nil {
		fail(w, http.StatusInternalServerError, "签发试用 Cookie 失败")
		return
	}
	pub := sel.Public()
	ok(w, J{"trial": &pub, "theme": it})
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
		Confirm bool   `json:"confirm"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}

	var target themes.ThemeRef
	if req.Builtin {
		id := strings.TrimSpace(req.ID)
		if id != "" && id != themes.BuiltinID {
			fail(w, http.StatusBadRequest, "恢复内置主题时不要同时指定其他主题")
			return
		}
	} else {
		id := strings.TrimSpace(req.ID)
		ver := strings.TrimSpace(req.Version)
		if id == "" || id == themes.BuiltinID {
			fail(w, http.StatusBadRequest, "启用内置主题请设置 builtin=true；启用外部主题必须同时提供 id 和 version")
			return
		}
		if err := themes.ValidateID(id); err != nil {
			fail(w, http.StatusBadRequest, err.Error())
			return
		}
		if err := themes.ValidateVersion(ver); err != nil {
			fail(w, http.StatusBadRequest, err.Error())
			return
		}
		target = themes.ThemeRef{ID: id, Version: ver}
		it, err := a.themes.Get(target.ID, target.Version)
		if err != nil {
			fail(w, http.StatusNotFound, "指定主题版本未安装或文件不完整，无法启用")
			return
		}
		if !confirmThemeUse(w, it, req.Confirm) {
			return
		}
	}

	next, err := a.themeState.Activate(target, a.themes)
	if errors.Is(err, themes.ErrThemeNotFound) {
		fail(w, http.StatusNotFound, "指定主题版本未安装或文件不完整，无法启用")
		return
	}
	if errors.Is(err, themes.ErrStateUnavailable) || errors.Is(err, themes.ErrCorruptState) {
		fail(w, http.StatusInternalServerError, "读取主题状态失败，已中止切换")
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
	if errors.Is(err, themes.ErrStateUnavailable) || errors.Is(err, themes.ErrCorruptState) {
		fail(w, http.StatusInternalServerError, "读取主题状态失败，已中止回滚")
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
		case errors.Is(err, themes.ErrStateUnavailable), errors.Is(err, themes.ErrCorruptState):
			fail(w, http.StatusInternalServerError, "读取主题状态失败，已中止删除")
		default:
			fail(w, http.StatusBadRequest, err.Error())
		}
		return
	}
	ok(w, J{"deleted": true})
}
