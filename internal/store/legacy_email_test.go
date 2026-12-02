package store

import (
	"testing"
	"time"
)

func TestLegacyRecoveryEmailsAreVerified(t *testing.T) {
	st := openUnmigrated(t)
	if err := st.runMigrations(st.migrations()[:18]); err != nil {
		t.Fatal(err)
	}
	now := time.Now().Unix()
	if _, err := st.db.Exec(`INSERT INTO users(username,email,password_hash,role,status,email_verified,created_at,updated_at)
		VALUES('legacy','old@example.com','h','user','active',0,?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.db.Exec(`INSERT INTO users(username,email,password_hash,role,status,email_verified,created_at,updated_at)
		VALUES('blank',NULL,'h','user','active',0,?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	legacy, err := st.UserByUsername("legacy")
	if err != nil || legacy == nil || !legacy.EmailVerified {
		t.Fatalf("legacy user = %+v %v", legacy, err)
	}
	blank, err := st.UserByUsername("blank")
	if err != nil || blank == nil || blank.EmailVerified {
		t.Fatalf("blank email should stay unverified: %+v %v", blank, err)
	}
	issued, err := st.IssueEmailToken(legacy.ID, "old@example.com", "reset-tok", "reset", time.Hour)
	if err != nil || !issued {
		t.Fatal(issued, err)
	}
}

func TestCreateUserHonorsEmailVerified(t *testing.T) {
	st := openMigrated(t)
	id, err := st.CreateUser(NewUser{Username: "verified", Email: "v@example.com", PasswordHash: "h", EmailVerified: true})
	if err != nil {
		t.Fatal(err)
	}
	u, _ := st.UserByID(id)
	if u == nil || !u.EmailVerified {
		t.Fatal("verified flag was not stored")
	}
	id, err = st.CreateUser(NewUser{Username: "pending", Email: "p@example.com", PasswordHash: "h"})
	if err != nil {
		t.Fatal(err)
	}
	u, _ = st.UserByID(id)
	if u == nil || u.EmailVerified {
		t.Fatal("default create marked the address verified")
	}
}
