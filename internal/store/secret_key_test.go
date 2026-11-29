package store

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"qingzhou/internal/config"
)

func TestPrepareEncryptionGeneratesKeyAndFingerprint(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "qingzhou.db")
	t.Setenv("QZ_SECRET_KEY", "")
	st, err := Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	if err := st.PrepareEncryption(dbPath); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(filepath.Join(dir, config.SecretKeyFileName))
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %o", info.Mode().Perm())
	}
	if got, _ := st.GetSetting(secretKeyFingerprintSetting); got == "" {
		t.Fatal("fingerprint was not stored")
	}
	if err := st.SetSetting("smtp_pass", "mail-secret"); err != nil {
		t.Fatal(err)
	}
	st.Close()

	st2, err := Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st2.Close() })
	if err := st2.PrepareEncryption(dbPath); err != nil {
		t.Fatal(err)
	}
	if got, _ := st2.GetSetting("smtp_pass"); got != "mail-secret" {
		t.Fatalf("smtp_pass = %q", got)
	}
}

func TestFingerprintMismatchRefusesStart(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "qingzhou.db")
	t.Setenv("QZ_SECRET_KEY", "first-independent-key")
	st, err := Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.PrepareEncryption(dbPath); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting("smtp_pass", "mail-secret"); err != nil {
		t.Fatal(err)
	}
	st.Close()

	t.Setenv("QZ_SECRET_KEY", "second-independent-key")
	st2, err := Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st2.Close() })
	err = st2.PrepareEncryption(dbPath)
	if !errors.Is(err, ErrSecretKeyMismatch) {
		t.Fatalf("err = %v, want mismatch", err)
	}
}

func TestLegacyDatabaseWithoutFingerprint(t *testing.T) {
	st := openMigrated(t)
	st.SetSecretKey([]byte("legacy-install-key"))
	if err := st.SetSetting("smtp_pass", "mail-secret"); err != nil {
		t.Fatal(err)
	}
	if _, err := st.db.Exec(`DELETE FROM settings WHERE key=?`, secretKeyFingerprintSetting); err != nil {
		t.Fatal(err)
	}
	st.invalidateSettingsCache()

	if err := st.EnsureKeyFingerprint("legacy-install-key"); err != nil {
		t.Fatal(err)
	}
	if got, _ := st.GetSetting("smtp_pass"); got != "mail-secret" {
		t.Fatalf("decrypt after adopt = %q", got)
	}
	stored, _ := st.GetSetting(secretKeyFingerprintSetting)
	if err := st.EnsureKeyFingerprint("other-key"); !errors.Is(err, ErrSecretKeyMismatch) {
		t.Fatalf("err = %v", err)
	}
	if got, _ := st.GetSetting(secretKeyFingerprintSetting); got != stored {
		t.Fatal("mismatch rewrote the fingerprint")
	}
}

func TestLegacyDatabaseRejectsWrongKeyBeforeRecordingFingerprint(t *testing.T) {
	st := openMigrated(t)
	st.SetSecretKey([]byte("real-key"))
	if err := st.SetSetting("smtp_pass", "mail-secret"); err != nil {
		t.Fatal(err)
	}
	if _, err := st.db.Exec(`DELETE FROM settings WHERE key=?`, secretKeyFingerprintSetting); err != nil {
		t.Fatal(err)
	}
	st.invalidateSettingsCache()
	if err := st.EnsureKeyFingerprint("wrong-key"); !errors.Is(err, ErrSecretKeyMismatch) {
		t.Fatalf("err = %v", err)
	}
	if got, _ := st.GetSetting(secretKeyFingerprintSetting); got != "" {
		t.Fatalf("recorded fingerprint for a key that cannot decrypt: %q", got)
	}
}

func TestExampleKeyAutoMigrates(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "qingzhou.db")
	st, err := Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	old := &Store{}
	old.SetSecretKey([]byte(config.LegacyComposeKey))
	if err := st.runMigrations(st.migrations()[:16]); err != nil {
		t.Fatal(err)
	}
	original := old.encrypt("mail-secret")
	if _, err := st.db.Exec("INSERT INTO settings(key,value) VALUES('smtp_pass',?)", original); err != nil {
		t.Fatal(err)
	}
	st.invalidateSettingsCache()
	t.Setenv("QZ_SECRET_KEY", config.LegacyComposeKey)
	if err := st.PrepareEncryption(dbPath); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, config.SecretKeyFileName)); err != nil {
		t.Fatal(err)
	}
	if got, _ := st.GetSetting("smtp_pass"); got != "mail-secret" {
		t.Fatalf("new key decrypt = %q", got)
	}
	if _, ok := old.decryptOK(mustRawSetting(t, st, "smtp_pass")); ok {
		t.Fatal("public example key still decrypts")
	}
	st.Close()

	t.Setenv("QZ_SECRET_KEY", "")
	st2, err := Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st2.Close() })
	if err := st2.PrepareEncryption(dbPath); err != nil {
		t.Fatal(err)
	}
	if got, _ := st2.GetSetting("smtp_pass"); got != "mail-secret" {
		t.Fatalf("restart decrypt = %q", got)
	}
}

func mustRawSetting(t *testing.T, st *Store, key string) string {
	t.Helper()
	var value string
	if err := st.db.QueryRow(`SELECT value FROM settings WHERE key=?`, key).Scan(&value); err != nil {
		t.Fatal(err)
	}
	return value
}
