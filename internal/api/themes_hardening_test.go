package api

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"qingzhou/internal/store"
	"qingzhou/internal/themes"
)

func themeState(t *testing.T, st *themes.StateStore) themes.ActiveState {
	t.Helper()
	cur, err := st.Load()
	if err != nil {
		t.Fatalf("load theme state: %v", err)
	}
	return cur
}

func uploadThemeZip(t *testing.T, router http.Handler, token string, zipBytes []byte, name string) {
	t.Helper()
	var mp bytes.Buffer
	mw := multipart.NewWriter(&mp)
	fw, err := mw.CreateFormFile("file", name)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := fw.Write(zipBytes); err != nil {
		t.Fatal(err)
	}
	if err := mw.Close(); err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/admin/themes/upload", &mp)
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("upload %s: %d %s", name, rec.Code, rec.Body.String())
	}
}

func themePage(router http.Handler, cookie *http.Cookie) string {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	if cookie != nil {
		req.AddCookie(cookie)
	}
	router.ServeHTTP(rec, req)
	return rec.Body.String()
}

func postTheme(t *testing.T, router http.Handler, token, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(rec, req)
	return rec
}

func TestUnverifiedThemeConfirmTrialLogoutAndForceBuiltin(t *testing.T) {
	app, router, adminTok, _, adminPass, _ := newThemeTestAPI(t)
	zipBytes, _ := makeThemeZipBytes(t, "offline-theme", "1.0.0", "OFFLINE_THEME")
	uploadThemeZip(t, router, adminTok, zipBytes, "offline-theme.zip")

	denied := postTheme(t, router, adminTok, "/api/admin/themes/trial", `{"id":"offline-theme","version":"1.0.0"}`)
	if denied.Code != http.StatusBadRequest || !strings.Contains(denied.Body.String(), "confirm=true") {
		t.Fatalf("trial confirm required: %d %s", denied.Code, denied.Body.String())
	}
	actDenied := postTheme(t, router, adminTok, "/api/admin/themes/activate", `{"id":"offline-theme","version":"1.0.0"}`)
	if actDenied.Code != http.StatusBadRequest || !strings.Contains(actDenied.Body.String(), "confirm=true") {
		t.Fatalf("activate confirm required: %d %s", actDenied.Code, actDenied.Body.String())
	}

	started := postTheme(t, router, adminTok, "/api/admin/themes/trial", `{"id":"offline-theme","version":"1.0.0","confirm":true}`)
	if started.Code != http.StatusOK {
		t.Fatalf("trial: %d %s", started.Code, started.Body.String())
	}
	var trialCookie *http.Cookie
	for _, c := range started.Result().Cookies() {
		if c.Name == themes.TrialCookieName {
			trialCookie = c
		}
	}
	if trialCookie == nil {
		t.Fatal("missing trial cookie")
	}
	if !strings.Contains(themePage(router, trialCookie), "OFFLINE_THEME") {
		t.Fatal("expected trial theme")
	}

	admin, err := app.st.UserByUsername("admin")
	if err != nil || admin == nil {
		t.Fatal(err)
	}
	if _, err := app.st.DB().Exec(`UPDATE users SET status='banned' WHERE id=?`, admin.ID); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(themePage(router, trialCookie), "OFFLINE_THEME") {
		t.Fatal("banned admin trial cookie must be ignored")
	}
	if _, err := app.st.DB().Exec(`UPDATE users SET status='active', role='user' WHERE id=?`, admin.ID); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(themePage(router, trialCookie), "OFFLINE_THEME") {
		t.Fatal("demoted admin trial cookie must be ignored")
	}
	if _, err := app.st.DB().Exec(`UPDATE users SET role='admin' WHERE id=?`, admin.ID); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(themePage(router, trialCookie), "OFFLINE_THEME") {
		t.Fatal("restored admin should see the trial again")
	}

	recOut := httptest.NewRecorder()
	reqOut := httptest.NewRequest(http.MethodPost, "/api/auth/logout", nil)
	reqOut.Header.Set("Authorization", "Bearer "+adminTok)
	router.ServeHTTP(recOut, reqOut)
	if recOut.Code != http.StatusOK {
		t.Fatalf("logout: %d %s", recOut.Code, recOut.Body.String())
	}
	cleared := false
	for _, c := range recOut.Result().Cookies() {
		if c.Name == themes.TrialCookieName && c.MaxAge < 0 {
			cleared = true
		}
	}
	if !cleared {
		t.Fatal("logout did not clear the trial cookie")
	}
	if strings.Contains(themePage(router, trialCookie), "OFFLINE_THEME") {
		t.Fatal("logged-out session must not keep the trial")
	}

	// Log in again; the uploaded theme is still on disk and still unverified.
	recLogin := httptest.NewRecorder()
	reqLogin := httptest.NewRequest(http.MethodPost, "/api/auth/login", jsonBody(t, map[string]string{
		"username": "admin",
		"password": adminPass,
	}))
	reqLogin.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(recLogin, reqLogin)
	var env struct {
		Code int `json:"code"`
		Data struct {
			Token string `json:"token"`
		} `json:"data"`
	}
	if err := json.Unmarshal(recLogin.Body.Bytes(), &env); err != nil || env.Code != 0 || env.Data.Token == "" {
		t.Fatalf("relogin: %d %s", recLogin.Code, recLogin.Body.String())
	}
	adminTok = env.Data.Token

	activated := postTheme(t, router, adminTok, "/api/admin/themes/activate", `{"id":"offline-theme","version":"1.0.0","confirm":true}`)
	if activated.Code != http.StatusOK || themeState(t, app.themeState).Active.ID != "offline-theme" {
		t.Fatalf("activate: %d %s", activated.Code, activated.Body.String())
	}
	t.Setenv("QZ_THEME", "builtin")
	if strings.Contains(themePage(router, nil), "OFFLINE_THEME") {
		t.Fatal("QZ_THEME=builtin still served the external theme")
	}
	t.Setenv("QZ_THEME", "")
	if !strings.Contains(themePage(router, nil), "OFFLINE_THEME") {
		t.Fatal("expected external theme after clearing QZ_THEME")
	}

	if _, err := app.st.CreateUser(store.NewUser{Username: "oidcadmin", PasswordHash: "!oauth2", Role: "admin"}); err != nil {
		t.Fatal(err)
	}
	recOIDC := httptest.NewRecorder()
	reqOIDC := httptest.NewRequest(http.MethodPost, themes.RecoveryPath+"/action", jsonBody(t, map[string]string{
		"username": "oidcadmin",
		"password": "anything",
		"action":   "restore_builtin",
	}))
	reqOIDC.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(recOIDC, reqOIDC)
	if recOIDC.Code != http.StatusUnauthorized || !strings.Contains(recOIDC.Body.String(), "管理员用户名或密码错误") || strings.Contains(recOIDC.Body.String(), "OIDC") || strings.Contains(recOIDC.Body.String(), "qingzhou theme reset") {
		t.Fatalf("oidc recovery must not reveal the account type: %d %s", recOIDC.Code, recOIDC.Body.String())
	}
	page := httptest.NewRecorder()
	router.ServeHTTP(page, httptest.NewRequest(http.MethodGet, themes.RecoveryPath, nil))
	html := page.Body.String()
	if !strings.Contains(html, "QZ_THEME=builtin") || !strings.Contains(html, "qingzhou theme reset") {
		t.Fatal("recovery page missing the password-less escape hatch")
	}
	if themeState(t, app.themeState).Active.ID != "offline-theme" {
		t.Fatal("failed oidc recovery must not change the active theme")
	}
}

func TestSignedOfficialCatalogSkipsConfirm(t *testing.T) {
	app, router, adminTok, _, _, _ := newThemeTestAPI(t)
	zipBytes, zipSHA := makeThemeZipBytes(t, "signed-theme", "1.0.0", "SIGNED_THEME")
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	var body []byte
	var sig string
	var srv *httptest.Server
	srv = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/catalog.json":
			_, _ = w.Write(body)
		case "/catalog.json.sig":
			_, _ = w.Write([]byte(sig))
		case "/signed-theme.zip":
			_, _ = w.Write(zipBytes)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	body = []byte(`{"catalogVersion":1,"themes":[{"id":"signed-theme","name":"Signed","author":"qz","pages":["public","user","admin"],"releases":[{"version":"1.0.0","apiContract":1,"manifestVersion":1,"downloadUrl":"` + srv.URL + `/signed-theme.zip","sha256":"` + zipSHA + `"}]}]}`)
	sig = base64.StdEncoding.EncodeToString(ed25519.Sign(priv, body)) + "\n"
	t.Cleanup(themes.OverrideCatalogPublicKey(base64.StdEncoding.EncodeToString(pub)))
	t.Cleanup(themes.OverrideOfficialCatalogURL(srv.URL + "/catalog.json"))
	app.SetThemesDir(app.themes.Dir(), srv.URL+"/catalog.json")
	app.themeHTTPClient = srv.Client()

	started := postTheme(t, router, adminTok, "/api/admin/themes/install", `{"id":"signed-theme","version":"1.0.0"}`)
	if started.Code != http.StatusOK {
		t.Fatalf("install: %d %s", started.Code, started.Body.String())
	}
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		st := app.themes.InstallStatus()
		if st.Status == "done" {
			break
		}
		if st.Status == "error" {
			t.Fatalf("install failed: %s", st.Message)
		}
		time.Sleep(20 * time.Millisecond)
	}
	if app.themes.InstallStatus().Status != "done" {
		t.Fatalf("install did not finish: %+v", app.themes.InstallStatus())
	}
	installed, err := app.themes.Get("signed-theme", "1.0.0")
	if err != nil || !installed.Verified {
		t.Fatalf("signed catalog install should be verified: %+v %v", installed, err)
	}

	// A verified package skips the trust prompt, but a theme that does not
	// declare a routing UI still needs an explicit confirm before it becomes
	// the site default.
	trial := postTheme(t, router, adminTok, "/api/admin/themes/trial", `{"id":"signed-theme","version":"1.0.0"}`)
	if trial.Code != http.StatusBadRequest || !strings.Contains(trial.Body.String(), "分流规则") || strings.Contains(trial.Body.String(), "未通过官方目录签名校验") {
		t.Fatalf("verified theme still needs a routing confirm, not a trust confirm: %d %s", trial.Code, trial.Body.String())
	}
	trial = postTheme(t, router, adminTok, "/api/admin/themes/trial", `{"id":"signed-theme","version":"1.0.0","confirm":true}`)
	if trial.Code != http.StatusOK {
		t.Fatalf("verified trial with routing confirm: %d %s", trial.Code, trial.Body.String())
	}
	activated := postTheme(t, router, adminTok, "/api/admin/themes/activate", `{"id":"signed-theme","version":"1.0.0","confirm":true}`)
	if activated.Code != http.StatusOK || themeState(t, app.themeState).Active.ID != "signed-theme" {
		t.Fatalf("verified activate: %d %s", activated.Code, activated.Body.String())
	}

	list := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/admin/themes?catalog=1", nil)
	req.Header.Set("Authorization", "Bearer "+adminTok)
	router.ServeHTTP(list, req)
	if list.Code != http.StatusOK || !strings.Contains(list.Body.String(), `"catalog_trust":"signed"`) {
		t.Fatalf("catalog trust: %d %s", list.Code, list.Body.String())
	}
	if !strings.Contains(list.Body.String(), "第三方前端代码") {
		t.Fatal("admin payload missing the trust warning")
	}
}

func TestThemeRollbackAdminAPIAndRecoveryPage(t *testing.T) {
	app, router, adminTok, _, adminPass, _ := newThemeTestAPI(t)
	v1, _ := makeThemeZipBytes(t, "offline-theme", "1.0.0", "THEME_V1")
	uploadThemeZip(t, router, adminTok, v1, "offline-theme-1.0.0.zip")

	activated := postTheme(t, router, adminTok, "/api/admin/themes/activate", `{"id":"offline-theme","version":"1.0.0","confirm":true}`)
	if activated.Code != http.StatusOK || themeState(t, app.themeState).Active.Version != "1.0.0" {
		t.Fatalf("activate v1: %d %s state=%+v", activated.Code, activated.Body.String(), themeState(t, app.themeState))
	}
	if !strings.Contains(themePage(router, nil), "THEME_V1") {
		t.Fatal("site should be serving the activated theme")
	}

	rolled := postTheme(t, router, adminTok, "/api/admin/themes/rollback", `{}`)
	if rolled.Code != http.StatusOK {
		t.Fatalf("admin rollback: %d %s", rolled.Code, rolled.Body.String())
	}
	if !themeState(t, app.themeState).Active.IsBuiltin() || themeState(t, app.themeState).Previous.Version != "1.0.0" {
		t.Fatalf("admin rollback should restore builtin and remember v1, got %+v", themeState(t, app.themeState))
	}
	if strings.Contains(themePage(router, nil), "THEME_V1") {
		t.Fatal("builtin page must not contain the rolled-back theme")
	}

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, themes.RecoveryPath+"/action", jsonBody(t, map[string]string{
		"username": "admin",
		"password": adminPass,
		"action":   "rollback",
	}))
	req.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "已回滚") {
		t.Fatalf("recovery rollback: %d %s", rec.Code, rec.Body.String())
	}
	if themeState(t, app.themeState).Active.ID != "offline-theme" || themeState(t, app.themeState).Active.Version != "1.0.0" {
		t.Fatalf("recovery rollback should return to v1, got %+v", themeState(t, app.themeState))
	}
	if !strings.Contains(themePage(router, nil), "THEME_V1") {
		t.Fatal("after recovery rollback the site should serve v1 again")
	}
}
