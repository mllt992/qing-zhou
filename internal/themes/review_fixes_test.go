package themes

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestRemoteInstallPanicMarksJobFailed(t *testing.T) {
	mgr := NewManager(t.TempDir(), "", nil)
	client := &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		panic("boom")
	})}
	err := mgr.StartRemoteInstall("official-react", "1.0.0", CatalogRelease{
		Version:     "1.0.0",
		APIContract: SupportedAPIContract,
		DownloadURL: "https://example.com/theme.zip",
		SHA256:      strings.Repeat("ab", 32),
	}, client, false)
	if err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		st := mgr.InstallStatus()
		if st.Status == "error" {
			if !strings.Contains(st.Message, "安装异常") {
				t.Fatalf("message %q", st.Message)
			}
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("job stuck: %+v", mgr.InstallStatus())
}

func TestRemoteInstallRejectsOversizedCatalogEntry(t *testing.T) {
	mgr := NewManager(t.TempDir(), "", nil)
	err := mgr.StartRemoteInstall("official-react", "1.0.0", CatalogRelease{
		Version:     "1.0.0",
		APIContract: SupportedAPIContract,
		DownloadURL: "https://example.com/theme.zip",
		SHA256:      strings.Repeat("ab", 32),
		SizeBytes:   MaxZIPBytes + 1,
	}, nil, false)
	if err == nil || !strings.Contains(err.Error(), "超过上限") {
		t.Fatalf("got %v", err)
	}
	if mgr.InstallStatus().Status == "running" {
		t.Fatal("oversized catalog entry started a job")
	}
}

func TestDeletedVersionRejectsDifferentBytes(t *testing.T) {
	mgr := NewManager(t.TempDir(), "", nil)
	state := NewStateStore(&memSettings{})
	original, _ := buildTestZIP(t, map[string]string{
		"theme.json": validManifestJSON("reinstall-me", "1.0.0", 1),
		"index.html": "original",
	}, nil)
	if _, err := mgr.InstallFromZIP(original, InstallOptions{Source: "upload"}); err != nil {
		t.Fatal(err)
	}
	if err := state.Delete(mgr, "reinstall-me", "1.0.0"); err != nil {
		t.Fatal(err)
	}
	changed, _ := buildTestZIP(t, map[string]string{
		"theme.json": validManifestJSON("reinstall-me", "1.0.0", 1),
		"index.html": "changed",
	}, nil)
	if _, err := mgr.InstallFromZIP(changed, InstallOptions{}); !errors.Is(err, ErrVersionConflict) {
		t.Fatalf("different bytes after delete: %v", err)
	}
	if _, err := mgr.InstallFromZIP(original, InstallOptions{Source: "upload"}); err != nil {
		t.Fatalf("same bytes after delete should reinstall: %v", err)
	}
}

func TestReinstallRepairsMissingAsset(t *testing.T) {
	mgr := NewManager(t.TempDir(), "", nil)
	bundle, _ := buildTestZIP(t, map[string]string{
		"theme.json":    validManifestJSON("repair-asset", "1.0.0", 1),
		"index.html":    "entry",
		"assets/app.js": "console.log(1)",
	}, nil)
	if _, err := mgr.InstallFromZIP(bundle, InstallOptions{Source: "upload", Verified: true}); err != nil {
		t.Fatal(err)
	}
	themeDir, err := mgr.ThemeDir("repair-asset", "1.0.0")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(themeDir, "assets", "app.js")); err != nil {
		t.Fatal(err)
	}
	repaired, err := mgr.InstallFromZIP(bundle, InstallOptions{Source: "upload", Verified: false})
	if err != nil {
		t.Fatalf("repair: %v", err)
	}
	if !repaired.Verified {
		t.Fatal("repair should keep the verified bit")
	}
	if _, err := os.Stat(filepath.Join(themeDir, "assets", "app.js")); err != nil {
		t.Fatalf("asset not restored: %v", err)
	}
	matches, err := filepath.Glob(filepath.Join(filepath.Dir(themeDir), ".old-*"))
	if err != nil {
		t.Fatal(err)
	}
	if len(matches) != 0 {
		t.Fatalf("backup directory left behind: %v", matches)
	}
}

func TestMetaIdentityMustMatchDirectory(t *testing.T) {
	mgr := NewManager(t.TempDir(), "", nil)
	bundle, _ := buildTestZIP(t, map[string]string{
		"theme.json": validManifestJSON("identity-ok", "1.0.0", 1),
		"index.html": "ok",
	}, nil)
	if _, err := mgr.InstallFromZIP(bundle, InstallOptions{}); err != nil {
		t.Fatal(err)
	}
	themeDir, err := mgr.ThemeDir("identity-ok", "1.0.0")
	if err != nil {
		t.Fatal(err)
	}
	metaPath := filepath.Join(themeDir, metaFileName)
	raw, err := os.ReadFile(metaPath)
	if err != nil {
		t.Fatal(err)
	}
	raw = []byte(strings.Replace(string(raw), `"id": "identity-ok"`, `"id": "other-id"`, 1))
	if err := os.WriteFile(metaPath, raw, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := mgr.Get("identity-ok", "1.0.0"); !errors.Is(err, ErrThemeNotFound) {
		t.Fatalf("mismatched meta: %v", err)
	}
	listed, err := mgr.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(listed) != 0 {
		t.Fatalf("corrupt identity still listed: %+v", listed)
	}
}

func TestRestoreBuiltinClearsPrevious(t *testing.T) {
	mgr := NewManager(t.TempDir(), "", nil)
	state := NewStateStore(&memSettings{})
	ref := ThemeRef{ID: "rollback-me", Version: "1.0.0"}
	bundle, _ := buildTestZIP(t, map[string]string{
		"theme.json": validManifestJSON(ref.ID, ref.Version, 1),
		"index.html": "theme",
	}, nil)
	if _, err := mgr.InstallFromZIP(bundle, InstallOptions{}); err != nil {
		t.Fatal(err)
	}
	if _, err := state.Activate(ref, mgr); err != nil {
		t.Fatal(err)
	}
	switched, err := state.Activate(ThemeRef{}, mgr)
	if err != nil {
		t.Fatal(err)
	}
	if !switched.Active.IsBuiltin() || !switched.Previous.Equal(ref) {
		t.Fatalf("deliberate switch should keep previous, got %+v", switched)
	}
	if err := state.Delete(mgr, ref.ID, ref.Version); !errors.Is(err, ErrThemeProtected) {
		t.Fatalf("previous should stay protected, got %v", err)
	}
	if _, err := state.Activate(ref, mgr); err != nil {
		t.Fatal(err)
	}
	reset, err := state.RestoreBuiltin()
	if err != nil {
		t.Fatal(err)
	}
	if !reset.Active.IsBuiltin() || !reset.Previous.IsBuiltin() {
		t.Fatalf("emergency reset should clear previous, got %+v", reset)
	}
	if err := state.Delete(mgr, ref.ID, ref.Version); err != nil {
		t.Fatalf("delete after reset: %v", err)
	}
}

type errSettings struct {
	err  error
	data map[string]string
}

func (e *errSettings) GetSetting(k string) (string, error) {
	if e.err != nil && k == StateSettingKey {
		return "", e.err
	}
	if e.data == nil {
		return "", nil
	}
	return e.data[k], nil
}

func (e *errSettings) SetSetting(k, v string) error {
	if e.data == nil {
		e.data = map[string]string{}
	}
	e.data[k] = v
	return nil
}

func TestDeleteAbortsWhenStateUnreadable(t *testing.T) {
	mgr := NewManager(t.TempDir(), "", nil)
	ref := ThemeRef{ID: "keep-me", Version: "1.0.0"}
	bundle, _ := buildTestZIP(t, map[string]string{
		"theme.json": validManifestJSON(ref.ID, ref.Version, 1),
		"index.html": "keep",
	}, nil)
	if _, err := mgr.InstallFromZIP(bundle, InstallOptions{}); err != nil {
		t.Fatal(err)
	}
	broken := NewStateStore(&errSettings{err: errors.New("db down")})
	if err := broken.Delete(mgr, ref.ID, ref.Version); !errors.Is(err, ErrStateUnavailable) {
		t.Fatalf("delete on db error: %v", err)
	}
	if _, err := mgr.Get(ref.ID, ref.Version); err != nil {
		t.Fatalf("theme removed despite unreadable state: %v", err)
	}

	corrupt := NewStateStore(&memSettings{data: map[string]string{StateSettingKey: "{"}})
	if err := corrupt.Delete(mgr, ref.ID, ref.Version); !errors.Is(err, ErrCorruptState) {
		t.Fatalf("delete on corrupt state: %v", err)
	}
	if _, err := mgr.Get(ref.ID, ref.Version); err != nil {
		t.Fatalf("theme removed despite corrupt state: %v", err)
	}
}

func TestHeadInjectionIgnoresHeaderAndScriptText(t *testing.T) {
	headerOnly := []byte(`<!doctype html><html><header class="x">Hi</header><body>ok</body></html>`)
	if InjectTrialNotice(headerOnly, RuntimeThemeInfo{ID: "demo", Version: "1.0.0", Trial: true}) != nil {
		t.Fatal("a header tag must not count as head")
	}
	info := RuntimeThemeInfo{ID: "demo", Version: "1.0.0", AssetBase: "/_qz/themes/demo/1.0.0/", Trial: true, TrialExp: 1_700_000_000}
	got := string(PrepareEntryHTML(headerOnly, info))
	if strings.Contains(got, `<header class="x"><base`) || strings.Contains(got, `<header class="x"><script`) {
		t.Fatalf("injected into header: %s", got)
	}
	if !strings.Contains(got, `<base href="/_qz/themes/demo/1.0.0/">`) {
		t.Fatalf("missing injected base: %s", got)
	}

	withScript := []byte(`<!doctype html><html><head><script>var s="<base href=\"/kept\">";</script></head><body>ok</body></html>`)
	got = string(PrepareEntryHTML(withScript, info))
	if !strings.Contains(got, `<base href=\"/kept\">`) {
		t.Fatalf("script text was rewritten: %s", got)
	}
	if !strings.Contains(got, `"trialExp":1700000000`) {
		t.Fatalf("trialExp missing: %s", got)
	}
	if strings.Count(got, "<base ") != 2 {
		t.Fatalf("base tags = %d\n%s", strings.Count(got, "<base "), got)
	}
}

func TestVersionedIndexHTMLIsServed(t *testing.T) {
	mgr := NewManager(t.TempDir(), "", nil)
	bundle, _ := buildTestZIP(t, map[string]string{
		"theme.json": validManifestJSON("served-index", "1.0.0", 1),
		"index.html": "INDEX_BODY",
	}, nil)
	if _, err := mgr.InstallFromZIP(bundle, InstallOptions{}); err != nil {
		t.Fatal(err)
	}
	h := NewHTTPHandler(http.NotFoundHandler(), mgr, NewStateStore(&memSettings{}), []byte("secret"), nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/_qz/themes/served-index/1.0.0/index.html", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "INDEX_BODY") {
		t.Fatalf("index.html: %d location=%q body=%s", rec.Code, rec.Header().Get("Location"), rec.Body.String())
	}
	if loc := rec.Header().Get("Location"); loc != "" {
		t.Fatalf("unexpected redirect to %s", loc)
	}
}
