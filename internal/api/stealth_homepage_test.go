package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"qingzhou/internal/store"
)

func publicConfig(t *testing.T, a *API, r *http.Request) (map[string]any, string) {
	t.Helper()
	w := httptest.NewRecorder()
	a.handleConfig(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("config status %d: %s", w.Code, w.Body.String())
	}
	var response struct {
		Data map[string]any `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	return response.Data, w.Body.String()
}

func anonConfigRequest() *http.Request {
	return httptest.NewRequest(http.MethodGet, "/api/config", nil)
}

func TestStealthHomepageDefaultsOffAndKeepsLegacyConfig(t *testing.T) {
	a, st := newUserEditAPI(t)
	if err := st.SetSetting("site_name", "轻舟代理面板"); err != nil {
		t.Fatal(err)
	}
	data, body := publicConfig(t, a, anonConfigRequest())
	if data["site_name"] != "轻舟代理面板" {
		t.Fatalf("site_name = %#v", data["site_name"])
	}
	if data["register_mode"] == "closed" && data["registration_open"] == false {
		// registration defaults to closed on a fresh database; the assertion below
		// is about stealth, not about registration defaults.
	}
	stealth, ok := data["stealth_homepage"].(map[string]any)
	if !ok {
		t.Fatalf("stealth_homepage missing from public config: %s", body)
	}
	if stealth["enabled"] != false {
		t.Fatalf("stealth must default to off, got %#v", stealth["enabled"])
	}
	if data["homepage_mode"] == "stealth" {
		t.Fatal("homepage_mode must not be stealth when the setting is off")
	}
}

func TestStealthHomepageHidesPanelIdentityFromAnonymousVisitors(t *testing.T) {
	a, st := newUserEditAPI(t)
	for key, value := range map[string]string{
		"site_name":                   "轻舟代理面板",
		"site_description":            "高速稳定机场订阅，专线节点不限速",
		"brand_icon_data_uri":         "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==",
		"register_mode":               "open",
		"homepage_network_monitor":    "true",
		"homepage_server_cards":       "true",
		"stealth_homepage_enabled":    "true",
		"stealth_homepage_title":      "某某工作室",
		"stealth_homepage_message":    "本站正在整理内容，稍后回来。",
		"stealth_homepage_footer":     "© 2026 某某工作室",
		"stealth_login_path":          "/portal-8f3a",
		"stealth_homepage_show_login": "false",
	} {
		if err := st.SetSetting(key, value); err != nil {
			t.Fatal(err)
		}
	}

	data, body := publicConfig(t, a, anonConfigRequest())
	if data["site_name"] != "某某工作室" {
		t.Fatalf("site_name = %#v", data["site_name"])
	}
	if data["site_description"] != "" {
		t.Fatalf("site_description leaked: %#v", data["site_description"])
	}
	if data["brand_icon_data_uri"] != "" {
		t.Fatalf("brand icon leaked: %#v", data["brand_icon_data_uri"])
	}
	if data["homepage_mode"] != "stealth" {
		t.Fatalf("homepage_mode = %#v", data["homepage_mode"])
	}
	if data["homepage_network_monitor"] != false || data["homepage_server_cards"] != false {
		t.Fatalf("public monitor switches leaked: %#v / %#v", data["homepage_network_monitor"], data["homepage_server_cards"])
	}
	if data["register_mode"] != "closed" || data["registration_open"] != false {
		t.Fatalf("registration must read as closed while disguised: %#v / %#v", data["register_mode"], data["registration_open"])
	}
	for _, leak := range []string{"轻舟代理面板", "高速稳定机场订阅", "iVBORw0KGgo", "不限速"} {
		if strings.Contains(body, leak) {
			t.Fatalf("public config leaked %q: %s", leak, body)
		}
	}
	stealth := data["stealth_homepage"].(map[string]any)
	if stealth["enabled"] != true || stealth["title"] != "某某工作室" || stealth["message"] != "本站正在整理内容，稍后回来。" {
		t.Fatalf("stealth config = %#v", stealth)
	}
	if stealth["footer"] != "© 2026 某某工作室" || stealth["show_login"] != false || stealth["login_path"] != "/portal-8f3a" {
		t.Fatalf("stealth config = %#v", stealth)
	}
}

func TestStealthHomepageUsesMaintenanceCopyWhenUnset(t *testing.T) {
	a, st := newUserEditAPI(t)
	if err := st.SetSetting("stealth_homepage_enabled", "true"); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting("stealth_login_path", "/portal-8f3a"); err != nil {
		t.Fatal(err)
	}
	data, _ := publicConfig(t, a, anonConfigRequest())
	if data["site_name"] != stealthDefaultTitle {
		t.Fatalf("default title = %#v", data["site_name"])
	}
	stealth := data["stealth_homepage"].(map[string]any)
	if stealth["message"] != stealthDefaultMessage || stealth["footer"] != "" {
		t.Fatalf("defaults = %#v", stealth)
	}
}

func TestStealthHomepageStillServesRealConfigToLoggedInSession(t *testing.T) {
	a, st := newUserEditAPI(t)
	if err := st.SetSetting("site_name", "轻舟代理面板"); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting("stealth_homepage_enabled", "true"); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting("stealth_login_path", "/portal-8f3a"); err != nil {
		t.Fatal(err)
	}
	uid, err := st.CreateUser(store.NewUser{Username: "member", PasswordHash: "h"})
	if err != nil {
		t.Fatal(err)
	}
	user, err := st.UserByID(uid)
	if err != nil || user == nil {
		t.Fatal(err)
	}
	tok, err := a.issueLogin(httptest.NewRecorder(), httptest.NewRequest("POST", "/", nil), user)
	if err != nil {
		t.Fatal(err)
	}

	req := httptest.NewRequest(http.MethodGet, "/api/config", nil)
	req.AddCookie(&http.Cookie{Name: cookieName, Value: tok})
	data, _ := publicConfig(t, a, req)
	if data["site_name"] != "轻舟代理面板" {
		t.Fatalf("logged-in visitor must still see the real panel name, got %#v", data["site_name"])
	}
	if data["homepage_mode"] == "stealth" {
		t.Fatal("logged-in visitor must not be served the disguised homepage mode")
	}
}

func TestStealthHomepageIgnoresForgedOrStaleSessionCookie(t *testing.T) {
	a, st := newUserEditAPI(t)
	if err := st.SetSetting("site_name", "轻舟代理面板"); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting("stealth_homepage_enabled", "true"); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting("stealth_login_path", "/portal-8f3a"); err != nil {
		t.Fatal(err)
	}
	for _, forged := range []string{"", "not-a-jwt", "aaa.bbb.ccc"} {
		req := httptest.NewRequest(http.MethodGet, "/api/config", nil)
		req.AddCookie(&http.Cookie{Name: cookieName, Value: forged})
		data, _ := publicConfig(t, a, req)
		if data["site_name"] != stealthDefaultTitle {
			t.Fatalf("forged cookie %q bypassed the disguise: %#v", forged, data["site_name"])
		}
	}
}

func TestStealthSettingsRejectBadValuesBeforeWriting(t *testing.T) {
	a, st := newUserEditAPI(t)
	if err := st.SetSetting("site_name", "before"); err != nil {
		t.Fatal(err)
	}
	for _, body := range []string{
		`{"site_name":"after","stealth_login_path":"/login"}`,
		`{"site_name":"after","stealth_login_path":"/admin"}`,
		`{"site_name":"after","stealth_login_path":"/dashboard/home"}`,
		`{"site_name":"after","stealth_login_path":"/api/config"}`,
		`{"site_name":"after","stealth_login_path":"/"}`,
		`{"site_name":"after","stealth_login_path":"/bad path"}`,
		`{"site_name":"after","stealth_login_path":"/注入"}`,
		`{"site_name":"after","stealth_homepage_enabled":"maybe"}`,
		`{"site_name":"after","stealth_homepage_title":"` + strings.Repeat("长", 81) + `"}`,
		`{"site_name":"after","stealth_homepage_message":"` + strings.Repeat("文", 2001) + `"}`,
		`{"site_name":"after","stealth_homepage_footer":"` + strings.Repeat("脚", 201) + `"}`,
		`{"site_name":"after","stealth_homepage_title":"a\u0007b"}`,
		`{"site_name":"after","stealth_homepage_enabled":"true"}`,
	} {
		w := putSettings(a, body)
		if w.Code != http.StatusBadRequest {
			t.Fatalf("body %s: status %d, response %s", body, w.Code, w.Body.String())
		}
		if got, _ := st.GetSetting("site_name"); got != "before" {
			t.Fatalf("invalid stealth config partially wrote settings: site_name=%q", got)
		}
	}
}

func TestStealthSettingsRoundTripAndNormalize(t *testing.T) {
	a, st := newUserEditAPI(t)
	body := `{"stealth_homepage_enabled":"true","stealth_homepage_title":"  某某工作室\n第二行  ","stealth_homepage_message":"第一行\r\n第二行","stealth_homepage_footer":"  页脚  ","stealth_login_path":"  Portal-8F3A/  "}`
	if w := putSettings(a, body); w.Code != http.StatusOK {
		t.Fatalf("status %d: %s", w.Code, w.Body.String())
	}
	want := map[string]string{
		"stealth_homepage_enabled": "true",
		"stealth_homepage_title":   "某某工作室 第二行",
		"stealth_homepage_message": "第一行\n第二行",
		"stealth_homepage_footer":  "页脚",
		"stealth_login_path":       "/portal-8f3a",
	}
	for key, expected := range want {
		if got, _ := st.GetSetting(key); got != expected {
			t.Fatalf("%s = %q, want %q", key, got, expected)
		}
	}
	data, _ := publicConfig(t, a, anonConfigRequest())
	stealth := data["stealth_homepage"].(map[string]any)
	if stealth["login_path"] != "/portal-8f3a" || stealth["message"] != "第一行\n第二行" {
		t.Fatalf("normalized stealth config = %#v", stealth)
	}
}

func TestStealthSettingsEnablementRequiresADoorOrAVisibleLogin(t *testing.T) {
	a, st := newUserEditAPI(t)
	if w := putSettings(a, `{"stealth_homepage_enabled":"true","stealth_homepage_show_login":"true"}`); w.Code != http.StatusOK {
		t.Fatalf("explicit login button must be enough: %d %s", w.Code, w.Body.String())
	}
	if err := st.SetSetting("stealth_login_path", ""); err != nil {
		t.Fatal(err)
	}
	if w := putSettings(a, `{"stealth_homepage_show_login":"false"}`); w.Code != http.StatusBadRequest {
		t.Fatalf("disabling the last login door must be refused, got %d %s", w.Code, w.Body.String())
	}
	if got, _ := st.GetSetting("stealth_homepage_show_login"); got != "true" {
		t.Fatalf("refused write still changed show_login to %q", got)
	}
	// Turning the feature off again is always allowed, whatever the door state.
	if w := putSettings(a, `{"stealth_homepage_enabled":"false"}`); w.Code != http.StatusOK {
		t.Fatalf("disabling must always succeed: %d %s", w.Code, w.Body.String())
	}
}

func TestStealthHandEditedInvalidLoginPathFallsBackWithoutLockingOut(t *testing.T) {
	a, st := newUserEditAPI(t)
	if err := st.SetSetting("stealth_homepage_enabled", "true"); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting("stealth_login_path", "/login"); err != nil {
		t.Fatal(err)
	}
	data, _ := publicConfig(t, a, anonConfigRequest())
	stealth := data["stealth_homepage"].(map[string]any)
	if stealth["login_path"] != stealthLoginPathFallback {
		t.Fatalf("login_path = %#v, want fallback %q", stealth["login_path"], stealthLoginPathFallback)
	}
}

// 伪装只改变展示：接口鉴权、登录与既有深链一律照旧。
func TestStealthHomepageDoesNotChangeAuthenticationBehaviour(t *testing.T) {
	a, st, h, _ := newTestAPIAndAdmin(t)
	if w := doAuthedJSON(t, h, http.MethodPut, "/api/admin/settings", "", J{}); w.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated settings write = %d", w.Code)
	}
	if err := st.SetSetting("site_name", "轻舟代理面板"); err != nil {
		t.Fatal(err)
	}
	for key, value := range map[string]string{
		"stealth_homepage_enabled": "true",
		"stealth_login_path":       "/portal-8f3a",
	} {
		if err := st.SetSetting(key, value); err != nil {
			t.Fatal(err)
		}
	}

	// 受保护接口依然要求登录。
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/user/dashboard", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("dashboard without session = %d", rec.Code)
	}

	// 登录接口照常工作，登录后能看到真实面板。
	login := httptest.NewRequest(http.MethodPost, "/api/auth/login",
		strings.NewReader(`{"username":"admin","password":"adminpassword123"}`))
	login.RemoteAddr = "127.0.0.1:12345"
	lr := httptest.NewRecorder()
	h.ServeHTTP(lr, login)
	if lr.Code != http.StatusOK {
		t.Fatalf("login while disguised: %d %s", lr.Code, lr.Body.String())
	}
	var token string
	var payload struct {
		Data struct {
			Token string `json:"token"`
		} `json:"data"`
	}
	if err := json.Unmarshal(lr.Body.Bytes(), &payload); err != nil || payload.Data.Token == "" {
		t.Fatalf("login response: %s", lr.Body.String())
	}
	token = payload.Data.Token

	meReq := httptest.NewRequest(http.MethodGet, "/api/config", nil)
	meReq.RemoteAddr = "127.0.0.1:12345"
	meReq.Header.Set("Authorization", "Bearer "+token)
	meRec := httptest.NewRecorder()
	h.ServeHTTP(meRec, meReq)
	if !strings.Contains(meRec.Body.String(), "轻舟代理面板") {
		t.Fatalf("authenticated config lost the real site name: %s", meRec.Body.String())
	}
	_ = a
}

func TestStealthSettingsNeverAcceptHTMLOrScriptContent(t *testing.T) {
	a, _ := newUserEditAPI(t)
	// Angle brackets are allowed as literal text — the page renders them as text,
	// never as markup — but control characters and oversize payloads are not.
	if w := putSettings(a, `{"stealth_homepage_enabled":"true","stealth_login_path":"/portal-8f3a","stealth_homepage_message":"<script>alert(1)</script>"}`); w.Code != http.StatusOK {
		t.Fatalf("literal markup should be stored as text: %d %s", w.Code, w.Body.String())
	}
	data, body := publicConfig(t, a, anonConfigRequest())
	stealth := data["stealth_homepage"].(map[string]any)
	if stealth["message"] != "<script>alert(1)</script>" {
		t.Fatalf("message = %#v", stealth["message"])
	}
	// json.Marshal escapes the closing tag, so the payload can never break out of
	// a script context even if a caller inlines the response.
	if strings.Contains(body, "</script>") {
		t.Fatalf("response contains a literal </script>: %s", body)
	}
}

func TestNormalizeStealthLoginPathAcceptsAndRejects(t *testing.T) {
	okCases := map[string]string{
		"portal":        "/portal",
		"/Portal-8F3A":  "/portal-8f3a",
		" /a_b.c ":      "/a_b.c",
		"x/y/z":         "/x/y/z",
		"/portal-8f3a/": "/portal-8f3a",
	}
	for raw, want := range okCases {
		got, err := normalizeStealthLoginPath(raw)
		if err != nil || got != want {
			t.Fatalf("normalize(%q) = %q, %v; want %q", raw, got, err, want)
		}
	}
	for _, raw := range []string{"/login", "login", "/admin/x", "/_qz/themes", "/api/user", "/sub/abc", "/assets/a.js", "/a//b", "/../etc", "/портал"} {
		if got, err := normalizeStealthLoginPath(raw); err == nil {
			t.Fatalf("normalize(%q) unexpectedly accepted as %q", raw, got)
		}
	}
	// Query and fragment markers are not part of a path here.
	if _, err := normalizeStealthLoginPath("/portal?x=1"); err == nil {
		t.Fatal("query string in login path must be rejected")
	}
	if _, err := normalizeStealthLoginPath("/portal#x"); err == nil {
		t.Fatal("fragment in login path must be rejected")
	}
	if u, err := url.Parse("/portal-8f3a"); err != nil || u.Path != "/portal-8f3a" {
		t.Fatalf("sanity: %v", err)
	}
}

// 伪装页的标签页标题与图标：它们在任何脚本运行前就显示，正文再干净也没用。
func TestStealthRewritesTheHTMLShellForAnonymousVisitors(t *testing.T) {
	shell := []byte(`<!doctype html><html><head><title>轻舟</title>` +
		`<link rel="icon" type="image/svg+xml" href="/qingzhou-mark.svg"></head><body></body></html>`)

	out := string(stealthRewriteHTML(shell, "某某 <工作室>"))
	if strings.Contains(out, "轻舟") {
		t.Fatalf("panel name still in the tab title: %s", out)
	}
	if !strings.Contains(out, "<title>某某 &lt;工作室&gt;</title>") {
		t.Fatalf("disguised title missing or unescaped: %s", out)
	}
	if strings.Contains(out, "/qingzhou-mark.svg") {
		t.Fatalf("panel favicon still referenced: %s", out)
	}
	if !strings.Contains(out, "data:image/svg+xml") {
		t.Fatalf("neutral favicon missing: %s", out)
	}
}

func TestStealthPageWrapperOnlyTouchesAnonymousHTML(t *testing.T) {
	a, st, h, _ := newTestAPIAndAdmin(t)
	if err := st.SetSetting("stealth_homepage_enabled", "true"); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting("stealth_homepage_title", "某某工作室"); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting("stealth_login_path", "/portal-8f3a"); err != nil {
		t.Fatal(err)
	}
	htmlHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/assets/") {
			w.Header().Set("Content-Type", "text/javascript")
			_, _ = w.Write([]byte("console.log('轻舟')"))
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(`<!doctype html><title>轻舟</title><link rel="icon" href="/qingzhou-mark.svg">`))
	})
	wrapped := a.stealthPageWrapper(htmlHandler)

	// 匿名访客：标题与图标被替换。
	anon := httptest.NewRecorder()
	wrapped.ServeHTTP(anon, httptest.NewRequest(http.MethodGet, "/", nil))
	if strings.Contains(anon.Body.String(), "轻舟") || !strings.Contains(anon.Body.String(), "某某工作室") {
		t.Fatalf("anonymous shell not disguised: %s", anon.Body.String())
	}

	// 登录深链：即将展示真正的登录框，不改。
	deep := httptest.NewRecorder()
	wrapped.ServeHTTP(deep, httptest.NewRequest(http.MethodGet, "/?login=1", nil))
	if !strings.Contains(deep.Body.String(), "轻舟") {
		t.Fatalf("login deep link must keep the real shell: %s", deep.Body.String())
	}

	// 静态资源：原样透传。
	asset := httptest.NewRecorder()
	wrapped.ServeHTTP(asset, httptest.NewRequest(http.MethodGet, "/assets/app.js", nil))
	if asset.Body.String() != "console.log('轻舟')" {
		t.Fatalf("asset was rewritten: %s", asset.Body.String())
	}

	// 已登录浏览器：看到真实品牌。
	login := httptest.NewRequest(http.MethodPost, "/api/auth/login",
		strings.NewReader(`{"username":"admin","password":"adminpassword123"}`))
	login.RemoteAddr = "127.0.0.1:12345"
	lr := httptest.NewRecorder()
	h.ServeHTTP(lr, login)
	var payload struct {
		Data struct {
			Token string `json:"token"`
		} `json:"data"`
	}
	if err := json.Unmarshal(lr.Body.Bytes(), &payload); err != nil || payload.Data.Token == "" {
		t.Fatalf("login failed: %s", lr.Body.String())
	}
	authed := httptest.NewRequest(http.MethodGet, "/", nil)
	authed.Header.Set("Authorization", "Bearer "+payload.Data.Token)
	authedRec := httptest.NewRecorder()
	wrapped.ServeHTTP(authedRec, authed)
	if !strings.Contains(authedRec.Body.String(), "轻舟") {
		t.Fatalf("logged-in browser must keep the real shell: %s", authedRec.Body.String())
	}
}

// 伪装开启时，受保护页面的接口鉴权不变，但未知接口路径必须是 404 而不是 500/HTML。
func TestUnknownAPIPathIs404NotAnErrorOrHTML(t *testing.T) {
	_, _, h, _ := newTestAPIAndAdmin(t)
	for _, path := range []string{"/api/does-not-exist", "/api/user/plans/1/bandwidth"} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(http.MethodPut, path, strings.NewReader("{}")))
		if w.Code != http.StatusNotFound {
			t.Fatalf("%s status = %d, want 404 (body %s)", path, w.Code, w.Body.String())
		}
		if ct := w.Header().Get("Content-Type"); !strings.Contains(ct, "json") {
			t.Fatalf("%s content-type = %q, want JSON", path, ct)
		}
	}
}
