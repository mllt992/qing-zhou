package store

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestMigrateWritesPreUpgradeBackupOnlyWhenPending(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("BackupTo fsyncs directories; the server runs on Linux")
	}
	dir := t.TempDir()
	s, err := Open(filepath.Join(dir, "qz.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.Migrate(); err != nil {
		t.Fatal(err)
	}
	if m, _ := filepath.Glob(filepath.Join(dir, "*.bak")); len(m) != 0 {
		t.Fatalf("fresh install must not create a backup: %v", m)
	}
	if err := s.Migrate(); err != nil {
		t.Fatal(err)
	}
	if m, _ := filepath.Glob(filepath.Join(dir, "*.bak")); len(m) != 0 {
		t.Fatalf("up-to-date db must not create a backup: %v", m)
	}
	if _, err := s.db.Exec(`DELETE FROM schema_migrations WHERE version LIKE '000022_%'`); err != nil {
		t.Fatal(err)
	}
	if err := s.Migrate(); err != nil {
		t.Fatal(err)
	}
	m, _ := filepath.Glob(filepath.Join(dir, "*.bak"))
	if len(m) != 1 {
		t.Fatalf("want one pre-upgrade backup, got %v", m)
	}
	if st, err := os.Stat(m[0]); err != nil || st.Size() == 0 {
		t.Fatalf("backup empty or missing: %v", err)
	}
}
