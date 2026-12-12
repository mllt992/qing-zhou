package store

import (
	"strings"
	"testing"
)

func TestUserRoutingRulesPrefsAndLock(t *testing.T) {
	st := openUnmigrated(t)
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	uid, err := st.CreateUser(NewUser{Username: "owner", PasswordHash: "x"})
	if err != nil {
		t.Fatal(err)
	}
	other, err := st.CreateUser(NewUser{Username: "other", PasswordHash: "x"})
	if err != nil {
		t.Fatal(err)
	}
	lockedText := "locked.example\n"
	locked, version, err := st.CreateRoutingPolicy(RoutingWrite{
		Name: "锁定", Text: &lockedText, Action: "direct", UserControl: "locked_on",
	})
	if err != nil {
		t.Fatal(err)
	}
	optText := "optional.example\n"
	optional, version, err := st.CreateRoutingPolicy(RoutingWrite{
		Version: version, Name: "可选", Text: &optText, Action: "proxy", UserControl: "optional_off",
	})
	if err != nil {
		t.Fatal(err)
	}
	view, err := st.UserRouting(uid)
	if err != nil {
		t.Fatal(err)
	}
	if !view.Enabled || !view.Permissions.UserRules || view.Permissions.UserURLImport {
		t.Fatalf("permissions %+v enabled=%v", view.Permissions, view.Enabled)
	}
	if len(view.AdminRules) != 2 || view.AdminRules[0].ID != locked || view.AdminRules[0].Control != "locked" || !view.AdminRules[0].Enabled {
		t.Fatalf("locked row %+v", view.AdminRules)
	}
	if view.AdminRules[1].ID != optional || view.AdminRules[1].Control != "optional" || view.AdminRules[1].Enabled {
		t.Fatalf("optional default %+v", view.AdminRules[1])
	}

	ownText := "mine.example\n"
	own, userVersion, err := st.CreateUserRoutingRule(uid, UserRuleWrite{Version: view.Version, Name: "我的", Text: &ownText, Action: "direct"})
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := st.CreateUserRoutingRule(uid, UserRuleWrite{Version: view.Version, Name: "过期", Text: &ownText}); err == nil {
		t.Fatal("stale user version accepted")
	}
	if _, err := st.SetUserRoutingPref(uid, locked, true, userVersion); err == nil || !strings.Contains(err.Error(), "管理员设定") {
		t.Fatalf("locked pref: %v", err)
	}
	if _, err := st.db.Exec(`INSERT INTO routing_user_prefs(user_id,policy_id,enabled,updated_at) VALUES(?,?,0,1)`, uid, locked); err != nil {
		t.Fatal(err)
	}
	bundle, err := st.RoutingBundle(uid)
	if err != nil || bundle == nil || len(bundle.Rules) != 2 || bundle.Rules[0].ID != locked || bundle.Rules[1].ID != own {
		t.Fatalf("bundle %+v %v", bundle, err)
	}
	userVersion, err = st.SetUserRoutingPref(uid, optional, true, userVersion)
	if err != nil {
		t.Fatal(err)
	}
	bundle, err = st.RoutingBundle(uid)
	if err != nil || len(bundle.Rules) != 3 || bundle.Rules[0].ID != locked || bundle.Rules[1].ID != own || bundle.Rules[2].ID != optional {
		t.Fatalf("order %+v %v", bundle, err)
	}
	view, err = st.UserRouting(uid)
	if err != nil || view.Usage.RuleSets != 1 || len(view.MyRules) != 1 || view.MyRules[0].ID != own {
		t.Fatalf("view %+v %v", view, err)
	}
	entries, err := st.UserRoutingEntries(uid, view.MyRules[0].RuleSetID, 0, 10, "mine")
	if err != nil || entries.Total != 1 || entries.Items[0].Value != "mine.example" {
		t.Fatalf("entries %+v %v", entries, err)
	}
	if _, err := st.UserRoutingEntries(other, view.MyRules[0].RuleSetID, 0, 10, ""); err == nil {
		t.Fatal("other user read a private set")
	}
	adminSet := view.AdminRules[0].ID
	// Admin rule id is a policy id. Entries need the rule set. Look it up.
	var setID int64
	if err := st.db.QueryRow(`SELECT rule_set_id FROM routing_policies WHERE id=?`, adminSet).Scan(&setID); err != nil {
		t.Fatal(err)
	}
	if _, err := st.UserRoutingEntries(uid, setID, 0, 5, "locked"); err != nil {
		t.Fatal(err)
	}

	secondText := "second.example\n"
	second, userVersion, err := st.CreateUserRoutingRule(uid, UserRuleWrite{Version: userVersion, Name: "第二条", Text: &secondText, Action: "block"})
	if err != nil {
		t.Fatal(err)
	}
	userVersion, err = st.ReorderUserRoutingRules(uid, userVersion, []int64{second, own})
	if err != nil {
		t.Fatal(err)
	}
	bundle, err = st.RoutingBundle(uid)
	if err != nil || bundle.Rules[1].ID != second || bundle.Rules[2].ID != own {
		t.Fatalf("reordered %+v %v", bundle, err)
	}

	off := false
	if _, err := st.SaveRoutingSettings(RoutingSettingsPatch{Version: version, UserRulesEnabled: &off}); err != nil {
		t.Fatal(err)
	}
	bundle, err = st.RoutingBundle(uid)
	if err != nil || len(bundle.Rules) != 2 || bundle.Rules[0].ID != locked || bundle.Rules[1].ID != optional {
		t.Fatalf("paused user rules %+v %v", bundle, err)
	}
	if _, _, err := st.CreateUserRoutingRule(uid, UserRuleWrite{Version: userVersion, Name: "不行", Text: &secondText}); err == nil || !strings.Contains(err.Error(), "管理员已关闭自建规则") {
		t.Fatalf("create while paused: %v", err)
	}
	view, err = st.UserRouting(uid)
	if err != nil || view.Permissions.UserRules || len(view.MyRules) != 2 {
		t.Fatalf("rules should remain visible: %+v %v", view, err)
	}
	eff, err := st.UserRoutingEffective(uid, "proxy-all", false)
	if err != nil || eff.Applies || len(eff.Items) != 0 || !strings.Contains(eff.Note, "全部代理") {
		t.Fatalf("proxy-all %+v %v", eff, err)
	}
	eff, err = st.UserRoutingEffective(uid, "cn-direct", false)
	if err != nil {
		t.Fatal(err)
	}
	var paused bool
	for _, item := range eff.Items {
		if item.PolicyID == own && item.Status == "skipped" && strings.Contains(item.Reason, "关闭自建") {
			paused = true
		}
	}
	if !paused {
		t.Fatalf("effective %+v", eff.Items)
	}

	if err := st.DeleteUser(uid); err != nil {
		t.Fatal(err)
	}
	if n := scalar(t, st, `SELECT COUNT(*) FROM routing_policies WHERE owner_user_id=?`, uid); n != 0 {
		t.Fatal("user policies survived")
	}
	if n := scalar(t, st, `SELECT COUNT(*) FROM settings WHERE key=?`, routingUserRevKey(uid)); n != 0 {
		t.Fatal("user version survived")
	}
	_ = other
}

func TestUserRoutingCoveredAndDuplicate(t *testing.T) {
	st := openUnmigrated(t)
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	uid, err := st.CreateUser(NewUser{Username: "cover", PasswordHash: "x"})
	if err != nil {
		t.Fatal(err)
	}
	text := "same.example\n"
	if _, _, err := st.CreateRoutingPolicy(RoutingWrite{Name: "先", Text: &text, Action: "direct", UserControl: "locked_on"}); err != nil {
		t.Fatal(err)
	}
	view, err := st.UserRouting(uid)
	if err != nil {
		t.Fatal(err)
	}
	own, version, err := st.CreateUserRoutingRule(uid, UserRuleWrite{Version: view.Version, Name: "后", Text: &text, Action: "proxy"})
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := st.CreateUserRoutingRule(uid, UserRuleWrite{Version: version, Name: "再来", Text: &text, Action: "proxy"}); err == nil || !strings.Contains(err.Error(), "内容相同") {
		t.Fatalf("duplicate: %v", err)
	}
	eff, err := st.UserRoutingEffective(uid, "legacy", false)
	if err != nil {
		t.Fatal(err)
	}
	var covered bool
	for _, item := range eff.Items {
		if item.PolicyID == own {
			covered = item.Status == "skipped" && item.Reason == "被前面的规则覆盖"
		}
	}
	if !covered {
		t.Fatalf("effective %+v", eff.Items)
	}
}
