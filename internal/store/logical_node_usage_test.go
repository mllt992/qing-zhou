package store

import (
	"context"
	"testing"
	"time"
)

func TestLogicalNodeUsageUsesOnlyObservedDirectRouteIdentity(t *testing.T) {
	st, uid := trafficLedgerUser(t)
	nodeID, err := st.CreateNode(Node{Type: "self_built", Name: "Route"})
	if err != nil {
		t.Fatal(err)
	}
	from := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	name := routeIdentityName("qz_ledger_user", nodeID)
	poll := NewTrafficPoll(1, map[string]UsageDelta{name: {Up: 7, Down: 13}, "qz_ledger_user": {Up: 33}})
	poll.ObservedAt = from.Unix()
	if _, err = st.RecordTrafficPoll(poll); err != nil {
		t.Fatal(err)
	}
	for i, fixture := range []struct{ scope, name, quality string }{
		{"direct_user", name + "junk", "observed"},
		{"direct_user", "legacy~qzr9223372036854775808", "observed"},
		{"relay_user", name, "observed"},
		{"direct_user", name, "baseline"},
		{"historical_user", name, "observed"},
	} {
		_, err = st.db.Exec(`INSERT INTO traffic_observations(poll_id,counter_name,server_id,ts,source_kind,user_id,up,down,quality)
			VALUES(?,?,?,?,?,?,?,?,?)`, i, fixture.name, 1, from.Unix(), fixture.scope, uid, 100, 100, fixture.quality)
		if err != nil {
			t.Fatal(err)
		}
	}
	r, err := st.LogicalNodeUsage(context.Background(), from, from.AddDate(0, 0, 2), []int64{uid})
	if err != nil {
		t.Fatal(err)
	}
	if len(r.Nodes) != 1 || r.Nodes[0] != (LogicalNodeUsageRow{ID: nodeID, Name: "Route", Up: 7, Down: 13}) ||
		len(r.Days) != 1 || r.Days[0] != (UsageDay{Date: "2026-12-01", Up: 7, Down: 13}) ||
		r.UnmappedSamples != 3 || r.CoverageFirst != "2026-12-01" || r.CoverageLast != "2026-12-01" {
		t.Fatalf("unexpected node subset: %+v", r)
	}
	r, err = st.LogicalNodeUsage(context.Background(), from, from.AddDate(0, 0, 1), []int64{uid + 10})
	if err != nil || len(r.Nodes) != 0 || len(r.Days) != 0 || r.UnmappedSamples != 0 {
		t.Fatalf("unexpected cross-user data: %+v %v", r, err)
	}
}
