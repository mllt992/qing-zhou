package store

import (
	"path/filepath"
	"testing"
	"time"
)

func TestManualNotificationScheduleMigrationAndReopen(t *testing.T) {
	path := filepath.Join(t.TempDir(), "scheduled.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	chain := s.migrations()
	if err = s.runMigrations(chain[:len(chain)-1]); err != nil {
		t.Fatal(err)
	}
	if _, err = s.db.Exec(`INSERT INTO manual_notifications (id,title,content,target_type,channel,created_by,created_at) VALUES (99,'旧任务','正文','all','in_app',0,1)`); err != nil {
		t.Fatal(err)
	}
	if err = s.Migrate(); err != nil {
		t.Fatal(err)
	}
	current, err := s.ManualNotificationByID(99)
	if err != nil || current == nil || current.Title != "旧任务" || current.ScheduledAt != 0 {
		t.Fatalf("legacy %+v %v", current, err)
	}
	uid, err := s.CreateUser(NewUser{Username: "schedule-user", PasswordHash: "x"})
	if err != nil {
		t.Fatal(err)
	}
	at := time.Now().Add(time.Hour).Unix()
	created, err := s.CreateManualNotificationScheduled("重启保留", "正文", "selected", ManualNotifyInApp, []int64{uid}, 0, at)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.Migrate(); err != nil {
		t.Fatal(err)
	}
	existing, err := s.ManualNotificationByID(created.ID)
	if err != nil || existing == nil || existing.ScheduledAt != at || existing.Pending != 1 {
		t.Fatalf("reopened job %+v %v", existing, err)
	}
	if ids, err := s.ListPendingManualNotificationIDs(); err != nil || len(ids) != 0 {
		t.Fatalf("early wake: %v %v", ids, err)
	}
}
