package api

import (
	"bytes"
	"fmt"
	"net/http"
	"strings"
	"unicode"
	"unicode/utf8"

	"qingzhou/internal/auth"
)

// 访客首页伪装（issue #265）：管理员可让未登录访客看到一个与代理业务无关的普通站点，
// 登录入口只出现在管理员指定的「暗门」路径上。
//
// 约束（写在这里，改动前先读）：
//   - 默认关闭，关闭时公开配置与页面与历史完全一致。
//   - 伪装只作用于「未登录且不带登录深链」的浏览器请求。已登录用户、/?login=1、
//     /oauth2/callback、/reset 与全部 API 路由都不受影响——伪装不是访问控制，
//     面板的能力仍由各接口自身的鉴权决定。
//   - 暗门路径不能等于任何真实路由或保留前缀，否则登录入口会被别的页面吞掉。
//   - 伪装页内容一律按纯文本展示，不接受 HTML 或脚本。
const (
	stealthSettingEnabled    = "stealth_homepage_enabled"
	stealthSettingTitle      = "stealth_homepage_title"
	stealthSettingMessage    = "stealth_homepage_message"
	stealthSettingFooter     = "stealth_homepage_footer"
	stealthSettingShowLogin  = "stealth_homepage_show_login"
	stealthSettingLoginPath  = "stealth_login_path"
	stealthDefaultTitle      = "站点维护中"
	stealthDefaultMessage    = "网站正在维护，请稍后再访问。"
	stealthDefaultFooter     = ""
	stealthMaxTitleRunes     = 80
	stealthMaxMessageRunes   = 2000
	stealthMaxFooterRunes    = 200
	stealthMaxLoginPathRunes = 64
)

// stealthLoginPathFallback is only used when a stored path was hand-edited into
// something invalid. It is not a secret: a wrong value must not lock the admin
// out of the login page, so the config advertises whatever is effectively used.
const stealthLoginPathFallback = "/login"

// stealthReservedLoginPaths are SPA routes and server paths the login door must
// never shadow (or be shadowed by). Keep in sync with router.go and App.tsx.
var stealthReservedLoginPaths = []string{
	"/", "/login", "/oauth2/callback", "/reset", "/confirm-email", "/install-singbox.sh",
	"/mcp", "/sub", "/dashboard", "/operations", "/routing", "/shop", "/orders",
	"/points", "/notices", "/tickets", "/help", "/account", "/admin",
	"/_qz", "/api", "/assets",
}

func stealthBool(v string) bool {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "1", "true", "on", "yes":
		return true
	}
	return false
}

// normalizeStealthLoginPath validates a login door path and returns its canonical
// form: exactly one leading slash, no trailing slash, lowercase. Empty means unset.
func normalizeStealthLoginPath(raw string) (string, error) {
	p := strings.TrimSpace(raw)
	if p == "" {
		return "", nil
	}
	if !strings.HasPrefix(p, "/") {
		p = "/" + p
	}
	p = strings.TrimRight(p, "/")
	if p == "" {
		p = "/"
	}
	if utf8.RuneCountInString(p) > stealthMaxLoginPathRunes {
		return "", fmt.Errorf("登录入口路径不能超过 %d 个字符", stealthMaxLoginPathRunes)
	}
	if strings.Contains(p, "//") {
		return "", fmt.Errorf("登录入口路径不能包含连续斜杠")
	}
	for _, r := range p {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9':
		case r == '/' || r == '-' || r == '_' || r == '.':
		default:
			return "", fmt.Errorf("登录入口路径只能包含字母、数字与 - _ . /")
		}
	}
	if strings.Contains(p, "..") {
		return "", fmt.Errorf("登录入口路径无效")
	}
	lower := strings.ToLower(p)
	if lower == "/login" {
		return "", fmt.Errorf("不能把 /login 用作隐藏登录入口，请换一个不易被猜到的路径")
	}
	if stealthPathReserved(lower) {
		return "", fmt.Errorf("登录入口路径与面板已有页面冲突，请换一个路径")
	}
	return lower, nil
}

func stealthPathReserved(lower string) bool {
	for _, reserved := range stealthReservedLoginPaths {
		if lower == reserved || strings.HasPrefix(lower, reserved+"/") {
			return true
		}
	}
	return false
}

// stealthText validates a visitor-visible plain-text field. Control characters other
// than newline and tab are rejected so nothing odd reaches the page.
func stealthText(raw string, label string, maxRunes int, multiline bool) (string, error) {
	v := strings.TrimSpace(strings.ReplaceAll(raw, "\r\n", "\n"))
	if !multiline {
		v = strings.NewReplacer("\r", " ", "\n", " ").Replace(v)
		v = strings.Join(strings.Fields(v), " ")
	}
	if utf8.RuneCountInString(v) > maxRunes {
		return "", fmt.Errorf("%s不能超过 %d 个字符", label, maxRunes)
	}
	for _, r := range v {
		if r == '\n' || r == '\t' {
			continue
		}
		if unicode.IsControl(r) {
			return "", fmt.Errorf("%s包含不支持的控制字符", label)
		}
	}
	return v, nil
}

// validateStealthSettings validates the effective stealth configuration before any
// setting is written, mirroring validateHelpDocsSettings: a bad value must not
// partially save the rest of a large settings form.
func (a *API) validateStealthSettings(in map[string]string) error {
	get := func(key, fallback string) string {
		if v, ok := in[key]; ok {
			return v
		}
		v, _ := a.st.GetSetting(key)
		if v == "" {
			return fallback
		}
		return v
	}
	for _, key := range []string{stealthSettingEnabled, stealthSettingShowLogin} {
		if v, submitted := in[key]; submitted {
			switch strings.ToLower(strings.TrimSpace(v)) {
			case "true", "false", "1", "0", "":
				in[key] = fmt.Sprint(stealthBool(v))
			default:
				return fmt.Errorf("访客首页伪装开关只能启用或停用")
			}
		}
	}
	for _, f := range []struct {
		key, label string
		max        int
		multiline  bool
	}{
		{stealthSettingTitle, "伪装页标题", stealthMaxTitleRunes, false},
		{stealthSettingMessage, "伪装页正文", stealthMaxMessageRunes, true},
		{stealthSettingFooter, "伪装页页脚", stealthMaxFooterRunes, false},
	} {
		if v, submitted := in[f.key]; submitted {
			norm, err := stealthText(v, f.label, f.max, f.multiline)
			if err != nil {
				return err
			}
			in[f.key] = norm
		}
	}
	if v, submitted := in[stealthSettingLoginPath]; submitted {
		norm, err := normalizeStealthLoginPath(v)
		if err != nil {
			return err
		}
		in[stealthSettingLoginPath] = norm
	}
	if !stealthBool(get(stealthSettingEnabled, "false")) {
		return nil
	}
	path, err := normalizeStealthLoginPath(get(stealthSettingLoginPath, ""))
	if err != nil {
		return err
	}
	if path == "" && !stealthBool(get(stealthSettingShowLogin, "false")) {
		// Enabled with no door at all: say so instead of silently shipping a site
		// whose login entry only exists through /?login=1.
		return fmt.Errorf("启用访客首页伪装时，请设置隐藏登录入口路径，或允许在伪装页显示登录入口")
	}
	return nil
}

type stealthPublicConfig struct {
	Enabled   bool   `json:"enabled"`
	Title     string `json:"title"`
	Message   string `json:"message"`
	Footer    string `json:"footer"`
	ShowLogin bool   `json:"show_login"`
	LoginPath string `json:"login_path"`
}

// stealthConfig builds the visitor-facing stealth description for /api/config.
//
// It carries no panel name, description, icon or mode on purpose: the browser
// needs exactly this much to draw the disguised page. LoginPath is part of the
// public config because the browser has to know which hash route opens the login
// dialog; it is a door, not a credential, and the login endpoint itself stays
// rate-limited and authenticated as before.
func (a *API) stealthConfig() stealthPublicConfig {
	enabled, _ := a.st.GetSetting(stealthSettingEnabled)
	cfg := stealthPublicConfig{
		Enabled:   stealthBool(enabled),
		Title:     stealthDefaultTitle,
		Message:   stealthDefaultMessage,
		Footer:    stealthDefaultFooter,
		ShowLogin: false,
		LoginPath: "",
	}
	if !cfg.Enabled {
		return cfg
	}
	if v, _ := a.st.GetSetting(stealthSettingTitle); v != "" {
		cfg.Title = v
	}
	if v, _ := a.st.GetSetting(stealthSettingMessage); v != "" {
		cfg.Message = v
	}
	if v, _ := a.st.GetSetting(stealthSettingFooter); v != "" {
		cfg.Footer = v
	}
	showLogin, _ := a.st.GetSetting(stealthSettingShowLogin)
	cfg.ShowLogin = stealthBool(showLogin)
	rawPath, _ := a.st.GetSetting(stealthSettingLoginPath)
	// A hand-edited invalid path must not lock the admin out of the login page.
	if path, err := normalizeStealthLoginPath(rawPath); err == nil && path != "" {
		cfg.LoginPath = path
	} else if rawPath != "" {
		cfg.LoginPath = stealthLoginPathFallback
	}
	return cfg
}

// stealthConfigFor reports what /api/config should hand to this requester.
//
// A browser whose session cookie is still valid is treated as logged in even though
// /api/config is fetched before the app knows that; it keeps seeing the real panel
// name so reloads do not flash the disguise. Everyone else gets the disguised view.
func (a *API) stealthConfigFor(r *http.Request) (stealthPublicConfig, bool) {
	cfg := a.stealthConfig()
	if !cfg.Enabled {
		return cfg, false
	}
	if a.browserSessionActive(r) {
		return cfg, true
	}
	return cfg, false
}

// stealthNeutralIcon is a plain, brand-free favicon used on the disguised page.
// The panel's own mark would otherwise tell every anonymous visitor which
// software they are looking at, whatever the body text says.
const stealthNeutralIcon = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect width='24' height='24' rx='5' fill='%23eef1ec'/%3E%3Crect x='5' y='6' width='14' height='2' rx='1' fill='%236b736c'/%3E%3Crect x='5' y='11' width='14' height='2' rx='1' fill='%236b736c'/%3E%3Crect x='5' y='16' width='9' height='2' rx='1' fill='%236b736c'/%3E%3C/svg%3E"

// stealthHTMLTitle replaces the panel name in the SPA shell for anonymous
// visitors: the tab title and favicon are visible before any script runs, so a
// <title>轻舟</title> gives the disguise away even when the body text does not.
func stealthRewriteHTML(body []byte, title string) []byte {
	out := body
	if i := bytes.Index(out, []byte("<title>")); i >= 0 {
		if j := bytes.Index(out[i:], []byte("</title>")); j > 0 {
			escaped := htmlEscapeStealth(title)
			out = append(append(append([]byte{}, out[:i]...), []byte("<title>"+escaped+"</title>")...), out[i+j+len("</title>"):]...)
		}
	}
	out = bytes.Replace(out, []byte(`href="/qingzhou-mark.svg"`), []byte(`href="`+stealthNeutralIcon+`"`), 1)
	return out
}

func htmlEscapeStealth(s string) string {
	r := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&#34;", "'", "&#39;")
	return r.Replace(s)
}

// stealthPageWrapper serves the SPA shell with a neutral tab title and favicon to
// anonymous visitors while the disguise is on. Everything else — assets, API,
// logged-in browsers, the login deep link — passes through untouched.
func (a *API) stealthPageWrapper(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			next.ServeHTTP(w, r)
			return
		}
		cfg, loggedIn := a.stealthConfigFor(r)
		if !cfg.Enabled || loggedIn {
			next.ServeHTTP(w, r)
			return
		}
		if r.URL.Query().Get("login") == "1" {
			// Login deep link: the visitor is about to see the real login dialog anyway.
			next.ServeHTTP(w, r)
			return
		}
		bw := &stealthBufferWriter{ResponseWriter: w, code: http.StatusOK}
		next.ServeHTTP(bw, r)
		body := bw.buf.Bytes()
		if bw.code == http.StatusOK && strings.HasPrefix(bw.Header().Get("Content-Type"), "text/html") {
			body = stealthRewriteHTML(body, cfg.Title)
			w.Header().Del("Content-Length")
		}
		w.WriteHeader(bw.code)
		if r.Method != http.MethodHead {
			_, _ = w.Write(body)
		}
	})
}

type stealthBufferWriter struct {
	http.ResponseWriter
	buf  bytes.Buffer
	code int
}

func (b *stealthBufferWriter) WriteHeader(code int) {
	// Keep the first status; http.ResponseWriter would also ignore later ones.
	if b.buf.Len() == 0 && b.code == http.StatusOK {
		b.code = code
	}
}

func (b *stealthBufferWriter) Write(p []byte) (int, error) { return b.buf.Write(p) }

// browserSessionActive reports whether the request carries a live browser session.
//
// Both credential channels count, exactly as authMiddleware accepts them: the SPA
// keeps its JWT in localStorage and sends it as a Bearer header, while OAuth2 and
// older sessions ride on the HttpOnly cookie. A valid, unrevoked session must keep
// seeing the real panel — otherwise a logged-in operator reloading the homepage
// would be shown their own disguise. Anything unparseable or revoked is treated as
// anonymous, so a forged header cannot turn the disguise off.
//
// Note this only decides what the *public config* looks like; it grants nothing.
// Every protected route still runs through authMiddleware unchanged.
func (a *API) browserSessionActive(r *http.Request) bool {
	tokStr := bearerOrCookie(r)
	if tokStr == "" || strings.HasPrefix(tokStr, "qz_at_") {
		// Machine API tokens are admin-API only and never drive a page view.
		return false
	}
	claims, err := auth.Parse(a.secret, tokStr)
	if err != nil || claims.ID == "" {
		return false
	}
	owner, valid := a.st.SessionOwner(claims.ID)
	return valid && owner == claims.UserID
}
