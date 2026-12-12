package store

import (
	"strings"
	"time"
)

// QuarantineInbounds disables the named inbounds on one machine and records
// why. A certificate path that this machine cannot load must not stay enabled:
// sing-box refuses the whole config, and the node stays down. The TLS profile
// itself is left untouched so re-enabling works once the files are in place.
func (s *Store) QuarantineInbounds(serverID int64, tags []string, note string) error {
	note = strings.TrimSpace(note)
	if note == "" || len(tags) == 0 {
		return nil
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	now := time.Now().Unix()
	for _, tag := range tags {
		tag = strings.TrimSpace(tag)
		if tag == "" {
			continue
		}
		var id int64
		err := tx.QueryRow(`SELECT id FROM sb_inbounds WHERE server_id=? AND tag=?`, serverID, tag).Scan(&id)
		if err != nil {
			continue
		}
		if _, err := tx.Exec(`UPDATE sb_inbounds SET enabled=0, updated_at=? WHERE id=?`, now, id); err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT INTO inbound_repairs (inbound_id, note, updated_at) VALUES (?,?,?)
			ON CONFLICT(inbound_id) DO UPDATE SET note=excluded.note, updated_at=excluded.updated_at`, id, note, now); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// InboundRepairNotes returns the quarantine message for each inbound that has one.
func (s *Store) InboundRepairNotes() (map[int64]string, error) {
	rows, err := s.db.Query(`SELECT inbound_id, note FROM inbound_repairs`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]string{}
	for rows.Next() {
		var id int64
		var note string
		if err := rows.Scan(&id, &note); err != nil {
			return nil, err
		}
		out[id] = note
	}
	return out, rows.Err()
}
