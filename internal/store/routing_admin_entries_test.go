package store

import (
	"strings"
	"testing"

	"qingzhou/internal/routing"
)

func TestTypedPolicyKeepsOrderAndProtectsSharedContent(t *testing.T) {
	st := openUnmigrated(t)
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	uid, err := st.CreateUser(NewUser{Username: "typed-route", PasswordHash: "x"})
	if err != nil {
		t.Fatal(err)
	}
	entries := []routing.AdminEntry{
		{Type: "domain", Value: "one.example", Action: "block"},
		{Type: "domain_suffix", Value: "example"},
		{Type: "ip", Value: "192.0.2.1", Action: "direct"},
	}
	id, v, err := st.CreateRoutingPolicy(RoutingWrite{Name: "typed", Entries: &entries, Action: "proxy", UserControl: "locked_on"})
	if err != nil {
		t.Fatal(err)
	}
	text := "DOMAIN,later.example"
	next, v, err := st.CreateRoutingPolicy(RoutingWrite{Version: v, Name: "legacy", Text: &text, Action: "direct", UserControl: "locked_on"})
	if err != nil {
		t.Fatal(err)
	}
	bundle, err := st.RoutingBundle(uid)
	if err != nil || bundle == nil || len(bundle.Rules) != 4 {
		t.Fatalf("bundle=%+v err=%v", bundle, err)
	}
	for i, want := range []string{"block", "proxy", "direct", "direct"} {
		if bundle.Rules[i].Action != want {
			t.Fatalf("index %d has action %s", i, bundle.Rules[i].Action)
		}
	}
	if bundle.Rules[0].ID != id || bundle.Rules[2].ID != id || bundle.Rules[3].ID != next {
		t.Fatal("entry changed policy slot")
	}
	output := bundle.Compile(routing.Target{ClashProxy: "Proxy"})
	lines := strings.Join(output.Clash, "\n")
	if !strings.HasPrefix(lines, "DOMAIN,one.example,REJECT\nDOMAIN-SUFFIX,example,Proxy\nIP-CIDR,192.0.2.1/32,DIRECT") {
		t.Fatalf("actual renderer output not in priority order: %s", lines)
	}
	_, _, rows, _, _ := st.ListRoutingPolicies()
	setID := rows[0].RuleSetID
	exposed, err := st.UserRoutingEntries(uid, setID, 0, 50, "")
	if err != nil || len(exposed.Items) != 3 || exposed.Items[0].Action != "block" || exposed.Items[2].Type != "ip" {
		t.Fatalf("user paging lost typed metadata: %+v %v", exposed, err)
	}
	if _, err = st.HostedRuleSetFor(uid, setID); err == nil {
		t.Fatal("action-bearing set must not be served as headless data")
	}

	_, v, err = st.CreateRoutingPolicy(RoutingWrite{Version: v, RuleSetID: setID, Action: "direct", UserControl: "locked_on"})
	if err != nil {
		t.Fatal(err)
	}
	newEntries := []routing.AdminEntry{{Type: "domain", Value: "should-not-appear.example", Action: "block"}}
	if _, err = st.UpdateRoutingPolicy(id, RoutingWrite{Version: v, Entries: &newEntries}); err == nil {
		t.Fatal("shared set was overwritten")
	}
	still, err := st.GetRoutingRuleSet(setID)
	if err != nil || len(still.Entries) != 3 || still.Entries[0].Value != "one.example" {
		t.Fatalf("shared content %+v %v", still, err)
	}
}

func TestTypedPolicyPreviewUsesExplicitActionsWhenDefaultAIUnavailable(t *testing.T) {
	st := openUnmigrated(t)
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	uid, err := st.CreateUser(NewUser{Username: "typed-ai-preview", PasswordHash: "x"})
	if err != nil {
		t.Fatal(err)
	}
	rules := []routing.AdminEntry{{Type: "domain", Value: "inherit.example"}, {Type: "domain", Value: "explicit.example", Action: "block"}}
	legacy, version, err := st.CreateRoutingPolicy(RoutingWrite{Name: "mixed default AI", Action: "proxy", Entries: &rules, UserControl: "locked_on"})
	if err != nil {
		t.Fatal(err)
	}
	// Seed the pre-retirement action independently of the current write path.
	if _, err := st.db.Exec("UPDATE routing_policies SET action='ai' WHERE id=?", legacy); err != nil {
		t.Fatal(err)
	}
	fallback := "DOMAIN,inherit.example"
	_, _, err = st.CreateRoutingPolicy(RoutingWrite{Version: version, Name: "legacy proxy fallback", Action: "proxy", Text: &fallback, UserControl: "locked_on"})
	if err != nil {
		t.Fatal(err)
	}
	view, err := st.UserRoutingEffective(uid, "cn-direct", false)
	if err != nil || !view.Applies || len(view.Items) != 2 || view.Items[0].Status != "applied" || !strings.Contains(view.Items[0].Reason, "显式") || view.Items[1].Status != "applied" {
		t.Fatalf("preview suppresses valid entries or covers an ineligible row: %+v %v", view, err)
	}
	bundle, err := st.RoutingBundle(uid)
	if err != nil || bundle == nil {
		t.Fatalf("no effective rules: %+v %v", bundle, err)
	}
	out := bundle.Compile(routing.Target{ClashProxy: "Proxy", HasAI: false})
	if len(out.Clash) != 2 || out.Clash[0] != "DOMAIN,explicit.example,REJECT" || out.Clash[1] != "DOMAIN,inherit.example,Proxy" {
		t.Fatalf("effective renderer differs: %v", out.Clash)
	}
}

func TestPriorityPassRequiresExplicitLockedActionAndMatchesPreview(t *testing.T) {
	st := openUnmigrated(t)
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	uid, err := st.CreateUser(NewUser{Username: "priority-preview", PasswordHash: "x"})
	if err != nil {
		t.Fatal(err)
	}
	entry := routing.AdminEntry{Type: "domain", Value: "login.example", BeforeBlock: true}
	for _, action := range []string{"inherit", "block"} {
		entry.Action = action
		if _, err := routing.AdminDocument([]routing.AdminEntry{entry}); err == nil {
			t.Fatalf("unexpected priority action %s", action)
		}
	}
	entry.Action = "proxy"
	entries := []routing.AdminEntry{{Type: "domain_suffix", Value: "example", Action: "block"}, entry, {Type: "domain", Value: "direct.example", Action: "direct", BeforeBlock: true}}
	write := RoutingWrite{Name: "priority", Entries: &entries, Action: "block", UserControl: "optional_on"}
	if _, _, err := st.CreateRoutingPolicy(write); err == nil {
		t.Fatal("optional rule bypassed mandatory policies")
	}
	write.UserControl = "locked_on"
	id, version, err := st.CreateRoutingPolicy(write)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.UpdateRoutingPolicy(id, RoutingWrite{Version: version, UserControl: "optional_off"}); err == nil {
		t.Fatal("metadata edit retained invalid priority")
	}
	_, _, policies, _, err := st.ListRoutingPolicies()
	if err != nil || len(policies) != 1 {
		t.Fatal(err, policies)
	}
	setID := policies[0].RuleSetID
	if _, _, err := st.CreateRoutingPolicy(RoutingWrite{Version: version, RuleSetID: setID, UserControl: "optional_on", Action: "direct"}); err == nil {
		t.Fatal("reused set bypassed priority validation")
	}
	page, err := st.UserRoutingEntries(uid, setID, 0, 20, "")
	if err != nil || len(page.Items) != 3 || !page.Items[1].BeforeBlock || page.Items[0].BeforeBlock {
		t.Fatal(err, page)
	}
	view, err := st.UserRoutingEffective(uid, "cn-direct", false)
	if err != nil || len(view.Items) != 3 || !view.Items[0].BeforeBlock || view.Items[0].Action != "proxy" || view.Items[0].Match != "domain login.example" || !view.Items[1].BeforeBlock || view.Items[2].BeforeBlock {
		t.Fatal(err, view)
	}
	bundle, err := st.RoutingBundle(uid)
	if err != nil || len(bundle.Rules) != 3 {
		t.Fatal(err, bundle)
	}
	out := bundle.Compile(routing.Target{ClashProxy: "Proxy"})
	if out.ClashBeforeBlock != 2 || out.SingboxBeforeBlock != 2 || out.SurgeBeforeBlock != 2 || strings.Join(out.Clash, ";") != "DOMAIN,login.example,Proxy;DOMAIN,direct.example,DIRECT;DOMAIN-SUFFIX,example,REJECT" {
		t.Fatal(out)
	}
	if bundle.Rules[0].BeforeBlock {
		t.Fatal("render changed saved order")
	}
}
