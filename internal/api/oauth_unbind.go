package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"

	"qingzhou/internal/auth"
	"qingzhou/internal/store"
)

// handleOAuthUnbind removes the current panel issuer's link, not the account.
// The same password accepted by local login is required as proof that the
// user still has a working login method after this action.
func (a *API) handleOAuthUnbind(w http.ResponseWriter, r *http.Request) {
	media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if media != "application/json" {
		fail(w, http.StatusUnsupportedMediaType, "请使用 JSON 请求")
		return
	}
	if site := r.Header.Get("Sec-Fetch-Site"); site == "cross-site" || site == "same-site" {
		fail(w, http.StatusForbidden, "请从本站个人中心操作")
		return
	}
	jti, _ := r.Context().Value(ctxJti).(string)
	u := a.currentUser(r)
	if u == nil || jti == "" {
		fail(w, http.StatusUnauthorized, "请重新登录")
		return
	}
	if u.Status != "active" || u.PasswordHash == "" || u.PasswordHash == "!oauth2" {
		fail(w, http.StatusConflict, "请先确认可用的本地用户名和密码，暂不能解绑")
		return
	}
	var req struct {
		Password string `json:"password"`
		Confirm  bool   `json:"confirm"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil || !req.Confirm || req.Password == "" || dec.Decode(new(any)) != io.EOF {
		fail(w, http.StatusBadRequest, "请输入当前本地密码并确认解绑")
		return
	}
	// Share the same per-account budget as updating a password.
	if a.pwRL != nil && !a.pwRL.allow(fmt.Sprintf("p%d", u.ID)) {
		fail(w, http.StatusTooManyRequests, "尝试过于频繁，请 10 分钟后再试")
		return
	}
	if !auth.CheckPassword(u.PasswordHash, req.Password) {
		fail(w, http.StatusForbidden, "当前本地密码错误")
		return
	}
	cfg, err := a.oauthConfig()
	if err != nil || cfg.Issuer == "" {
		fail(w, http.StatusConflict, "当前没有可解绑的认证中心")
		return
	}
	binding, err := a.st.OAuthIdentityForUser(u.ID, cfg.Issuer)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取绑定失败")
		return
	}
	if binding == nil {
		fail(w, http.StatusConflict, "当前账号没有绑定此认证中心")
		return
	}
	if err := a.st.UnbindOAuthIdentity(r.Context(), u.ID, binding.Issuer, binding.Subject, u.PasswordHash, jti); err != nil {
		if errors.Is(err, store.ErrOAuthBindingChanged) {
			fail(w, http.StatusConflict, err.Error())
		} else {
			fail(w, http.StatusInternalServerError, "解绑失败，请重试")
		}
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	ok(w, J{"enabled": cfg.Enabled, "name": cfg.Name, "bound": false, "can_unbind": false})
}
