package themes

import (
	"archive/zip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type memSettings struct {
	data map[string]string
}

func (m *memSettings) GetSetting(k string) (string, error) { return m.data[k], nil }
func (m *memSettings) SetSetting(k, v string) error {
	if m.data == nil {
		m.data = map[string]string{}
	}
	m.data[k] = v
	return nil
}

func buildTestZIP(t *testing.T, files map[string]string, symlinks map[string]string) (string, string) {
	t.Helper()
	p := filepath.Join(t.TempDir(), "theme.zip")
	f, err := os.Create(p)
	if err != nil {
		t.Fatal(err)
	}
	zw := zip.NewWriter(f)
	for name, content := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	for name, target := range symlinks {
		hdr := &zip.FileHeader{Name: name, Method: zip.Deflate}
		hdr.SetMode(os.ModeSymlink | 0o777)
		w, err := zw.CreateHeader(hdr)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(target)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(raw)
	return p, hex.EncodeToString(sum[:])
}

func validManifestJSON(id, ver string, apiContract int) string {
	b, _ := json.Marshal(Manifest{
		ManifestVersion: 1,
		ID:              id,
		Name:            "Test Theme " + id,
		Version:         ver,
		Author:          "tester",
		APIContract:     apiContract,
		Entry:           "index.html",
		Pages:           []string{"public", "user", "admin"},
	})
	return string(b)
}

func TestInstallValidationAndSecurity(t *testing.T) {
	mgr := NewManager(t.TempDir(), "", nil)

	// 1. Valid ZIP install + idempotent reinstall + conflict rejection.
	zip1, sha1 := buildTestZIP(t, map[string]string{
		"theme.json":        validManifestJSON("official-react", "1.0.0", 1),
		"index.html":        `<!doctype html><html><head><title>React</title><script type="module" src="/assets/app-123.js"></script></head><body>ok</body></html>`,
		"assets/app-123.js": `console.log("react-1.0.0");`,
		"preview.webp":      "fake-webp",
	}, nil)

	it, err := mgr.InstallFromZIP(zip1, InstallOptions{ExpectedSHA256: sha1, Source: "catalog", Verified: true})
	if err != nil {
		t.Fatalf("install valid zip: %v", err)
	}
	if it.ID != "official-react" || it.Version != "1.0.0" || !it.Verified || it.PreviewURL != "/_qz/themes/official-react/1.0.0/preview.webp" {
		t.Fatalf("unexpected installed metadata: %+v", it)
	}

	// Idempotent reinstall with same digest succeeds.
	if _, err := mgr.InstallFromZIP(zip1, InstallOptions{ExpectedSHA256: sha1}); err != nil {
		t.Fatalf("idempotent reinstall should succeed: %v", err)
	}

	// Same ID + version with different bytes must be rejected.
	zipConflict, _ := buildTestZIP(t, map[string]string{
		"theme.json":        validManifestJSON("official-react", "1.0.0", 1),
		"index.html":        `<!doctype html><html><head></head><body>tampered</body></html>`,
		"assets/app-123.js": `console.log("changed");`,
	}, nil)
	if _, err := mgr.InstallFromZIP(zipConflict, InstallOptions{}); !errors.Is(err, ErrVersionConflict) {
		t.Fatalf("expected ErrVersionConflict, got %v", err)
	}

	// Checksum mismatch rejected before extraction.
	if _, err := mgr.InstallFromZIP(zip1, InstallOptions{ExpectedSHA256: strings.Repeat("0", 64)}); !errors.Is(err, ErrChecksumMismatch) {
		t.Fatalf("expected ErrChecksumMismatch, got %v", err)
	}

	// ZipSlip path traversal rejected.
	zipSlip, _ := buildTestZIP(t, map[string]string{
		"theme.json":  validManifestJSON("bad-slip", "1.0.0", 1),
		"index.html":  `<html></html>`,
		"../evil.txt": `pwned`,
	}, nil)
	if _, err := mgr.InstallFromZIP(zipSlip, InstallOptions{}); err == nil {
		t.Fatalf("expected ZipSlip error")
	}

	// Symlink entry rejected.
	zipSym, _ := buildTestZIP(t, map[string]string{
		"theme.json": validManifestJSON("bad-sym", "1.0.0", 1),
		"index.html": `<html></html>`,
	}, map[string]string{
		"assets/link.js": "/etc/passwd",
	})
	if _, err := mgr.InstallFromZIP(zipSym, InstallOptions{}); err == nil {
		t.Fatalf("expected symlink rejection")
	}

	// Incompatible apiContract rejected.
	zipAPI, _ := buildTestZIP(t, map[string]string{
		"theme.json": validManifestJSON("future-ui", "2.0.0", 99),
		"index.html": `<html></html>`,
	}, nil)
	if _, err := mgr.InstallFromZIP(zipAPI, InstallOptions{}); !errors.Is(err, ErrUnsupportedAPI) {
		t.Fatalf("expected ErrUnsupportedAPI, got %v", err)
	}
}

func TestConcurrentActivateAndDelete(t *testing.T) {
	mgr := NewManager(t.TempDir(), "", nil)
	state := NewStateStore(&memSettings{})
	ref := ThemeRef{ID: "example", Version: "1"}
	bundle, _ := buildTestZIP(t, map[string]string{
		"theme.json": validManifestJSON(ref.ID, ref.Version, 1),
		"index.html": "example",
	}, nil)
	if _, err := mgr.InstallFromZIP(bundle, InstallOptions{}); err != nil {
		t.Fatal(err)
	}
	start := make(chan struct{})
	activated, deleted := make(chan error, 1), make(chan error, 1)
	go func() {
		<-start
		_, err := state.Activate(ref, mgr)
		activated <- err
	}()
	go func() {
		<-start
		deleted <- state.Delete(mgr, ref.ID, ref.Version)
	}()
	close(start)
	actErr, delErr := <-activated, <-deleted
	_, diskErr := mgr.Get(ref.ID, ref.Version)
	loaded, loadErr := state.Load()
	if loadErr != nil {
		t.Fatalf("load state: %v", loadErr)
	}
	if actErr == nil {
		if !errors.Is(delErr, ErrThemeProtected) || diskErr != nil || !loaded.Active.Equal(ref) {
			t.Fatalf("activation won: delete=%v, disk=%v, state=%+v", delErr, diskErr, loaded)
		}
	} else if !errors.Is(actErr, ErrThemeNotFound) || delErr != nil || !errors.Is(diskErr, ErrThemeNotFound) || !loaded.Active.IsBuiltin() {
		t.Fatalf("deletion won: activate=%v, delete=%v, disk=%v, state=%+v", actErr, delErr, diskErr, loaded)
	}
}

func TestCatalogRequiresHTTPSAtEveryHop(t *testing.T) {
	if err := validateCatalogURL("http://github.com/catalog.json"); err == nil {
		t.Fatal("accepted a plaintext catalog URL")
	}
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" {
			http.Redirect(w, r, "/next", http.StatusFound)
			return
		}
		http.Redirect(w, r, "http://"+r.Host+"/catalog.json", http.StatusFound)
	}))
	defer srv.Close()
	mgr := NewManager(t.TempDir(), srv.URL, nil)
	if _, err := mgr.FetchCatalog(t.Context(), srv.Client()); err == nil || !strings.Contains(err.Error(), "仅支持 HTTPS") {
		t.Fatalf("expected HTTPS downgrade rejection, got %v", err)
	}
}

func TestCatalogMismatchPreservesInstallation(t *testing.T) {
	mgr := NewManager(t.TempDir(), "", nil)
	bundle, digest := buildTestZIP(t, map[string]string{
		"theme.json": validManifestJSON("installed", "1.0", 1),
		"index.html": "installed theme",
	}, nil)
	if _, err := mgr.InstallFromZIP(bundle, InstallOptions{}); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.ServeFile(w, r, bundle)
	}))
	defer srv.Close()
	for _, ref := range []ThemeRef{{ID: "other", Version: "1.0"}, {ID: "installed", Version: "2.0"}} {
		mgr.runRemoteInstall(ref.ID, ref.Version, CatalogRelease{DownloadURL: srv.URL, SHA256: digest}, srv.Client(), false)
		if job := mgr.InstallStatus(); job.Status != "error" || !strings.Contains(job.Message, "不一致") {
			t.Fatalf("expected identity mismatch for %+v, got %+v", ref, job)
		}
		it, err := mgr.Get("installed", "1.0")
		if err != nil || it.Verified || it.SHA256 != digest {
			t.Fatalf("catalog mismatch changed installed theme: %+v, %v", it, err)
		}
	}
}

func TestHandlerTrialIsolationVersionedAssetsAndFallback(t *testing.T) {
	t.Setenv("QZ_WEB_DIR", "")
	dir := t.TempDir()
	mgr := NewManager(dir, "", nil)
	stStore := NewStateStore(&memSettings{})
	secret := []byte("unit-test-secret-key-32-bytes-long")

	zipPath, _ := buildTestZIP(t, map[string]string{
		"theme.json":          validManifestJSON("official-react", "1.0.0", 1),
		"index.html":          `<!doctype html><html><head><title>React</title><script type="module" src="/assets/chunk-abc.js"></script></head><body>REACT_UI</body></html>`,
		"assets/chunk-abc.js": `window.LOADED_CHUNK=1;`,
	}, nil)
	if _, err := mgr.InstallFromZIP(zipPath, InstallOptions{}); err != nil {
		t.Fatal(err)
	}

	builtin := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("BUILTIN_VUE"))
	})
	h := NewHTTPHandler(builtin, mgr, stStore, secret, nil)

	// 1. Default site visitor receives built-in Vue.
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if rec.Body.String() != "BUILTIN_VUE" {
		t.Fatalf("expected BUILTIN_VUE, got %q", rec.Body.String())
	}

	// 2. Admin browser with signed trial cookie receives React HTML with <base> and Vary: Cookie.
	cookieRec := httptest.NewRecorder()
	if _, err := SetTrialCookie(cookieRec, secret, ThemeRef{ID: "official-react", Version: "1.0.0"}, 1, "sess-test", time.Hour, false); err != nil {
		t.Fatal(err)
	}
	trialCookie := cookieRec.Result().Cookies()[0]

	reqA := httptest.NewRequest(http.MethodGet, "/", nil)
	reqA.AddCookie(trialCookie)
	recA := httptest.NewRecorder()
	h.ServeHTTP(recA, reqA)
	bodyA := recA.Body.String()
	if !strings.Contains(bodyA, "REACT_UI") ||
		!strings.Contains(bodyA, `<base href="/_qz/themes/official-react/1.0.0/">`) ||
		!strings.Contains(bodyA, `src="assets/chunk-abc.js"`) ||
		!strings.Contains(bodyA, `"trial":true`) {
		t.Fatalf("unexpected trial HTML: %s", bodyA)
	}
	if !strings.Contains(recA.Header().Get("Vary"), "Cookie") {
		t.Fatalf("expected Vary: Cookie header")
	}

	// Tampered cookie falls back to built-in Vue.
	reqBad := httptest.NewRequest(http.MethodGet, "/", nil)
	reqBad.AddCookie(&http.Cookie{Name: TrialCookieName, Value: trialCookie.Value + "x"})
	recBad := httptest.NewRecorder()
	h.ServeHTTP(recBad, reqBad)
	if recBad.Body.String() != "BUILTIN_VUE" {
		t.Fatalf("tampered trial cookie must fall back to built-in Vue, got %q", recBad.Body.String())
	}

	// 3. Activate React site-wide, then rollback to Vue; old React lazy chunk still resolves 200!
	if _, err := stStore.Activate(ThemeRef{ID: "official-react", Version: "1.0.0"}, mgr); err != nil {
		t.Fatal(err)
	}
	recActive := httptest.NewRecorder()
	h.ServeHTTP(recActive, httptest.NewRequest(http.MethodGet, "/", nil))
	if !strings.Contains(recActive.Body.String(), "REACT_UI") || !strings.Contains(recActive.Body.String(), `"trial":false`) {
		t.Fatalf("expected active React HTML, got %s", recActive.Body.String())
	}

	// Already-open Vue tabs still get built-in lazy chunks, even on a name collision.
	for _, asset := range []string{"/assets/vue-view.js", "/assets/chunk-abc.js"} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, asset, nil))
		if rec.Code != http.StatusOK || rec.Body.String() != "BUILTIN_VUE" {
			t.Fatalf("expected built-in asset for %s, got %d %q", asset, rec.Code, rec.Body.String())
		}
	}

	// Protected delete refuses removing active theme.
	if err := stStore.Delete(mgr, "official-react", "1.0.0"); !errors.Is(err, ErrThemeProtected) {
		t.Fatalf("expected ErrThemeProtected for active theme, got %v", err)
	}

	if _, err := stStore.Rollback(mgr); err != nil {
		t.Fatal(err)
	}
	// New page hits built-in Vue...
	recAfterRollback := httptest.NewRecorder()
	h.ServeHTTP(recAfterRollback, httptest.NewRequest(http.MethodGet, "/", nil))
	if recAfterRollback.Body.String() != "BUILTIN_VUE" {
		t.Fatalf("expected BUILTIN_VUE after rollback, got %q", recAfterRollback.Body.String())
	}
	// ...while already-open React tab still loads versioned lazy chunk 200 with immutable cache!
	recChunk := httptest.NewRecorder()
	h.ServeHTTP(recChunk, httptest.NewRequest(http.MethodGet, "/_qz/themes/official-react/1.0.0/assets/chunk-abc.js", nil))
	if recChunk.Code != http.StatusOK || !strings.Contains(recChunk.Body.String(), "LOADED_CHUNK") {
		t.Fatalf("expected 200 for versioned chunk after rollback, got %d %q", recChunk.Code, recChunk.Body.String())
	}
	if !strings.Contains(recChunk.Header().Get("Cache-Control"), "immutable") {
		t.Fatalf("expected immutable Cache-Control on assets/")
	}

	// Missing versioned asset returns strict 404, never SPA fallback.
	rec404 := httptest.NewRecorder()
	h.ServeHTTP(rec404, httptest.NewRequest(http.MethodGet, "/_qz/themes/official-react/1.0.0/assets/missing.js", nil))
	if rec404.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for missing asset, got %d", rec404.Code)
	}

	// 4. Simulate DB restore onto clean disk (active theme missing on disk -> safe fallback to built-in Vue).
	if _, err := stStore.Activate(ThemeRef{ID: "official-react", Version: "1.0.0"}, mgr); err != nil {
		t.Fatal(err)
	}
	if err := os.RemoveAll(filepath.Join(dir, "official-react")); err != nil {
		t.Fatal(err)
	}
	recMissing := httptest.NewRecorder()
	h.ServeHTTP(recMissing, httptest.NewRequest(http.MethodGet, "/", nil))
	if recMissing.Body.String() != "BUILTIN_VUE" {
		t.Fatalf("missing theme files must fall back to built-in Vue, got %q", recMissing.Body.String())
	}
}

func TestMarkVerifiedAndCatalogCache(t *testing.T) {
	hits := 0
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		_, _ = w.Write([]byte(`{"catalogVersion":1,"themes":[{"id":"cached-theme","name":"Cached","author":"qz","pages":["public","user","admin"],"releases":[]}]}`))
	}))
	defer srv.Close()

	dir := t.TempDir()
	mgr := NewManager(dir, srv.URL, nil)
	bundle, digest := buildTestZIP(t, map[string]string{
		"theme.json": validManifestJSON("cached-theme", "1.0.0", 1),
		"index.html": "<html>ok</html>",
	}, nil)
	it, err := mgr.InstallFromZIP(bundle, InstallOptions{Source: "upload", Verified: false})
	if err != nil || it.Verified {
		t.Fatalf("expected unverified install, got %+v %v", it, err)
	}
	if _, err := mgr.MarkVerified("cached-theme", "1.0.0", "deadbeef"); !errors.Is(err, ErrChecksumMismatch) {
		t.Fatalf("expected ErrChecksumMismatch, got %v", err)
	}
	updated, err := mgr.MarkVerified("cached-theme", "1.0.0", digest)
	if err != nil || !updated.Verified {
		t.Fatalf("expected verified after MarkVerified, got %+v %v", updated, err)
	}

	cat1, err := mgr.GetCatalog(t.Context(), srv.Client(), false)
	if err != nil || len(cat1.Themes) != 1 || cat1.Themes[0].ID != "cached-theme" {
		t.Fatalf("initial GetCatalog failed: %+v %v", cat1, err)
	}
	cat2, err := mgr.GetCatalog(t.Context(), srv.Client(), false)
	// The compiled catalog key also fetches the detached signature on the first
	// request. That pair is cached, so the second GetCatalog must not add a hit.
	if err != nil || len(cat2.Themes) != 1 || hits != 2 {
		t.Fatalf("expected cached catalog hit (hits=%d), got %+v %v", hits, cat2, err)
	}
	if cached := mgr.CachedCatalog(); len(cached.Themes) != 1 || cached.Themes[0].ID != "cached-theme" {
		t.Fatalf("CachedCatalog did not return cached remote catalog: %+v", cached)
	}
}

func TestAtomicMetaUpdateNoReadFallback(t *testing.T) {
	dir := t.TempDir()
	mgr := NewManager(dir, "", nil)
	bundle, digest := buildTestZIP(t, map[string]string{
		"theme.json": validManifestJSON("atomic-theme", "1.0.0", 1),
		"index.html": "<html>atomic</html>",
	}, nil)
	if _, err := mgr.InstallFromZIP(bundle, InstallOptions{Source: "upload", Verified: false}); err != nil {
		t.Fatal(err)
	}
	themeDir, err := mgr.ThemeDir("atomic-theme", "1.0.0")
	if err != nil {
		t.Fatal(err)
	}
	meta, err := mgr.loadMetaLocked(themeDir)
	if err != nil {
		t.Fatal(err)
	}

	stop := make(chan struct{})
	readErrCh := make(chan error, 1)
	go func() {
		for {
			select {
			case <-stop:
				readErrCh <- nil
				return
			default:
				if _, err := mgr.Get("atomic-theme", "1.0.0"); err != nil {
					readErrCh <- err
					return
				}
			}
		}
	}()

	for i := 0; i < 30; i++ {
		if i%2 == 0 {
			if _, err := mgr.MarkVerified("atomic-theme", "1.0.0", digest); err != nil {
				close(stop)
				t.Fatalf("MarkVerified failed at iter %d: %v", i, err)
			}
		} else {
			meta.Verified = false
			meta.SHA256 = digest
			mgr.mu.Lock()
			err := writeMetaFile(themeDir, meta)
			mgr.mu.Unlock()
			if err != nil {
				close(stop)
				t.Fatalf("writeMetaFile failed at iter %d: %v", i, err)
			}
		}
	}
	close(stop)
	if err := <-readErrCh; err != nil {
		t.Fatalf("concurrent Manager.Get saw torn metadata: %v", err)
	}
}

func TestPrepareEntryHTMLReplacesExistingBaseTag(t *testing.T) {
	raw := []byte(`<!doctype html><html><head><base href="./"><script type="module" src="./assets/main.js"></script></head><body>ok</body></html>`)
	got := string(PrepareEntryHTML(raw, RuntimeThemeInfo{
		ID:          "demo",
		Version:     "1.2.3",
		Name:        "Demo",
		AssetBase:   "/_qz/themes/demo/1.2.3/",
		RecoveryURL: RecoveryPath,
	}))
	if strings.Contains(got, `<base href="./">`) {
		t.Fatalf("expected original relative <base> tag to be removed, got %s", got)
	}
	if strings.Count(got, "<base ") != 1 || !strings.Contains(got, `<base href="/_qz/themes/demo/1.2.3/">`) {
		t.Fatalf("expected single versioned <base> tag, got %s", got)
	}
}

func TestIdempotentReinstallRepairsBrokenEntry(t *testing.T) {
	dir := t.TempDir()
	mgr := NewManager(dir, "", nil)
	bundle, _ := buildTestZIP(t, map[string]string{
		"theme.json": validManifestJSON("repairable", "1.0.0", 1),
		"index.html": "<html>healthy</html>",
	}, nil)
	if _, err := mgr.InstallFromZIP(bundle, InstallOptions{Source: "catalog", Verified: true}); err != nil {
		t.Fatal(err)
	}

	themeDir, err := mgr.ThemeDir("repairable", "1.0.0")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(themeDir, "index.html")); err != nil {
		t.Fatal(err)
	}
	if _, err := mgr.Get("repairable", "1.0.0"); !errors.Is(err, ErrThemeNotFound) {
		t.Fatalf("expected ErrThemeNotFound with missing entry, got %v", err)
	}

	repaired, err := mgr.InstallFromZIP(bundle, InstallOptions{Source: "upload", Verified: false})
	if err != nil {
		t.Fatalf("reinstall repair failed: %v", err)
	}
	if !repaired.Verified {
		t.Fatalf("expected repair of verified identical digest to preserve Verified=true")
	}
	if _, err := mgr.Get("repairable", "1.0.0"); err != nil {
		t.Fatalf("expected repaired installation to be readable via Manager.Get, got %v", err)
	}
}
