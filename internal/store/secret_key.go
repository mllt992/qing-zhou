package store

import (
	"crypto/hmac"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"

	"qingzhou/internal/config"
	"qingzhou/internal/privatefile"
)

const secretKeyFingerprintSetting = "secret_key_fingerprint"

// secretKeyAdoptingFile marks a secret.key this process created while it was
// still deciding whether existing ciphertext belongs to jwt_secret. It is
// removed after the key is pinned. A crash leaves the marker so the next
// start finishes with the same file instead of minting another key.
const secretKeyAdoptingFile = "secret.key.adopting"

// jwtSecretAdoptionNotice is logged once when ciphertext that was protected
// by the database jwt_secret is moved onto a newly generated secret.key.
const jwtSecretAdoptionNotice = "WARNING: 未设置 QZ_SECRET_KEY，且数据目录里原来没有 secret.key。已有密文可用数据库中的 jwt_secret 解开，已生成新密钥写入 secret.key（" + privatefile.PermissionLabel + "），并在事务中重新加密这些字段、重算中转计量认证摘要。请把 secret.key 与数据库一起备份。"

// ErrSecretKeyMismatch means the process key cannot open this database.
var ErrSecretKeyMismatch = errors.New("加密密钥与当前数据库不匹配，已拒绝启动。请从升级前的 docker-compose.yml 把原来的 QZ_SECRET_KEY 原样恢复到环境变量或 .env 后重启；不要改用新生成的密钥，否则已加密的配置无法解密。")

// PrepareEncryption loads or creates the at-rest key, migrates, and pins a
// fingerprint of that key. The key itself is never written to the database.
// An explicit QZ_SECRET_KEY always wins. When that variable is unset and
// secret.key is missing, ciphertext that still opens with the database
// jwt_secret is re-encrypted onto a newly generated file.
func (s *Store) PrepareEncryption(dbPath string) error {
	dataDir := config.DataDir(dbPath)
	envKey := strings.TrimSpace(os.Getenv("QZ_SECRET_KEY"))
	keyPath := filepath.Join(dataDir, config.SecretKeyFileName)
	marker := filepath.Join(dataDir, secretKeyAdoptingFile)
	if envKey != "" {
		if err := os.Remove(marker); err != nil && !os.IsNotExist(err) {
			return err
		}
	} else if _, err := os.Stat(keyPath); err != nil {
		if !os.IsNotExist(err) {
			return err
		}
		if err := writeAdoptingMarker(marker); err != nil {
			return fmt.Errorf("准备加密密钥迁移失败: %w", err)
		}
	}

	resolved, err := config.ResolveSecretKey(dataDir)
	if err != nil {
		return err
	}
	if resolved.Warning != "" {
		log.Printf("WARNING: %s", resolved.Warning)
	}
	adopted := false
	if envKey == "" && adoptingMarkerExists(marker) {
		adopted, err = s.adoptJWTSecret(resolved.Value)
		if err != nil {
			return err
		}
	}
	if !adopted && resolved.Info != "" {
		log.Printf("%s", resolved.Info)
	}
	if resolved.Value != "" {
		s.SetSecretKey([]byte(resolved.Value))
	}
	if err := s.Migrate(); err != nil {
		// A failed rewrap rolls back. Drop a key file created in this process
		// when that rewrap did not commit, so the next start does not prefer it
		// over the operator's original QZ_SECRET_KEY.
		if resolved.GeneratedFile != "" && !s.schemaVersionApplied("000017_replace_public_compose_key") {
			_ = os.Remove(resolved.GeneratedFile)
			_ = os.Remove(marker)
		}
		return err
	}
	if err := s.EnsureKeyFingerprint(resolved.Value); err != nil {
		if errors.Is(err, ErrSecretKeyMismatch) && (resolved.GeneratedFile != "" || adoptingMarkerExists(marker)) {
			_ = os.Remove(keyPath)
			_ = os.Remove(marker)
		}
		return err
	}
	_ = os.Remove(marker)
	return nil
}

// adoptJWTSecret re-encrypts onto newRaw when every existing ciphertext opens
// with the database jwt_secret. It returns false when there is nothing to
// adopt (no ciphertext, or the ciphertext is not the jwt_secret's); the caller
// then keeps the normal generate-or-refuse path. The key file is already on
// disk, so a crash after the transaction commits resumes with that same key.
func (s *Store) adoptJWTSecret(newRaw string) (bool, error) {
	newRaw = strings.TrimSpace(newRaw)
	if newRaw == "" {
		return false, nil
	}
	s.SetSecretKey([]byte(newRaw))
	switch err := s.encryptedFieldsDecrypt(); {
	case err == nil:
		return false, nil
	case !errors.Is(err, ErrSecretKeyMismatch):
		return false, err
	}
	jwt, err := s.rawJWTSecret()
	if err != nil {
		return false, err
	}
	if jwt == "" {
		return false, nil
	}
	previous := &Store{db: s.db}
	previous.SetSecretKey([]byte(jwt))
	switch err := previous.encryptedFieldsDecrypt(); {
	case errors.Is(err, ErrSecretKeyMismatch):
		return false, nil
	case err != nil:
		return false, err
	}
	// Rewrap columns that already exist, then let Migrate backfill anything
	// older with the new key. historical skips tables this schema does not
	// have yet; those backfills run after this transaction commits.
	s.SetSecretKey([]byte(newRaw))
	if err := s.migrationTransaction(func(tx *sql.Tx) error {
		migrated, err := s.rewrapFrom(tx, previous, true)
		if err != nil {
			return err
		}
		if !migrated {
			return errors.New("jwt_secret 能解开已有密文，但没有字段被重新加密")
		}
		_, err = tx.Exec(`INSERT INTO settings(key,value) VALUES(?,?)
			ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
			secretKeyFingerprintSetting, config.SecretKeyFingerprint(newRaw))
		return err
	}); err != nil {
		return false, err
	}
	log.Printf("%s", jwtSecretAdoptionNotice)
	return true, nil
}

func (s *Store) rawJWTSecret() (string, error) {
	var tables int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM sqlite_schema WHERE type='table' AND name='settings'`).Scan(&tables); err != nil {
		return "", err
	}
	if tables != 1 {
		return "", nil
	}
	var key string
	err := s.db.QueryRow(`SELECT value FROM settings WHERE key='jwt_secret'`).Scan(&key)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(key), nil
}

func writeAdoptingMarker(path string) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	return os.WriteFile(path, nil, 0o600)
}

func adoptingMarkerExists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

func (s *Store) schemaVersionApplied(version string) bool {
	var n int
	err := s.db.QueryRow(`SELECT COUNT(*) FROM schema_migrations WHERE version=?`, version).Scan(&n)
	return err == nil && n == 1
}

// EnsureKeyFingerprint records HMAC(key, label) on first start. A later start
// with a different key is refused. Databases that predate the fingerprint are
// accepted only when the current key decrypts every existing ciphertext.
func (s *Store) EnsureKeyFingerprint(raw string) error {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ErrSecretKeyMismatch
	}
	s.SetSecretKey([]byte(raw))
	want := config.SecretKeyFingerprint(raw)
	existing, err := s.GetSetting(secretKeyFingerprintSetting)
	if err != nil {
		return err
	}
	if existing != "" {
		if !fingerprintEqual(existing, want) {
			return ErrSecretKeyMismatch
		}
		return nil
	}
	if err := s.encryptedFieldsDecrypt(); err != nil {
		return err
	}
	return s.SetSetting(secretKeyFingerprintSetting, want)
}

func fingerprintEqual(stored, want string) bool {
	a, err1 := hex.DecodeString(stored)
	b, err2 := hex.DecodeString(want)
	if err1 != nil || err2 != nil || len(a) == 0 || len(a) != len(b) {
		return false
	}
	return hmac.Equal(a, b)
}

// encryptedFieldsDecrypt reports whether every enc:v1 value opens with the
// current key. Plaintext legacy values are not evidence either way. A database
// with no ciphertext is accepted so the fingerprint can be recorded.
func (s *Store) encryptedFieldsDecrypt() error {
	for table, columns := range encryptedFieldColumns {
		var tableExists int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM sqlite_schema WHERE type='table' AND name=?`, table).Scan(&tableExists); err != nil {
			return err
		}
		if tableExists != 1 {
			continue
		}
		for _, column := range columns {
			var columnExists int
			if err := s.db.QueryRow(`SELECT COUNT(*) FROM pragma_table_info(?) WHERE name=?`, table, column).Scan(&columnExists); err != nil {
				return err
			}
			if columnExists != 1 {
				continue
			}
			query := "SELECT " + column + " FROM " + table + " WHERE " + column + " GLOB 'enc:v1:*'"
			if table == "settings" {
				query = "SELECT key, value FROM settings WHERE value GLOB 'enc:v1:*'"
			}
			rows, err := s.db.Query(query)
			if err != nil {
				return err
			}
			failed := false
			for rows.Next() {
				if table == "settings" {
					var field, value string
					if err := rows.Scan(&field, &value); err != nil {
						rows.Close()
						return err
					}
					if !encKeys[field] {
						continue
					}
					if _, ok := s.decryptOK(value); !ok {
						failed = true
						break
					}
					continue
				}
				var value string
				if err := rows.Scan(&value); err != nil {
					rows.Close()
					return err
				}
				if _, ok := s.decryptOK(value); !ok {
					failed = true
					break
				}
			}
			err = rows.Err()
			rows.Close()
			if err != nil {
				return err
			}
			if failed {
				return ErrSecretKeyMismatch
			}
		}
	}
	return nil
}
