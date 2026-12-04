// [INPUT]: SQLite migration transaction and the configured encryption key.
// [OUTPUT]: Re-encrypts credentials protected by a previous key. The Compose
// example key is the built-in caller; jwt_secret adoption uses the same path.
// [POS]: One-time migration for stored secrets.
// [PROTOCOL]: Update this header on change, then check AGENTS.md
package store

import (
	"bytes"
	"database/sql"
	"errors"
	"fmt"
	"log"

	"qingzhou/internal/config"
)

func (s *Store) replacePublicComposeKey(tx *sql.Tx) error {
	return s.rewrapComposeSecrets(tx, false)
}

// encryptedFieldColumns are the at-rest secret columns. Names are fixed schema
// identifiers and are interpolated only into queries built in this package.
var encryptedFieldColumns = map[string][]string{
	"settings": {"value"}, "certificates": {"cert_pem", "key_pem"},
	"sb_tls": {"server_json"}, "sb_egresses": {"password"},
	"servers":      {"ssh_key", "ssh_key_pass", "ssh_password", "sudo_password", "probe_token"},
	"oauth_states": {"verifier"}, "relay_metering_links": {"credential"},
	"relay_metering_generations": {"credential"}, "relay_metering_users": {"credential"},
}

// During adoption an older schema can lack columns and its data backfills need
// the original plaintext. Rewrap existing columns before those backfills run.
func (s *Store) rewrapComposeSecrets(tx *sql.Tx, historical bool) error {
	old := &Store{}
	old.SetSecretKey([]byte(config.LegacyComposeKey))
	migrated, err := s.rewrapFrom(tx, old, historical)
	if err != nil {
		return err
	}
	if migrated {
		log.Printf("WARNING: 已用新密钥重新加密原先由公开示例密钥保护的敏感字段；中转计量认证摘要若仍用旧密钥，已按新密钥重算且不改变计量状态。请备份数据库与数据目录中的 secret.key。")
	}
	return nil
}

func (s *Store) rewrapFrom(tx *sql.Tx, old *Store, historical bool) (bool, error) {
	migrated, unreadable := false, false
	for table, columns := range encryptedFieldColumns {
		for _, column := range columns {
			if historical {
				var exists bool
				if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM pragma_table_info(?) WHERE name=?)", table, column).Scan(&exists); err != nil {
					return false, err
				}
				if !exists {
					continue
				}
			}
			// The names above are fixed schema identifiers. Collect replacements
			// before writing so the scan cannot revisit a modified SQLite row.
			fieldKey := "''"
			if table == "settings" {
				fieldKey = "key"
			}
			rows, err := tx.Query("SELECT rowid, " + fieldKey + ", " + column + " FROM " + table + " WHERE " + column + " GLOB 'enc:v1:*'")
			if err != nil {
				return false, err
			}
			replacements := map[int64]string{}
			for rows.Next() {
				var id int64
				var field, value string
				if err := rows.Scan(&id, &field, &value); err != nil {
					rows.Close()
					return false, err
				}
				if table == "settings" && !encKeys[field] {
					continue
				}
				plain, ok := old.decryptOK(value)
				if !ok {
					if _, valid := s.decryptOK(value); !valid {
						unreadable = true
					}
					continue
				}
				if len(s.secretKey) == 0 || bytes.Equal(s.secretKey, old.secretKey) {
					rows.Close()
					return false, errors.New("数据库使用旧版 Compose 示例密钥，请备份数据库并设置独立的 QZ_SECRET_KEY 后重试")
				}
				sealed := s.encrypt(plain)
				roundTrip, valid := s.decryptOK(sealed)
				if !valid || sealed == "" || roundTrip != plain {
					rows.Close()
					return false, fmt.Errorf("重新加密 %s.%s 失败", table, column)
				}
				replacements[id] = sealed
				migrated = true
			}
			err = rows.Err()
			rows.Close()
			if err != nil {
				return false, err
			}
			for id, sealed := range replacements {
				if _, err := tx.Exec("UPDATE "+table+" SET "+column+"=? WHERE rowid=?", sealed, id); err != nil {
					return false, err
				}
			}
		}
	}
	if migrated && unreadable {
		return false, errors.New("数据库包含无法使用原示例密钥或目标密钥解密的凭据，迁移已中止")
	}
	// Metering HMACs use the same key. Recompute only digests that still match
	// the previous key, and leave readiness state untouched.
	if len(s.secretKey) > 0 && !bytes.Equal(s.secretKey, old.secretKey) {
		if err := s.rekeyRelayAuthHashes(tx, old.secretKey); err != nil {
			return false, err
		}
	}
	return migrated, nil
}
