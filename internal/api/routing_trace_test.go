package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"qingzhou/internal/routing"
	"qingzhou/internal/store"
	"qingzhou/internal/subconv"
)

func TestRoutingTraceAccountIsolationAndSource(t *testing.T) {
	a, st := newResetSubAPI(t)
	uid, err := st.CreateUser(store.NewUser{Username: "trace", PasswordHash: "x"})
	if err != nil {
		t.Fatal(err)
	}
	other, err := st.CreateUser(store.NewUser{Username: "another", PasswordHash: "x"})
	if err != nil {
		t.Fatal(err)
	}
	text := "DOMAIN-SUFFIX,example.org"
	id, _, err := st.CreateUserRoutingRule(uid, store.UserRuleWrite{Name: "personal", Action: "direct", Text: &text})
	if err != nil {
		t.Fatal(err)
	}
	test := func(path string, actor, target int64, code int, handler http.HandlerFunc) subconv.TraceResult {
		t.Helper()
		body := `{"user_id":` + itoa(target) + `,"domain":"docs.example.org","port":443,"network":"tcp","profile":"cn-direct"}`
		w := userJSON(t, a, actor, http.MethodPost, path, "", body, handler)
		if w.Code != code || strings.Contains(w.Body.String(), "https://") {
			t.Fatal(w.Code, w.Body.String())
		}
		var got struct{ Data subconv.TraceResult }
		if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		return got.Data
	}
	for _, got := range []subconv.TraceResult{
		test("/api/user/routing/trace", uid, 0, 200, a.handleUserRoutingTrace),
		test("/api/admin/routing/trace", other, uid, 200, a.handleAdminRoutingTrace),
	} {
		if got.PolicyID != id || got.Tier != "user" || got.Name != "personal" || got.Outbound != "direct" || !strings.Contains(got.Reason, "example.org") || len(got.Unresolved) == 0 {
			t.Fatal(got)
		}
	}
	test("/api/user/routing/trace", other, uid, 403, a.handleUserRoutingTrace)
	test("/api/admin/routing/trace", other, 9999999, 404, a.handleAdminRoutingTrace)
	if got := test("/api/user/routing/trace", other, 0, 200, a.handleUserRoutingTrace); got.PolicyID != 0 || got.Name == "personal" {
		t.Fatal(got)
	}
	group, err := st.CreateUserGroup(store.UserGroup{Name: "team"})
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SetUserGroups(uid, []int64{group}); err != nil {
		t.Fatal(err)
	}
	entries := []routing.AdminEntry{{Type: "domain", Value: "docs.example.org", Action: "proxy", BeforeBlock: true}}
	locked, _, err := st.CreateRoutingPolicy(store.RoutingWrite{
		Name: "scoped", Entries: &entries, Action: "proxy", UserControl: "locked_on",
		Audience: &routing.Audience{Kind: "user_group", ID: group},
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := test("/api/user/routing/trace", uid, 0, 200, a.handleUserRoutingTrace); got.PolicyID != locked || !got.BeforeBlock || got.Audience == nil || got.Audience.Name != "team" {
		t.Fatal(got)
	}
	if got := test("/api/user/routing/trace", other, 0, 200, a.handleUserRoutingTrace); got.PolicyID != 0 || got.Audience != nil {
		t.Fatal(got)
	}
}
