package themes

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func testCatalogBody(downloadURL, sha string) string {
	if downloadURL == "" {
		downloadURL = "https://example.com/theme.zip"
	}
	return `{"catalogVersion":1,"trust":"signed","themes":[{"id":"signed-theme","name":"Signed","author":"qz","pages":["public","user","admin"],"releases":[{"version":"1.0.0","apiContract":1,"manifestVersion":1,"downloadUrl":"` + downloadURL + `","sha256":"` + sha + `"}]}]}`
}

func generateCatalogKey(t *testing.T) (pubB64 string, priv ed25519.PrivateKey) {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return base64.StdEncoding.EncodeToString(pub), priv
}

func TestCatalogSignatureTrust(t *testing.T) {
	body := testCatalogBody("", "abc")
	pub, priv := generateCatalogKey(t)
	goodSig := base64.StdEncoding.EncodeToString(ed25519.Sign(priv, []byte(body))) + "\n"
	badSig := base64.StdEncoding.EncodeToString(ed25519.Sign(priv, []byte(body+" "))) + "\n"

	var serveSig string
	var sigHits int
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/catalog.json":
			_, _ = io.WriteString(w, body)
		case "/catalog.json.sig":
			sigHits++
			if serveSig == "" {
				http.NotFound(w, r)
				return
			}
			_, _ = io.WriteString(w, serveSig)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	official := srv.URL + "/catalog.json"
	t.Cleanup(OverrideCatalogPublicKey(pub))
	t.Cleanup(OverrideOfficialCatalogURL(official))

	t.Run("valid official signature is verified", func(t *testing.T) {
		serveSig = goodSig
		mgr := NewManager(t.TempDir(), official, nil)
		cat, err := mgr.FetchCatalog(context.Background(), srv.Client())
		if err != nil {
			t.Fatal(err)
		}
		if cat.Trust != TrustSigned || cat.Signature != "valid" || !cat.AllowsVerifiedInstall() {
			t.Fatalf("trust=%s sig=%s verified=%v", cat.Trust, cat.Signature, cat.AllowsVerifiedInstall())
		}
		if cat.Themes[0].ID != "signed-theme" {
			t.Fatalf("catalog body not used: %+v", cat.Themes)
		}
	})

	t.Run("invalid official signature is rejected", func(t *testing.T) {
		serveSig = badSig
		mgr := NewManager(t.TempDir(), official, nil)
		cat, err := mgr.FetchCatalog(context.Background(), srv.Client())
		if err == nil || !strings.Contains(err.Error(), "签名无效") {
			t.Fatalf("expected signature rejection, got %v %+v", err, cat.Trust)
		}
		if cat.AllowsVerifiedInstall() || cat.Trust != TrustBuiltin {
			t.Fatalf("rejected catalog must fall back to builtin, got trust=%s", cat.Trust)
		}
	})

	t.Run("missing signature is unsigned", func(t *testing.T) {
		serveSig = ""
		mgr := NewManager(t.TempDir(), official, nil)
		cat, err := mgr.FetchCatalog(context.Background(), srv.Client())
		if err != nil {
			t.Fatal(err)
		}
		if cat.Trust != TrustUnsigned || cat.AllowsVerifiedInstall() {
			t.Fatalf("missing sig trust=%s allows=%v", cat.Trust, cat.AllowsVerifiedInstall())
		}
	})

	t.Run("json cannot self-declare signed", func(t *testing.T) {
		restore := OverrideCatalogPublicKey("")
		defer restore()
		serveSig = goodSig
		mgr := NewManager(t.TempDir(), official, nil)
		cat, err := mgr.FetchCatalog(context.Background(), srv.Client())
		if err != nil {
			t.Fatal(err)
		}
		if cat.Trust != TrustUnsigned || cat.Signature != "no-key" || cat.AllowsVerifiedInstall() {
			t.Fatalf("no key must stay unsigned even if JSON says signed: trust=%s sig=%s", cat.Trust, cat.Signature)
		}
	})

	t.Run("custom url stays unverified even with a valid signature", func(t *testing.T) {
		restore := OverrideOfficialCatalogURL(DefaultCatalogURL)
		defer restore()
		serveSig = goodSig
		mgr := NewManager(t.TempDir(), official, nil)
		cat, err := mgr.FetchCatalog(context.Background(), srv.Client())
		if err != nil {
			t.Fatal(err)
		}
		if cat.Trust != TrustCustom || cat.Signature != "valid" || cat.AllowsVerifiedInstall() {
			t.Fatalf("custom catalog trust=%s sig=%s allows=%v", cat.Trust, cat.Signature, cat.AllowsVerifiedInstall())
		}
	})

	if sigHits == 0 {
		t.Fatal("expected at least one signature fetch")
	}
}

func TestCatalogTokenOnlyOnGitHubAPI(t *testing.T) {
	mgr := NewManager(t.TempDir(), "", func() string { return "super-secret-token" })
	var seen []string
	client := &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		seen = append(seen, r.URL.Host+" auth="+r.Header.Get("Authorization"))
		if strings.Contains(r.URL.Host, "githubusercontent.com") && r.Header.Get("Authorization") != "" {
			t.Errorf("update token sent to %s", r.URL.Host)
		}
		if r.URL.Host == "api.github.com" {
			resp := &http.Response{
				StatusCode: http.StatusFound,
				Header:     make(http.Header),
				Body:       io.NopCloser(strings.NewReader("")),
				Request:    r,
			}
			resp.Header.Set("Location", "https://raw.githubusercontent.com/mllt992/qing-zhou/main/themes/catalog.json")
			return resp, nil
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     make(http.Header),
			Body:       io.NopCloser(strings.NewReader(testCatalogBody("", ""))),
			Request:    r,
		}, nil
	})}

	req, err := http.NewRequest(http.MethodGet, "https://api.github.com/repos/mllt992/qing-zhou/contents/themes/catalog.json", nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := mgr.doCatalogRequest(client, req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if len(seen) < 2 {
		t.Fatalf("expected redirect to be followed, seen %v", seen)
	}
	if !strings.Contains(seen[0], "api.github.com auth=Bearer super-secret-token") {
		t.Fatalf("api host missing token: %v", seen)
	}
	if !strings.Contains(seen[1], "raw.githubusercontent.com auth=") || strings.Contains(seen[1], "Bearer") {
		t.Fatalf("content host received token: %v", seen)
	}

	rawReq, err := http.NewRequest(http.MethodGet, "https://objects.githubusercontent.com/theme.zip", nil)
	if err != nil {
		t.Fatal(err)
	}
	rawResp, err := mgr.doCatalogRequest(client, rawReq)
	if err != nil {
		t.Fatal(err)
	}
	rawResp.Body.Close()
}

func TestOfficialCatalogURLNormalization(t *testing.T) {
	base := DefaultCatalogURL
	upperHost := "HTTPS://RAW.GITHUBUSERCONTENT.COM/mllt992/qing-zhou/main/themes/catalog.json"
	withPort := "https://raw.githubusercontent.com:443/mllt992/qing-zhou/main/themes/catalog.json"
	withSlash := base + "/"
	withQuery := base + "?cache=1#frag"

	mgr := NewManager(t.TempDir(), "", nil)
	for _, raw := range []string{base, upperHost, withPort, withSlash, withQuery} {
		if !mgr.isOfficialCatalog(raw) {
			t.Fatalf("default catalog %q should be official (normalized %q)", raw, normalizeCatalogURL(raw))
		}
	}
	if mgr.isOfficialCatalog("https://raw.githubusercontent.com/mllt992/qing-zhou/main/themes/Catalog.json") {
		t.Fatal("path case is significant and must not match the official catalog")
	}
	if mgr.isOfficialCatalog("https://example.com/themes/catalog.json") {
		t.Fatal("other host must not be official")
	}

	variant := upperHost + "/?x=1"
	configured := NewManager(t.TempDir(), variant, nil)
	if !configured.isOfficialCatalog(base) {
		t.Fatalf("configured %q should still be the official catalog", variant)
	}
	custom := NewManager(t.TempDir(), "https://example.com/themes/catalog.json?x=1", nil)
	if custom.isOfficialCatalog("https://example.com/themes/catalog.json") {
		t.Fatal("custom host stays unverified after query and case normalization")
	}
	if normalizeCatalogURL(withQuery) != normalizeCatalogURL(base) {
		t.Fatalf("query string changed identity: %s vs %s", normalizeCatalogURL(withQuery), normalizeCatalogURL(base))
	}
}

func TestCatalogFetchBlocksPrivateAddress(t *testing.T) {
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("catalog fetch reached %s", r.Host)
	}))
	defer srv.Close()
	mgr := NewManager(t.TempDir(), srv.URL+"/catalog.json", nil)
	cat, err := mgr.FetchCatalog(context.Background(), nil)
	if err == nil || !strings.Contains(err.Error(), "拒绝连接到内网地址") {
		t.Fatalf("expected private-address refusal, got %v trust=%s", err, cat.Trust)
	}
	if cat.Trust != TrustBuiltin {
		t.Fatalf("blocked fetch must fall back to builtin, got %s", cat.Trust)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestThemeIsolationHeadersAndBuiltinTrialNotice(t *testing.T) {
	dir := t.TempDir()
	mgr := NewManager(dir, "", nil)
	zipPath, _ := buildTestZIP(t, map[string]string{
		"theme.json":    validManifestJSON("official-react", "1.0.0", 1),
		"index.html":    `<!doctype html><html><head><title>React</title></head><body>REACT_UI</body></html>`,
		"assets/app.js": `console.log(1)`,
	}, nil)
	if _, err := mgr.InstallFromZIP(zipPath, InstallOptions{Source: "upload", Verified: false}); err != nil {
		t.Fatal(err)
	}
	st := NewStateStore(&memSettings{})
	secret := []byte("trial-secret")
	builtinHTML := `<!doctype html><html><head><title>vue</title></head><body>BUILTIN_VUE</body></html>`
	builtin := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = io.WriteString(w, builtinHTML)
	})
	h := NewHTTPHandler(builtin, mgr, st, secret, func(sel *TrialSelection) bool {
		return sel != nil && sel.UserID == 7 && sel.SessionID == "live-session"
	})

	if _, err := st.Activate(ThemeRef{ID: "official-react", Version: "1.0.0"}, mgr); err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if !strings.Contains(rec.Body.String(), "REACT_UI") {
		t.Fatalf("expected theme html, got %s", rec.Body.String())
	}
	csp := rec.Header().Get("Content-Security-Policy")
	if !strings.Contains(csp, "connect-src 'self'") || !strings.Contains(csp, "frame-ancestors 'none'") || !strings.Contains(csp, "default-src 'self'") {
		t.Fatalf("csp = %s", csp)
	}
	if rec.Header().Get("X-Content-Type-Options") != "nosniff" || rec.Header().Get("X-Frame-Options") != "DENY" {
		t.Fatalf("missing isolation headers: %#v", rec.Header())
	}

	asset := httptest.NewRecorder()
	h.ServeHTTP(asset, httptest.NewRequest(http.MethodGet, "/_qz/themes/official-react/1.0.0/assets/app.js", nil))
	if asset.Code != http.StatusOK || asset.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("asset isolation: %d %s", asset.Code, asset.Header().Get("X-Content-Type-Options"))
	}

	// A cookie whose session the gate rejects must not select the trial theme.
	rejected := httptest.NewRecorder()
	if _, err := SetTrialCookie(rejected, secret, ThemeRef{ID: "official-react", Version: "1.0.0"}, 7, "revoked", time.Hour, false); err != nil {
		t.Fatal(err)
	}
	// Site default is still the theme, so the page is the theme but not a trial.
	reqRejected := httptest.NewRequest(http.MethodGet, "/", nil)
	reqRejected.AddCookie(rejected.Result().Cookies()[0])
	gotRejected := httptest.NewRecorder()
	h.ServeHTTP(gotRejected, reqRejected)
	if strings.Contains(gotRejected.Body.String(), `"trial":true`) {
		t.Fatalf("revoked session must not enter trial: %s", gotRejected.Body.String())
	}

	t.Setenv("QZ_THEME", "builtin")
	forced := httptest.NewRecorder()
	h.ServeHTTP(forced, httptest.NewRequest(http.MethodGet, "/", nil))
	if strings.Contains(forced.Body.String(), "REACT_UI") || !strings.Contains(forced.Body.String(), "BUILTIN_VUE") {
		t.Fatalf("QZ_THEME=builtin must serve built-in html, got %s", forced.Body.String())
	}

	// Broken trial (files missing) still injects the banner contract into Vue HTML.
	if _, err := st.RestoreBuiltin(); err != nil {
		t.Fatal(err)
	}
	noticeCookie := httptest.NewRecorder()
	if _, err := SetTrialCookie(noticeCookie, secret, ThemeRef{ID: "official-react", Version: "9.9.9"}, 7, "live-session", time.Hour, false); err != nil {
		t.Fatal(err)
	}
	reqNotice := httptest.NewRequest(http.MethodGet, "/", nil)
	reqNotice.AddCookie(noticeCookie.Result().Cookies()[0])
	gotNotice := httptest.NewRecorder()
	t.Setenv("QZ_THEME", "")
	h.ServeHTTP(gotNotice, reqNotice)
	body := gotNotice.Body.String()
	if !strings.Contains(body, "BUILTIN_VUE") || !strings.Contains(body, "window.__QZ_THEME__") || !strings.Contains(body, `"trial":true`) {
		t.Fatalf("broken trial should inject notice into builtin html: %s", body)
	}
	if strings.Contains(body, `<base href=`) {
		t.Fatalf("builtin injection must not add a base tag: %s", body)
	}
}
