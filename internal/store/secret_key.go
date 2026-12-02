package store

import (
	"crypto/hmac"
	"encoding/hex"
	"errors"
	"log"
	"os"
	"strings"

	"qingzhou/internal/config"
)

const secretKeyFingerprintSetting = "secret_key_fingerprint"

// ErrSecretKeyMismatch means the process key cannot open this database.
var ErrSecretKeyMismatch = errors.New("加密密钥与当前数据库不匹配，已拒绝启动。请从升级前的 docker-compose.yml 把原来的 QZ_SECRET_KEY 原样恢复到环境变量或 .env 后重启；不要改用新生成的密钥，否则已加密的配置无法解密。")

// PrepareEncryption loads or creates the at-rest key, migrates, and pins a
// fingerprint of that key. The key itself is never written to the database.
func (s *Store) PrepareEncryption(dbPath string) error {
	resolved, err := config.ResolveSecretKey(config.DataDir(dbPath))
	if err != nil {
		return err
	}
	if resolved.Warning != "" {
		log.Printf("WARNING: %s", resolved.Warning)
	}
	if resolved.Info != "" {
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
		}
		return err
	}
	if err := s.EnsureKeyFingerprint(resolved.Value); err != nil {
		if errors.Is(err, ErrSecretKeyMismatch) && resolved.GeneratedFile != "" {
			_ = os.Remove(resolved.GeneratedFile)
		}
		return err
	}
	return nil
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
