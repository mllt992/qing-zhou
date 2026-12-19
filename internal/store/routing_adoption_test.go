package store

import (
	"context"
	"strings"
	"testing"
)

func TestRoutingAdoptionCountsPolicySemantics(t *testing.T) {
	st := openUnmigrated(t)
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	user := func(name, role string) int64 {
		t.Helper()
		id, err := st.CreateUser(NewUser{Username: name, PasswordHash: "fixture", Role: role})
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	a := user("ordinary-a", "user")
	b := user("ordinary-b", "user")
	_ = user("ordinary-default", "user")
	admin := user("routing-admin", "admin")
	banned := user("routing-banned", "user")
	if _, err := st.db.Exec(`UPDATE users SET status='banned' WHERE id=?`, banned); err != nil {
		t.Fatal(err)
	}
	want := map[int64]int64{}
	version := int64(0)
	for _, fixture := range []struct {
		name, control string
		count         int64
		disabled      bool
	}{
		{"locked-on", "locked_on", 3, false},
		{"locked-off", "locked_off", 0, false},
		{"optional-on", "optional_on", 2, false},
		{"optional-off", "optional_off", 1, false},
		{"disabled", "optional_on", 0, true},
	} {
		text := strings.ReplaceAll(fixture.name, "-", "") + ".example\n"
		id, next, err := st.CreateRoutingPolicy(RoutingWrite{Version: version, Name: fixture.name, Text: &text, Action: "direct", UserControl: fixture.control})
		if err != nil {
			t.Fatal(err)
		}
		version = next
		want[id] = fixture.count
		if fixture.disabled {
			if _, err := st.db.Exec(`UPDATE routing_policies SET enabled=0 WHERE id=?`, id); err != nil {
				t.Fatal(err)
			}
		}
		for _, pref := range []struct {
			uid int64
			on  int
		}{{a, 0}, {b, 1}, {admin, 1}, {banned, 1}, {999999, 1}} {
			if _, err := st.db.Exec(`INSERT INTO routing_user_prefs(user_id,policy_id,enabled,updated_at) VALUES(?,?,?,1)`, pref.uid, id, pref.on); err != nil {
				t.Fatal(err)
			}
		}
	}
	counts, err := st.RoutingAdoptionCounts(context.Background(), true)
	if err != nil || len(counts) != len(want) {
		t.Fatalf("counts=%v err=%v", counts, err)
	}
	for id, count := range want {
		if got, exists := counts[id]; !exists || got != count {
			t.Fatalf("policy %d: got %d, want %d", id, got, count)
		}
	}
	off, err := st.RoutingAdoptionCounts(context.Background(), false)
	if err != nil || len(off) != 0 {
		t.Fatalf("overlay off: counts=%v err=%v", off, err)
	}
}
