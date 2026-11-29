package cli

import (
	"os"
	"path/filepath"
	"testing"

	"qingzhou/internal/config"
)

func TestTokenCLIUsesGeneratedSecretKey(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "qingzhou.db")
	t.Setenv("QZ_DB", dbPath)
	t.Setenv("QZ_SECRET_KEY", "")
	t.Setenv("QZ_ADMIN_PASS", "cli-test-pass")
	st, _, err := openLocalStore("")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	info, err := os.Stat(filepath.Join(dir, config.SecretKeyFileName))
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %o", info.Mode().Perm())
	}
	st.Close()
	st2, _, err := openLocalStore("")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st2.Close() })
}
