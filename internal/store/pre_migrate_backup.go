package store

import (
	"fmt"
	"log"
	"os"
	"strings"
)

// backupBeforeMigrate keeps a one-file safety copy of an existing database
// right before an upgrade changes its schema, so an operator can roll back by
// restoring that file without having remembered to back up. A fresh database
// (nothing applied yet) and an already up-to-date one are left alone. It is
// best effort: failing to write the copy must never block the upgrade.
func (s *Store) backupBeforeMigrate(chain []migration) {
	if s.path == "" || s.path == ":memory:" || strings.HasPrefix(s.path, "file::memory:") {
		return
	}
	var exists int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM sqlite_schema WHERE type='table' AND name='schema_migrations'`).Scan(&exists); err != nil || exists == 0 {
		return
	}
	applied := map[string]bool{}
	rows, err := s.db.Query(`SELECT version FROM schema_migrations`)
	if err != nil {
		return
	}
	last := ""
	for rows.Next() {
		var v string
		if rows.Scan(&v) == nil {
			applied[v] = true
			if v > last {
				last = v
			}
		}
	}
	rows.Close()
	if len(applied) == 0 {
		return
	}
	pending := false
	for _, m := range chain {
		if !applied[m.version()] {
			pending = true
			break
		}
	}
	if !pending {
		return
	}
	dst := fmt.Sprintf("%s.pre-upgrade-from-%s.bak", s.path, last)
	if _, err := os.Lstat(dst); err == nil {
		return // already have the copy from the first attempt; keep the earliest
	}
	if err := s.BackupTo(dst); err != nil {
		log.Printf("pre-upgrade backup skipped: %v", err)
		return
	}
	log.Printf("pre-upgrade backup written: %s (restore this file to roll back)", dst)
}
