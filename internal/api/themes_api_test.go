package api

import (
	"archive/zip"
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"qingzhou/internal/auth"
	"qingzhou/internal/config"
	"qingzhou/internal/store"
	"qingzhou/internal/themes"
)

func makeThemeZipBytes(t *testing.T, id, ver, marker string) ([]byte, string) {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	manifest, _ := json.Marshal(themes.Manifest{
		ManifestVersion: 1,
		ID:              id,
		Name:            "Official " + id,
		Version:         ver,
		Author:          "qingzhou",
		APIContract:     1,
		Entry:           "index.html",
		Pages:           []string{"public", "user", "admin"},
	})
	files := map[string][]byte{
		"theme.json":     manifest,
		"index.html":     []byte(`<!doctype html><html><head><title>` + marker + `</title><script type="module" src="./assets/main.js"></script></head><body>` + marker + `</body></html>`),
		"assets/main.js": []byte(`console.log("` + marker + `");`),
	}
	for name, data := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write(data); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(buf.Bytes())
	return buf.Bytes(), hex.EncodeToString(sum[:])
}

func randomTestCredential(t *testing.T) string {
	t.Helper()
	var b [12]byte
	if _, err := rand.Read(b[:]); err != nil {
		t.Fatal(err)
	}
	return "qz-" + hex.EncodeToString(b[:])
}

func jsonBody(t *testing.T, v any) *bytes.Reader {
	t.Helper()
	raw, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return bytes.NewReader(raw)
}

func newThemeTestAPI(t *testing.T) (*API, http.Handler, string, string, string, string) {
	t.Helper()
	t.Setenv("QZ_WEB_DIR", "")
	tmp := t.TempDir()
	st, err := store.Open(filepath.Join(tmp, "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	adminCred := randomTestCredential(t)
	userCred := randomTestCredential(t)
	if _, err := st.Seed(&config.Config{AdminUsername: "admin", AdminPassword: adminCred}); err != nil {
		t.Fatal(err)
	}
	uHash, err := auth.HashPassword(userCred)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateUser(store.NewUser{
		Username:     "bob",
		Email:        "bob@example.com",
		PasswordHash: uHash,
		Role:         "user",
	}); err != nil {
		t.Fatal(err)
	}
	secret := []byte(randomTestCredential(t))
	app := New(st, secret, nil)
	t.Cleanup(app.Close)
	app.SetThemesDir(filepath.Join(tmp, "themes"), "")
	router := app.Router()

	login := func(user, cred string) string {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/auth/login", jsonBody(t, map[string]string{
			"username": user,
			"password": cred,
		}))
		req.Header.Set("Content-Type", "application/json")
		router.ServeHTTP(rec, req)
		var env struct {
			Code int `json:"code"`
			Data struct {
				Token string `json:"token"`
			} `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil || env.Code != 0 || env.Data.Token == "" {
			t.Fatalf("login %s failed: %d %s", user, rec.Code, rec.Body.String())
		}
		return env.Data.Token
	}

	return app, router, login("admin", adminCred), login("bob", userCred), adminCred, userCred
}

func TestThemeAdminAPILifecycleTrialAndRecovery(t *testing.T) {
	app, router, adminTok, userTok, adminCred, userCred := newThemeTestAPI(t)

	// 1. Non-admin is forbidden from theme endpoints.
	recUser := httptest.NewRecorder()
	reqUser := httptest.NewRequest(http.MethodGet, "/api/admin/themes", nil)
	reqUser.Header.Set("Authorization", "Bearer "+userTok)
	router.ServeHTTP(recUser, reqUser)
	if recUser.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for non-admin, got %d", recUser.Code)
	}

	// 2. Serve mock official catalog + ZIP over httptest.Server for remote install verification.
	zipBytes, zipSHA := makeThemeZipBytes(t, "official-react", "1.0.0", "REACT_THEME_V1")
	var catSrv *httptest.Server
	catSrv = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/catalog.json":
			_ = json.NewEncoder(w).Encode(themes.Catalog{
				CatalogVersion: 1,
				Themes: []themes.CatalogTheme{{
					ID: "official-react", Name: "轻舟 React", Author: "qingzhou",
					Pages: []string{"public", "user", "admin"},
					Releases: []themes.CatalogRelease{{
						Version: "1.0.0", APIContract: 1, ManifestVersion: 1,
						DownloadURL: catSrv.URL + "/official-react-1.0.0.zip",
						SHA256:      zipSHA,
					}},
				}},
			})
		case "/official-react-1.0.0.zip":
			_, _ = w.Write(zipBytes)
		default:
			http.NotFound(w, r)
		}
	}))
	defer catSrv.Close()
	app.SetThemesDir(app.themes.Dir(), catSrv.URL+"/catalog.json")
	app.themeHTTPClient = catSrv.Client()

	// 3. Offline upload of a second version (1.0.1) via multipart form.
	zipV2, _ := makeThemeZipBytes(t, "official-react", "1.0.1", "REACT_THEME_V2")
	var mp bytes.Buffer
	mw := multipart.NewWriter(&mp)
	fw, err := mw.CreateFormFile("file", "official-react-1.0.1.zip")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = fw.Write(zipV2)
	_ = mw.Close()

	recUp := httptest.NewRecorder()
	reqUp := httptest.NewRequest(http.MethodPost, "/api/admin/themes/upload", &mp)
	reqUp.Header.Set("Authorization", "Bearer "+adminTok)
	reqUp.Header.Set("Content-Type", mw.FormDataContentType())
	router.ServeHTTP(recUp, reqUp)
	if recUp.Code != http.StatusOK || !strings.Contains(recUp.Body.String(), `"version":"1.0.1"`) {
		t.Fatalf("upload failed: %d %s", recUp.Code, recUp.Body.String())
	}

	// 4. Online install from mock official catalog (async job -> poll until done).
	recInst := httptest.NewRecorder()
	reqInst := httptest.NewRequest(http.MethodPost, "/api/admin/themes/install", strings.NewReader(`{"id":"official-react","version":"1.0.0"}`))
	reqInst.Header.Set("Authorization", "Bearer "+adminTok)
	reqInst.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(recInst, reqInst)
	if recInst.Code != http.StatusOK {
		t.Fatalf("remote install start failed: %d %s", recInst.Code, recInst.Body.String())
	}
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		st := app.themes.InstallStatus()
		if st.Status == "done" {
			break
		}
		if st.Status == "error" {
			t.Fatalf("remote install failed: %s", st.Message)
		}
		time.Sleep(20 * time.Millisecond)
	}
	if app.themes.InstallStatus().Status != "done" {
		t.Fatalf("remote install did not finish: %+v", app.themes.InstallStatus())
	}

	// 5. The mock catalog is a custom URL, so the install is unverified and trial/activate
	// require an explicit confirm flag. Missing confirm is rejected before any cookie is set.
	recNoConfirm := httptest.NewRecorder()
	reqNoConfirm := httptest.NewRequest(http.MethodPost, "/api/admin/themes/trial", strings.NewReader(`{"id":"official-react","version":"1.0.0"}`))
	reqNoConfirm.Header.Set("Authorization", "Bearer "+adminTok)
	reqNoConfirm.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(recNoConfirm, reqNoConfirm)
	if recNoConfirm.Code != http.StatusBadRequest || !strings.Contains(recNoConfirm.Body.String(), "confirm=true") {
		t.Fatalf("unverified trial without confirm: %d %s", recNoConfirm.Code, recNoConfirm.Body.String())
	}

	// Start admin browser trial for 1.0.0 -> Browser A sees React, Browser B sees builtin.
	recTrial := httptest.NewRecorder()
	reqTrial := httptest.NewRequest(http.MethodPost, "/api/admin/themes/trial", strings.NewReader(`{"id":"official-react","version":"1.0.0","confirm":true}`))
	reqTrial.Header.Set("Authorization", "Bearer "+adminTok)
	reqTrial.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(recTrial, reqTrial)
	if recTrial.Code != http.StatusOK {
		t.Fatalf("start trial failed: %d %s", recTrial.Code, recTrial.Body.String())
	}
	var trialCookie *http.Cookie
	for _, c := range recTrial.Result().Cookies() {
		if c.Name == themes.TrialCookieName {
			trialCookie = c
		}
	}
	if trialCookie == nil {
		t.Fatalf("missing trial cookie")
	}

	reqA := httptest.NewRequest(http.MethodGet, "/", nil)
	reqA.AddCookie(trialCookie)
	recA := httptest.NewRecorder()
	router.ServeHTTP(recA, reqA)
	if !strings.Contains(recA.Body.String(), "REACT_THEME_V1") || !strings.Contains(recA.Body.String(), `"trial":true`) {
		t.Fatalf("browser A expected trial React HTML, got %d %s", recA.Code, recA.Body.String())
	}

	recB := httptest.NewRecorder()
	router.ServeHTTP(recB, httptest.NewRequest(http.MethodGet, "/", nil))
	if strings.Contains(recB.Body.String(), "REACT_THEME_V1") {
		t.Fatalf("browser B must not see trial theme")
	}

	// 6. Activate 1.0.0 -> activate 1.0.1 -> deleting protected 1.0.0 (previous) returns 409.
	for _, ver := range []string{"1.0.0", "1.0.1"} {
		recAct := httptest.NewRecorder()
		reqAct := httptest.NewRequest(http.MethodPost, "/api/admin/themes/activate", strings.NewReader(`{"id":"official-react","version":"`+ver+`","confirm":true}`))
		reqAct.Header.Set("Authorization", "Bearer "+adminTok)
		reqAct.Header.Set("Content-Type", "application/json")
		router.ServeHTTP(recAct, reqAct)
		if recAct.Code != http.StatusOK {
			t.Fatalf("activate %s failed: %d %s", ver, recAct.Code, recAct.Body.String())
		}
	}
	recDel := httptest.NewRecorder()
	reqDel := httptest.NewRequest(http.MethodDelete, "/api/admin/themes/official-react/1.0.0", nil)
	reqDel.Header.Set("Authorization", "Bearer "+adminTok)
	router.ServeHTTP(recDel, reqDel)
	if recDel.Code != http.StatusConflict {
		t.Fatalf("expected 409 deleting protected previous theme, got %d", recDel.Code)
	}

	// 7. Independent Go-embedded recovery page renders without leaking installed theme IDs to unauthenticated visitors.
	recRecPage := httptest.NewRecorder()
	router.ServeHTTP(recRecPage, httptest.NewRequest(http.MethodGet, themes.RecoveryPath, nil))
	if recRecPage.Code != http.StatusOK || !strings.Contains(recRecPage.Body.String(), "/_qz/recovery/action") {
		t.Fatalf("recovery page unexpected: %d %s", recRecPage.Code, recRecPage.Body.String())
	}
	if strings.Contains(recRecPage.Body.String(), "official-react@1.0.1") || strings.Contains(recRecPage.Body.String(), "official-react@1.0.0") {
		t.Fatalf("recovery page must not leak installed theme versions to anonymous visitors")
	}

	// Verify QZ_WEB_DIR override status is surfaced to admins in GET /api/admin/themes.
	t.Setenv("QZ_WEB_DIR", "/tmp/override")
	recOverride := httptest.NewRecorder()
	reqOverride := httptest.NewRequest(http.MethodGet, "/api/admin/themes", nil)
	reqOverride.Header.Set("Authorization", "Bearer "+adminTok)
	router.ServeHTTP(recOverride, reqOverride)
	if recOverride.Code != http.StatusOK || !strings.Contains(recOverride.Body.String(), `"web_dir_override":true`) {
		t.Fatalf("expected web_dir_override:true, got %d %s", recOverride.Code, recOverride.Body.String())
	}
	t.Setenv("QZ_WEB_DIR", "")

	// Non-admin password rejected on recovery action.
	recRecBad := httptest.NewRecorder()
	reqRecBad := httptest.NewRequest(http.MethodPost, themes.RecoveryPath+"/action", jsonBody(t, map[string]string{
		"username": "bob",
		"password": userCred,
		"action":   "restore_builtin",
	}))
	reqRecBad.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(recRecBad, reqRecBad)
	if recRecBad.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for non-admin recovery, got %d", recRecBad.Code)
	}

	// Admin password restores built-in Vue cleanly.
	recRecOK := httptest.NewRecorder()
	reqRecOK := httptest.NewRequest(http.MethodPost, themes.RecoveryPath+"/action", jsonBody(t, map[string]string{
		"username": "admin",
		"password": adminCred,
		"action":   "restore_builtin",
	}))
	reqRecOK.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(recRecOK, reqRecOK)
	if recRecOK.Code != http.StatusOK || !themeState(t, app.themeState).Active.IsBuiltin() {
		t.Fatalf("recovery restore_builtin failed: %d %s", recRecOK.Code, recRecOK.Body.String())
	}
}

func TestActivateRejectsEmptyTarget(t *testing.T) {
	app, router, adminTok, _, _, _ := newThemeTestAPI(t)
	app.SetThemesDir(app.themes.Dir(), "https://127.0.0.1:1/catalog.json")
	zipBytes, _ := makeThemeZipBytes(t, "offline-theme", "1.0.0", "BODY")
	uploadThemeZip(t, router, adminTok, zipBytes, "offline.zip")
	activated := postTheme(t, router, adminTok, "/api/admin/themes/activate", `{"id":"offline-theme","version":"1.0.0","confirm":true}`)
	if activated.Code != http.StatusOK {
		t.Fatalf("activate: %d %s", activated.Code, activated.Body.String())
	}
	bad := postTheme(t, router, adminTok, "/api/admin/themes/activate", `{"builtin":false,"id":"","version":""}`)
	if bad.Code != http.StatusBadRequest {
		t.Fatalf("empty activate: %d %s", bad.Code, bad.Body.String())
	}
	if themeState(t, app.themeState).Active.ID != "offline-theme" {
		t.Fatalf("empty activate changed the site theme: %+v", themeState(t, app.themeState))
	}
	asBuiltin := postTheme(t, router, adminTok, "/api/admin/themes/activate", `{"builtin":false,"id":"builtin-vue","version":"1.0.0"}`)
	if asBuiltin.Code != http.StatusBadRequest {
		t.Fatalf("builtin id without builtin=true: %d %s", asBuiltin.Code, asBuiltin.Body.String())
	}
}

func TestThemeUploadTimeoutBudget(t *testing.T) {
	var uploadRemaining, defaultRemaining time.Duration
	h := requestTimeoutMiddleware(RequestTimeout, themeUploadTimeout)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		dl, ok := r.Context().Deadline()
		if !ok {
			t.Fatalf("expected context deadline for %s %s", r.Method, r.URL.Path)
		}
		rem := time.Until(dl)
		if r.URL.Path == "/api/admin/themes/upload" {
			uploadRemaining = rem
		} else {
			defaultRemaining = rem
		}
		w.WriteHeader(http.StatusOK)
	}))

	h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/api/admin/themes/upload", nil))
	h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/api/admin/themes", nil))

	if uploadRemaining <= RequestTimeout+30*time.Second {
		t.Fatalf("expected upload timeout > %v, got %v", RequestTimeout+30*time.Second, uploadRemaining)
	}
	if defaultRemaining > RequestTimeout+time.Second {
		t.Fatalf("expected default route timeout <= %v, got %v", RequestTimeout, defaultRemaining)
	}
}
