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
