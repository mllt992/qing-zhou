package store

import (
	"context"
	"testing"

	"qingzhou/internal/routing"
)

func TestRoutingAudienceIsolationAndOrder(t *testing.T) {
	st := openUnmigrated(t)
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	must(st.Migrate())
	user, err := st.CreateUser(NewUser{Username: "member", PasswordHash: "x"})
	must(err)
	other, err := st.CreateUser(NewUser{Username: "other", PasswordHash: "x"})
	must(err)
	group, err := st.CreateUserGroup(UserGroup{Name: "办公组"})
	must(err)
	must(st.SetUserGroups(user, []int64{group}))
	plan, err := st.CreatePackage(Package{Type: "plan", Name: "日常套餐", Enabled: true, DurationDays: 30, TrafficBytes: 100})
	must(err)
	// Two active buckets still match only once. Queued, expired, exhausted
	// and zero-quota balances do not grant an audience.
	_, err = st.db.Exec(`INSERT INTO user_plans(user_id,package_id,client_name,traffic_limit,used_down,expiry_at,status,created_at,updated_at)
 VALUES(?,?,'m1',100,0,0,'active',1,1),(?,?,'m2',100,0,0,'active',1,1),
 (?,?,'o1',100,0,0,'queued',1,1),(?,?,'o2',100,0,1,'active',1,1),
 (?,?,'o3',100,100,0,'active',1,1),(?,?,'o4',0,0,0,'active',1,1)`,
		user, plan, user, plan, other, plan, other, plan, other, plan, other, plan)
	must(err)
	var version int64
	create := func(name, control string, target *routing.Audience) int64 {
		t.Helper()
		text := name + ".example\n"
		id, v, err := st.CreateRoutingPolicy(RoutingWrite{Version: version, Name: name, Text: &text, Action: "proxy", UserControl: control, Audience: target})
		must(err)
		version = v
		return id
	}
	groupRule := create("group", "locked_on", &routing.Audience{Kind: "user_group", ID: group, Name: "forged"})
	planRule := create("plan", "optional_on", &routing.Audience{Kind: "package", ID: plan})
	global := create("all", "optional_on", nil)
	policies := func() []RoutingPolicyView { _, _, p, _, err := st.ListRoutingPolicies(); must(err); return p }
	p := policies()
	if len(p) != 3 || p[0].Audience.Name != "办公组" || p[1].Audience.Name != "日常套餐" || p[2].Audience.Kind != "all" {
		t.Fatal(p)
	}
	labels, err := st.RoutingAudienceOptions(context.Background())
	must(err)
	if len(labels) != 2 {
		t.Fatal(labels)
	}
	version, err = st.UpdateRoutingPolicy(planRule, RoutingWrite{Version: version, Action: "direct"})
	must(err)
	if policies()[1].Audience.ID != plan {
		t.Fatal("metadata update broadened scope")
	}
	for _, invalid := range []routing.Audience{{Kind: "unknown"}, {Kind: "all", ID: group}, {Kind: "package", ID: -1}, {Kind: "user_group", ID: 9876}} {
		if _, err := st.UpdateRoutingPolicy(planRule, RoutingWrite{Version: version, Audience: &invalid}); err == nil {
			t.Fatal(invalid)
		}
	}
	view, err := st.UserRouting(user)
	must(err)
	if len(view.AdminRules) != 3 || view.AdminRules[1].Audience.Name != "日常套餐" {
		t.Fatal(view.AdminRules)
	}
	text := "own.example"
	own, rev, err := st.CreateUserRoutingRule(user, UserRuleWrite{Version: view.Version, Name: "mine", Text: &text, Action: "direct"})
	must(err)
	effective, err := st.UserRoutingEffective(user, "cn-direct", false)
	must(err)
	if len(effective.Items) != 4 || effective.Items[0].PolicyID != groupRule || effective.Items[1].PolicyID != own || effective.Items[2].PolicyID != planRule || effective.Items[3].PolicyID != global || effective.Items[2].Audience.Name != "日常套餐" {
		t.Fatal(effective)
	}
	trace, err := st.RoutingTraceBundle(user)
	must(err)
	if trace == nil || len(trace.Rules) != 4 || trace.Rules[0].Audience.Name != "办公组" || trace.Rules[1].Audience != nil || trace.Rules[2].Audience.ID != plan {
		t.Fatal(trace)
	}
	outsider := func() {
		t.Helper()
		v, err := st.UserRouting(other)
		must(err)
		if len(v.AdminRules) != 1 || v.AdminRules[0].ID != global {
			t.Fatal(v.AdminRules)
		}
		if _, err := st.SetUserRoutingPref(other, planRule, true, v.Version); err == nil {
			t.Fatal("unauthorized pref")
		}
		if _, err := st.UserRoutingEntries(other, p[0].RuleSetID, 0, 20, ""); err == nil {
			t.Fatal("unauthorized entries")
		}
		if _, err := st.HostedRuleSetFor(other, p[1].RuleSetID); err == nil {
			t.Fatal("unauthorized hosted set")
		}
		b, err := st.RoutingBundle(other)
		must(err)
		if b == nil || len(b.Rules) != 1 || b.Rules[0].ID != global {
			t.Fatal(b)
		}
		e, err := st.UserRoutingEffective(other, "cn-direct", false)
		must(err)
		if len(e.Items) != 1 || e.Items[0].PolicyID != global {
			t.Fatal(e)
		}
	}
	outsider()
	counts := func(groupCount, planCount int64) {
		t.Helper()
		got, err := st.RoutingAdoptionCounts(context.Background(), true)
		must(err)
		if got[groupRule] != groupCount || got[planRule] != planCount || got[global] != 2 {
			t.Fatal(got)
		}
	}
	counts(1, 1)
	rev, err = st.SetUserRoutingPref(user, planRule, false, rev)
	must(err)
	counts(1, 0)
	must(st.SetUserGroups(user, nil))
	_, err = st.db.Exec("UPDATE user_plans SET used_down=traffic_limit WHERE user_id=?", user)
	must(err)
	counts(0, 0)
	if _, err := st.SetUserRoutingPref(user, planRule, true, rev); err == nil {
		t.Fatal("stale access")
	}
	_, err = st.db.Exec("UPDATE user_plans SET used_down=0 WHERE user_id=?", user)
	must(err)
	counts(0, 0)
	_, err = st.SetUserRoutingPref(user, planRule, true, rev)
	must(err)
	counts(0, 1)
	must(st.DeleteUserGroup(group))
	_, err = st.db.Exec("DELETE FROM packages WHERE id=?", plan)
	must(err)
	counts(0, 0)
	if stale := policies(); stale[0].Audience.Kind != "user_group" || stale[0].Audience.Name != "" || stale[1].Audience.Kind != "package" || stale[1].Audience.Name != "" {
		t.Fatal(stale)
	}
	outsider()
	if _, err := st.UpdateRoutingPolicy(groupRule, RoutingWrite{Version: version, Audience: &routing.Audience{Kind: "all"}}); err != nil {
		t.Fatal(err)
	}
	counts(2, 0)
}
