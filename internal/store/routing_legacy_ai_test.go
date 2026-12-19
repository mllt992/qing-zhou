package store

import (
	"errors"
	"testing"

	"qingzhou/internal/routing"
)

func TestRetireLegacyAIRoutingWrites(t *testing.T) {
	st := openUnmigrated(t)
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	text := "DOMAIN,fixture.example"
	if _, _, err := st.CreateRoutingPolicy(RoutingWrite{Name: "blocked", Text: &text, Action: " AI "}); err == nil {
		t.Fatal("created AI policy")
	}
	id, ver, err := st.CreateRoutingPolicy(RoutingWrite{Name: "allowed", Text: &text})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.UpdateRoutingPolicy(id, RoutingWrite{Version: ver, Action: "ai"}); err == nil {
		t.Fatal("ordinary policy switched to AI")
	}
	if _, err := st.db.Exec("UPDATE routing_policies SET action='ai' WHERE id=?", id); err != nil {
		t.Fatal(err)
	}
	ver, err = st.UpdateRoutingPolicy(id, RoutingWrite{Version: ver, Name: "renamed"})
	if err != nil {
		t.Fatal(err)
	}
	var action string
	if err := st.db.QueryRow("SELECT action FROM routing_policies WHERE id=?", id).Scan(&action); err != nil || action != "ai" {
		t.Fatalf("legacy action mutated: %q %v", action, err)
	}
	ver, err = st.UpdateRoutingPolicy(id, RoutingWrite{Version: ver, Action: "ai"})
	if err != nil {
		t.Fatal(err)
	}
	ver, err = st.UpdateRoutingPolicy(id, RoutingWrite{Version: ver, Action: "block"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.UpdateRoutingPolicy(id, RoutingWrite{Version: ver, Action: "ai"}); err == nil {
		t.Fatal("AI was restored after explicit conversion")
	}
}

func TestRetireLegacyAIGroupMetadata(t *testing.T) {
	st := openUnmigrated(t)
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	legacy, err := st.CreateGroup(NodeGroup{Name: "old", IsAI: true, SortOrder: 15})
	if err != nil {
		t.Fatal(err)
	}
	id, err := st.CreateGroup(NodeGroup{Name: "normal"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.UpdateGroupMetadata(NodeGroup{ID: id, Name: "blocked", IsAI: true}, true); !errors.Is(err, ErrLegacyAIGroup) {
		t.Fatalf("ordinary group switched to AI: %v", err)
	}
	if got, err := st.UpdateGroupMetadata(NodeGroup{ID: legacy, Name: "old edited"}, false); err != nil || !got {
		t.Fatalf("legacy marker lost: %v %v", got, err)
	}
	groups, err := st.ListGroups()
	if err != nil || len(groups) != 2 || groups[0].Name != "normal" || groups[1].Name != "old edited" || groups[1].SortOrder != 15 || !groups[1].IsAI {
		t.Fatalf("unexpected groups: %+v %v", groups, err)
	}
}

func TestRetireLegacyAIUserWritesAndConfirmImport(t *testing.T) {
	st := openUnmigrated(t)
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	uid, err := st.CreateUser(NewUser{Username: "fixture-ai", PasswordHash: "x"})
	if err != nil {
		t.Fatal(err)
	}
	view, err := st.UserRouting(uid)
	if err != nil {
		t.Fatal(err)
	}
	text := "DOMAIN,user.example"
	if _, _, err := st.CreateUserRoutingRule(uid, UserRuleWrite{Version: view.Version, Name: "blocked", Text: &text, Action: "ai"}); err == nil {
		t.Fatal("user created AI policy")
	}
	parsed := routing.Parse("import.example", "plain")
	if parsed.Rejected {
		t.Fatal(parsed.RejectReason)
	}
	rule := RoutingImport{Name: "blocked import", Action: "ai", Format: "plain", SourceKind: "text", Document: parsed.Document}
	if _, _, err := st.ImportRoutingRule(rule); err == nil {
		t.Fatal("admin imported AI policy")
	}
	rule.UserID, rule.Version = uid, view.Version
	if _, _, err := st.ImportRoutingRule(rule); err == nil {
		t.Fatal("user imported AI policy")
	}
	id, ver, err := st.CreateUserRoutingRule(uid, UserRuleWrite{Version: view.Version, Name: "ordinary", Text: &text})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.UpdateUserRoutingRule(uid, id, UserRuleWrite{Version: ver, Action: "ai"}); err == nil {
		t.Fatal("user switched ordinary action to AI")
	}
	if _, err := st.db.Exec("UPDATE routing_policies SET action='ai' WHERE id=?", id); err != nil {
		t.Fatal(err)
	}
	if _, err := st.UpdateUserRoutingRule(uid, id, UserRuleWrite{Version: ver, Action: "ai", Name: "legacy edit"}); err != nil {
		t.Fatal(err)
	}
}
