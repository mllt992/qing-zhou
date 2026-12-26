package store

import (
	"database/sql"
	"errors"
	"time"
)

var errInvalidBatch = errors.New("无效的签发批次")

// Each batch is identified by the first AUTOINCREMENT id within its own
// table, even if that code is later deleted. Never infer historical groups
// from timestamps or notes. Each pre-migration code forms a batch of one.
func migrateCodeBatches(tx *sql.Tx) error {
	for _, table := range []string{"reg_codes", "point_codes"} {
		if err := execLegacyStatement(tx, "ALTER TABLE "+table+" ADD COLUMN batch_id INTEGER NOT NULL DEFAULT 0"); err != nil {
			return err
		}
		if _, err := tx.Exec("UPDATE " + table + " SET batch_id=id WHERE batch_id=0"); err != nil {
			return err
		}
		if _, err := tx.Exec("CREATE INDEX IF NOT EXISTS idx_" + table + "_batch ON " + table + "(batch_id)"); err != nil {
			return err
		}
	}
	return nil
}

// DisableCodeBatch only revokes remaining uses. Concurrent redemption and
// revocation are serialized by SQLite, without a read/modify/write window.
func (s *Store) DisableCodeBatch(kind string, id int64) (int64, error) {
	if id < 1 {
		return 0, errInvalidBatch
	}
	var res sql.Result
	var err error
	switch kind {
	case "point":
		now := time.Now().Unix()
		res, err = s.db.Exec(`UPDATE point_codes SET disabled_at=? WHERE batch_id=?
            AND disabled_at=0 AND redeemed_at=0 AND expires_at>?`, now, id, now)
	case "reg":
		res, err = s.db.Exec(`UPDATE reg_codes SET enabled=0 WHERE batch_id=?
            AND enabled=1 AND (max_uses<=0 OR used<max_uses)`, id)
	default:
		return 0, errInvalidBatch
	}
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}
