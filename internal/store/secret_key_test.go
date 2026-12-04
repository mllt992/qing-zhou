package store

import (
	"bytes"
	"errors"
	"log"
	"os"
	"path/filepath"
	"strings"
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

func TestJWTSecretFallbackMigrates(t *testing.T) {
	// The metering fixture already seals its rows with this material. Point
	// jwt_secret at the same value so the adoption path has something to open.
	const jwtMaterial = "protocol-logic-state-fixture"
	const plain = "fixture-field-value"
	protocol := meteringProtocolCase{name: "vless", protocol: "vless"}
	f := newProtocolMeteringFixture(t, protocol, protocol)
	f.apply(t, 1)
	f.apply(t, 0)
	before := protocolAssertState(t, f, "active")
	if err := f.st.SetSetting("jwt_secret", jwtMaterial); err != nil {
		t.Fatal(err)
	}
	if err := f.st.SetSetting("smtp_pass", plain); err != nil {
		t.Fatal(err)
	}
	rawBefore := mustRawSetting(t, f.st, "smtp_pass")
	f.st.secretKey = nil
	t.Setenv("QZ_SECRET_KEY", "")

	var logs bytes.Buffer
	log.SetOutput(&logs)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })

	dbPath := f.st.Path()
	if err := f.st.PrepareEncryption(dbPath); err != nil {
		t.Fatal(err)
	}
	if got, _ := f.st.GetSetting("smtp_pass"); got != plain {
		t.Fatalf("smtp_pass = %q", got)
	}
	rawAfter := mustRawSetting(t, f.st, "smtp_pass")
	if rawAfter == rawBefore {
		t.Fatal("ciphertext was not rewritten")
	}
	previous := &Store{}
	previous.SetSecretKey([]byte(jwtMaterial))
	if _, ok := previous.decryptOK(rawAfter); ok {
		t.Fatal("jwt_secret still opens the field")
	}
	info, err := os.Stat(filepath.Join(filepath.Dir(dbPath), config.SecretKeyFileName))
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %o", info.Mode().Perm())
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(dbPath), secretKeyAdoptingFile)); !os.IsNotExist(err) {
		t.Fatalf("adopting marker still present: %v", err)
	}
	fileKey, err := os.ReadFile(filepath.Join(filepath.Dir(dbPath), config.SecretKeyFileName))
	if err != nil {
		t.Fatal(err)
	}
	wantFP := config.SecretKeyFingerprint(strings.TrimSpace(string(fileKey)))
	if got, _ := f.st.GetSetting(secretKeyFingerprintSetting); got != wantFP {
		t.Fatalf("fingerprint = %q", got)
	}
	after := protocolAssertState(t, f, "active")
	changed := false
	for i := range before {
		if before[i].SourceAuthHashes != after[i].SourceAuthHashes {
			changed = true
		}
		if before[i].State != "active" || after[i].State != "active" {
			t.Fatalf("state %s -> %s", before[i].State, after[i].State)
		}
	}
	if !changed {
		t.Fatal("relay metering HMACs were not recomputed")
	}
	if n := strings.Count(logs.String(), jwtSecretAdoptionNotice); n != 1 {
		t.Fatalf("adoption notice count = %d", n)
	}

	if err := f.st.PrepareEncryption(dbPath); err != nil {
		t.Fatal(err)
	}
	if got, _ := f.st.GetSetting("smtp_pass"); got != plain {
		t.Fatalf("restart smtp_pass = %q", got)
	}
	if n := strings.Count(logs.String(), jwtSecretAdoptionNotice); n != 1 {
		t.Fatalf("adoption notice repeated, count = %d", n)
	}
}

func TestJWTSecretDecryptFailureRefuses(t *testing.T) {
	st := openMigrated(t)
	const plain = "fixture-field-value"
	st.SetSecretKey([]byte("fixture-other-material"))
	if err := st.SetSetting("smtp_pass", plain); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting("jwt_secret", "fixture-jwt-material"); err != nil {
		t.Fatal(err)
	}
	raw := mustRawSetting(t, st, "smtp_pass")
	st.secretKey = nil
	t.Setenv("QZ_SECRET_KEY", "")

	err := st.PrepareEncryption(st.Path())
	if err == nil || err.Error() != ErrSecretKeyMismatch.Error() {
		t.Fatalf("err = %v", err)
	}
	if got := mustRawSetting(t, st, "smtp_pass"); got != raw {
		t.Fatal("mismatch rewritten ciphertext")
	}
	dir := filepath.Dir(st.Path())
	if _, statErr := os.Stat(filepath.Join(dir, config.SecretKeyFileName)); !os.IsNotExist(statErr) {
		t.Fatalf("secret.key left behind: %v", statErr)
	}
	if _, statErr := os.Stat(filepath.Join(dir, secretKeyAdoptingFile)); !os.IsNotExist(statErr) {
		t.Fatalf("adopting marker left behind: %v", statErr)
	}
}

func TestExplicitSecretKeyWinsOverJWTSecret(t *testing.T) {
	st := openMigrated(t)
	const jwt = "fixture-jwt-material"
	const plain = "fixture-field-value"
	st.SetSecretKey([]byte(jwt))
	if err := st.SetSetting("jwt_secret", jwt); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting("smtp_pass", plain); err != nil {
		t.Fatal(err)
	}
	raw := mustRawSetting(t, st, "smtp_pass")
	st.secretKey = nil
	dir := filepath.Dir(st.Path())

	t.Setenv("QZ_SECRET_KEY", "fixture-explicit-material")
	err := st.PrepareEncryption(st.Path())
	if err == nil || err.Error() != ErrSecretKeyMismatch.Error() {
		t.Fatalf("err = %v", err)
	}
	if got := mustRawSetting(t, st, "smtp_pass"); got != raw {
		t.Fatal("explicit key rewrote ciphertext")
	}
	if _, statErr := os.Stat(filepath.Join(dir, config.SecretKeyFileName)); !os.IsNotExist(statErr) {
		t.Fatalf("explicit key created secret.key: %v", statErr)
	}

	t.Setenv("QZ_SECRET_KEY", jwt)
	if err := st.PrepareEncryption(st.Path()); err != nil {
		t.Fatal(err)
	}
	if got, _ := st.GetSetting("smtp_pass"); got != plain {
		t.Fatalf("smtp_pass = %q", got)
	}
	if got := mustRawSetting(t, st, "smtp_pass"); got != raw {
		t.Fatal("explicit matching key re-encrypted the field")
	}
	if _, statErr := os.Stat(filepath.Join(dir, config.SecretKeyFileName)); !os.IsNotExist(statErr) {
		t.Fatalf("explicit key wrote secret.key: %v", statErr)
	}
	if got, _ := st.GetSetting(secretKeyFingerprintSetting); got != config.SecretKeyFingerprint(jwt) {
		t.Fatalf("fingerprint = %q", got)
	}
}

func TestJWTSecretAdoptionResumesIncompleteFile(t *testing.T) {
	st := openMigrated(t)
	const jwt = "fixture-jwt-material"
	const fileKey = "fixture-file-material"
	const plain = "fixture-field-value"
	st.SetSecretKey([]byte(jwt))
	if err := st.SetSetting("jwt_secret", jwt); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting("smtp_pass", plain); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Dir(st.Path())
	keyPath := filepath.Join(dir, config.SecretKeyFileName)
	if err := os.WriteFile(keyPath, []byte(fileKey), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, secretKeyAdoptingFile), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	st.secretKey = nil
	t.Setenv("QZ_SECRET_KEY", "")

	if err := st.PrepareEncryption(st.Path()); err != nil {
		t.Fatal(err)
	}
	gotKey, err := os.ReadFile(keyPath)
	if err != nil {
		t.Fatal(err)
	}
	if string(gotKey) != fileKey {
		t.Fatalf("resumed key = %q", gotKey)
	}
	info, err := os.Stat(keyPath)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %o", info.Mode().Perm())
	}
	if got, _ := st.GetSetting("smtp_pass"); got != plain {
		t.Fatalf("smtp_pass = %q", got)
	}
	previous := &Store{}
	previous.SetSecretKey([]byte(jwt))
	if _, ok := previous.decryptOK(mustRawSetting(t, st, "smtp_pass")); ok {
		t.Fatal("jwt_secret still opens the field")
	}
	if _, statErr := os.Stat(filepath.Join(dir, secretKeyAdoptingFile)); !os.IsNotExist(statErr) {
		t.Fatalf("adopting marker still present: %v", statErr)
	}
	if got, _ := st.GetSetting(secretKeyFingerprintSetting); got != config.SecretKeyFingerprint(fileKey) {
		t.Fatalf("fingerprint = %q", got)
	}
}

func TestUnsetEnvMigratesComposeCiphertext(t *testing.T) {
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
	const plain = "fixture-field-value"
	original := old.encrypt(plain)
	if _, err := st.db.Exec("INSERT INTO settings(key,value) VALUES('smtp_pass',?)", original); err != nil {
		t.Fatal(err)
	}
	st.invalidateSettingsCache()
	t.Setenv("QZ_SECRET_KEY", "")
	var logs bytes.Buffer
	log.SetOutput(&logs)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
	if err := st.PrepareEncryption(dbPath); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(logs.String(), jwtSecretAdoptionNotice) {
		t.Fatal("compose ciphertext used the jwt_secret adoption notice")
	}
	if got, _ := st.GetSetting("smtp_pass"); got != plain {
		t.Fatalf("smtp_pass = %q", got)
	}
	if _, ok := old.decryptOK(mustRawSetting(t, st, "smtp_pass")); ok {
		t.Fatal("compose key still decrypts")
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
