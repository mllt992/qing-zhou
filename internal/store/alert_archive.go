package store

import (
	"database/sql"
	"errors"
	"time"
)

const (
	AlertRetentionDays = 90
	AlertArchiveBatch  = 100
	alertHistorySize   = 25

	// Only known probe events opt in. A restart-loop event can represent a
	// persisted circuit breaker. It and any future alert types stay in place.
	archiveEligible = `read=1 AND resolved=1 AND retained=0 AND resolved_at>0
 AND type IN ('offline','expiring','expired','high_cpu','high_mem','disk_full','traffic_threshold')`
)

func migrateServerAlertArchive(tx *sql.Tx) error {
	// There is no safe way to infer a recovery date from first_ts or ts.
	// Pre-migration recoveries keep zero and are never automatically moved.
	for _, column := range []string{"resolved_at", "retained"} {
		if err := execLegacyStatement(tx, "ALTER TABLE server_alerts ADD COLUMN "+column+" INTEGER NOT NULL DEFAULT 0"); err != nil {
			return err
		}
	}
	_, err := tx.Exec(`
 CREATE TABLE IF NOT EXISTS server_alert_archive (
  id INTEGER PRIMARY KEY, server_id INTEGER NOT NULL, type TEXT NOT NULL,
  message TEXT NOT NULL, ts INTEGER NOT NULL, first_ts INTEGER NOT NULL,
  hits INTEGER NOT NULL, read INTEGER NOT NULL, resolved INTEGER NOT NULL,
  resolved_at INTEGER NOT NULL, retained INTEGER NOT NULL, archived_at INTEGER NOT NULL
 );
 CREATE INDEX IF NOT EXISTS idx_alerts_history ON server_alerts(ts DESC,id DESC);
 CREATE INDEX IF NOT EXISTS idx_archive_history ON server_alert_archive(ts DESC,id DESC);
 CREATE INDEX IF NOT EXISTS idx_alerts_candidates ON server_alerts(resolved_at,id)
 WHERE ` + archiveEligible)
	return err
}

func alertArchiveCutoff(now time.Time) int64 {
	return now.Add(-AlertRetentionDays * 24 * time.Hour).Unix()
}

func (s *Store) AlertArchiveCandidates(now time.Time) (int64, error) {
	var n int64
	err := s.db.QueryRow("SELECT COUNT(*) FROM server_alerts WHERE "+archiveEligible+" AND resolved_at<?", alertArchiveCutoff(now)).Scan(&n)
	return n, err
}

func (s *Store) SetAlertRetained(id int64, retained bool) error {
	res, err := s.db.Exec("UPDATE server_alerts SET retained=? WHERE id=?", retained, id)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err == nil && n == 0 {
		return sql.ErrNoRows
	}
	return err
}

// ArchiveServerAlerts moves a bounded, deterministic batch under the same
// immediate transaction. Any insert, delete or commit failure leaves the
// original episodes intact. Never alter sqlite_sequence: IDs remain unique
// across the live and archived tables even after all live rows are moved.
func (s *Store) ArchiveServerAlerts(now time.Time) (int, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	const ids = `SELECT id FROM server_alerts WHERE ` + archiveEligible + `
 AND resolved_at<? ORDER BY resolved_at,id LIMIT ?`
	cutoff := alertArchiveCutoff(now)
	res, err := tx.Exec(`INSERT INTO server_alert_archive (`+alertCols+`, archived_at)
 SELECT `+alertCols+`, ? FROM server_alerts WHERE id IN (`+ids+`)`, now.Unix(), cutoff, AlertArchiveBatch)
	if err != nil {
		return 0, err
	}
	moved, err := res.RowsAffected()
	if err != nil {
		return 0, err
	}
	// Use exactly the same candidate order while the write lock is held.
	// Even a trigger that silently ignores inserts must not drop an episode.
	res, err = tx.Exec(`DELETE FROM server_alerts WHERE id IN (`+ids+`)
 AND EXISTS(SELECT 1 FROM server_alert_archive a WHERE a.id=server_alerts.id)`, cutoff, AlertArchiveBatch)
	if err != nil {
		return 0, err
	}
	removed, err := res.RowsAffected()
	if err != nil {
		return 0, err
	}
	if removed != moved {
		return 0, errors.New("server alert archive count mismatch")
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return int(moved), nil
}

// Merge two indexed streams, including archived records in their original
// chronological position. Moving a row between requests cannot change its key.
func alertHistoryQuery(cursor bool) string {
	where := ""
	if cursor {
		where = " WHERE (ts,id)<(?,?)"
	}
	return "SELECT " + alertCols + ", 0 AS archived_at FROM server_alerts" + where +
		" UNION ALL SELECT " + alertCols + ", archived_at FROM server_alert_archive" + where +
		" ORDER BY ts DESC, id DESC LIMIT ? OFFSET ?"
}

func (s *Store) alertHistory(ts, id int64, offset int) ([]*ServerAlert, error) {
	var args []any
	if id > 0 {
		args = []any{ts, id, ts, id}
	}
	return s.queryAlerts(alertHistoryQuery(id > 0), append(args, alertHistorySize+1, offset)...)
}

func (s *Store) AlertHistoryBefore(ts, id int64) ([]*ServerAlert, error) {
	return s.alertHistory(ts, id, 0)
}
