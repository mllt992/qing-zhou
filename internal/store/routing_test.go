package store

import (
	"path/filepath"
	"testing"

	"qingzhou/internal/routing"
)

func TestRoutingMigrationIsEmptyAndIdempotent(t *testing.T) {
	st := openUnmigrated(t)
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	if n := scalar(t, st, `SELECT COUNT(*) FROM schema_migrations WHERE version=?`, "000021_routing_rules"); n != 1 {
		t.Fatalf("version rows %d", n)
	}
	for _, table := range []string{"routing_rule_sets", "routing_policies", "routing_user_prefs"} {
		if n := scalar(t, st, `SELECT COUNT(*) FROM `+table); n != 0 {
			t.Fatalf("%s has %d rows", table, n)
		}
	}
	version, overlay, items, stats, err := st.ListRoutingPolicies()
	if err != nil || version != 0 || !overlay || len(items) != 0 || stats.RuleSets != 0 {
		t.Fatalf("version=%d overlay=%v items=%d stats=%+v err=%v", version, overlay, len(items), stats, err)
	}
}

func TestRoutingPolicyOrderPrefsAndProxyIndependentBundle(t *testing.T) {
	st := openUnmigrated(t)
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	uid, err := st.CreateUser(NewUser{Username: "routee", PasswordHash: "x"})
	if err != nil {
		t.Fatal(err)
	}
	text := "locked.example\n"
	locked, version, err := st.CreateRoutingPolicy(RoutingWrite{
		Name: "锁定", Text: &text, Action: "direct", UserControl: "locked_on",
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
	if _, _, err := st.CreateRoutingPolicy(RoutingWrite{Version: version, Name: "锁定", Text: &text}); err == nil {
		t.Fatal("duplicate name accepted")
	} else if re, ok := err.(*RoutingError); !ok || re.Msg != "已有同名规则" {
		t.Fatalf("duplicate name: %v", err)
	}
	bundle, err := st.RoutingBundle(uid)
	if err != nil || bundle == nil || len(bundle.Rules) != 1 || bundle.Rules[0].ID != locked {
		t.Fatalf("bundle without pref: %+v %v", bundle, err)
	}
	if _, err := st.db.Exec(`INSERT INTO routing_user_prefs(user_id,policy_id,enabled,updated_at) VALUES(?,?,1,1)`, uid, optional); err != nil {
		t.Fatal(err)
	}
	bundle, err = st.RoutingBundle(uid)
	if err != nil || bundle == nil || len(bundle.Rules) != 2 || bundle.Rules[0].ID != locked || bundle.Rules[1].ID != optional {
		t.Fatalf("order %+v %v", bundle, err)
	}
	off, err := st.SaveRoutingSettings(RoutingSettingsPatch{Version: version, OverlayEnabled: boolPtr(false)})
	if err != nil || off.OverlayEnabled {
		t.Fatalf("disable %+v %v", off, err)
	}
	bundle, err = st.RoutingBundle(uid)
	if err != nil || bundle != nil {
		t.Fatalf("disabled overlay still applied: %+v %v", bundle, err)
	}
	if _, err := st.DeleteRoutingPolicy(locked, off.Version-1); err == nil {
		t.Fatal("stale version deleted")
	}
	if err := st.DeleteUser(uid); err != nil {
		t.Fatal(err)
	}
	if n := scalar(t, st, `SELECT COUNT(*) FROM routing_user_prefs WHERE user_id=?`, uid); n != 0 {
		t.Fatal("prefs survived user delete")
	}
}

func TestRoutingPresetEnableOnce(t *testing.T) {
	st := openUnmigrated(t)
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	id, version, err := st.EnableRoutingPreset("telegram", RoutingWrite{UserControl: "locked_on"})
	if err != nil || id == 0 {
		t.Fatal(err)
	}
	if _, _, err := st.EnableRoutingPreset("telegram", RoutingWrite{Version: version}); err == nil {
		t.Fatal("preset enabled twice")
	}
	if _, _, err := st.EnableRoutingPreset("cn-direct", RoutingWrite{Version: version}); err == nil {
		t.Fatal("cn direct preset enabled")
	}
	bundle, err := st.RoutingBundle(1)
	if err != nil || bundle == nil || bundle.Rules[0].Action != "proxy" {
		t.Fatalf("preset bundle %+v %v", bundle, err)
	}
	if _, ok := routing.PresetByKey("telegram"); !ok {
		t.Fatal("preset missing")
	}
}

func boolPtr(v bool) *bool { return &v }

func TestRoutingStoreOpen(t *testing.T) {
	st, err := Open(filepath.Join(t.TempDir(), "r.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
}
