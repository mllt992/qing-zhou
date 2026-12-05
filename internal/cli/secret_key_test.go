package cli

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"qingzhou/internal/config"
	"qingzhou/internal/store"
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

func TestTokenCLIAdoptsJWTSecret(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "qingzhou.db")
	st, err := store.Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	const jwt = "fixture-jwt-material"
	const plain = "fixture-field-value"
	st.SetSecretKey([]byte(jwt))
	if err := st.SetSetting("jwt_secret", jwt); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting("smtp_pass", plain); err != nil {
		t.Fatal(err)
	}
	if err := st.Close(); err != nil {
		t.Fatal(err)
	}

	t.Setenv("QZ_DB", dbPath)
	t.Setenv("QZ_SECRET_KEY", "")
	t.Setenv("QZ_ADMIN_PASS", "")
	var stdout, stderr bytes.Buffer
	if code := Run([]string{"token", "list", "--json"}, &stdout, &stderr); code != 0 {
		t.Fatalf("exit %d: %s", code, stderr.String())
	}
	info, err := os.Stat(filepath.Join(dir, config.SecretKeyFileName))
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %o", info.Mode().Perm())
	}

	st2, err := store.Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st2.Close() })
	if err := st2.PrepareEncryption(dbPath); err != nil {
		t.Fatal(err)
	}
	if got, _ := st2.GetSetting("smtp_pass"); got != plain {
		t.Fatalf("smtp_pass = %q", got)
	}
}

func TestTokenCLIJWTSecretMismatch(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "qingzhou.db")
	st, err := store.Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	st.SetSecretKey([]byte("fixture-other-material"))
	if err := st.SetSetting("jwt_secret", "fixture-jwt-material"); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting("smtp_pass", "fixture-field-value"); err != nil {
		t.Fatal(err)
	}
	if err := st.Close(); err != nil {
		t.Fatal(err)
	}

	t.Setenv("QZ_DB", dbPath)
	t.Setenv("QZ_SECRET_KEY", "")
	t.Setenv("QZ_ADMIN_PASS", "")
	var stdout, stderr bytes.Buffer
	if code := Run([]string{"token", "list"}, &stdout, &stderr); code == 0 {
		t.Fatal("token list succeeded with an undecryptable database")
	}
	if !strings.Contains(stderr.String(), store.ErrSecretKeyMismatch.Error()) {
		t.Fatalf("stderr = %q", stderr.String())
	}
	if _, err := os.Stat(filepath.Join(dir, config.SecretKeyFileName)); !os.IsNotExist(err) {
		t.Fatalf("secret.key left behind: %v", err)
	}
}
