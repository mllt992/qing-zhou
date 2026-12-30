package frontend

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBuiltinThemeIgnoresWebDir(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("DISK_THEME_MARKER"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("QZ_WEB_DIR", dir)
	t.Setenv("QZ_THEME", "")
	plain := httptest.NewRecorder()
	Handler().ServeHTTP(plain, httptest.NewRequest(http.MethodGet, "/", nil))
	if !strings.Contains(plain.Body.String(), "DISK_THEME_MARKER") {
		t.Fatalf("QZ_WEB_DIR should be served when QZ_THEME is unset, got %s", plain.Body.String())
	}

	t.Setenv("QZ_THEME", "builtin")
	forced := httptest.NewRecorder()
	Handler().ServeHTTP(forced, httptest.NewRequest(http.MethodGet, "/", nil))
	if strings.Contains(forced.Body.String(), "DISK_THEME_MARKER") {
		t.Fatal("QZ_THEME=builtin must ignore QZ_WEB_DIR")
	}
}

func TestUnknownAPIPathsAnswer404NotTheSPA(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("<html>SPA</html>"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("QZ_WEB_DIR", dir)
	t.Setenv("QZ_THEME", "")
	for _, path := range []string{"/api/user/plans/1/bandwidth", "/api/does-not-exist", "/api", "/sub/NOPE"} {
		w := httptest.NewRecorder()
		Handler().ServeHTTP(w, httptest.NewRequest(http.MethodPut, path, nil))
		if w.Code != http.StatusNotFound {
			t.Errorf("%s status = %d, want 404", path, w.Code)
		}
		if ct := w.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
			t.Errorf("%s content-type = %q, want JSON", path, ct)
		}
		if strings.Contains(w.Body.String(), "SPA") {
			t.Errorf("%s served the SPA fallback", path)
		}
	}
	// Real SPA routes still fall back to index.html.
	w := httptest.NewRecorder()
	Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/portal-8f3a", nil))
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), "SPA") {
		t.Fatalf("SPA fallback broken: %d %s", w.Code, w.Body.String())
	}
}
