package store

import (
	"path/filepath"
	"testing"
)

func TestProfileMigrationPreservesExistingAccount(t *testing.T) {
	st, err := Open(filepath.Join(t.TempDir(), "old.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	chain := st.migrations()
	if err := st.runMigrations(chain[:29]); err != nil {
		t.Fatal(err)
	}
	id, err := st.CreateUser(NewUser{Username: "legacy", Email: "legacy@example.com", PasswordHash: "old", Points: 19})
	if err != nil {
		t.Fatal(err)
	}
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	u, err := st.UserByID(id)
	if err != nil || u == nil || u.Username != "legacy" || u.Email.String != "legacy@example.com" || u.Points != 19 ||
		u.Nickname != "" || u.ContactQQ != "" || u.ContactWeChat != "" || u.ContactTelegram != "" {
		t.Fatalf("migration changed prior identity or failed to initialize optional fields; user=%#v, err=%v", u, err)
	}
	if err := st.Migrate(); err != nil {
		t.Fatalf("migration should be restart-safe: %v", err)
	}
}
