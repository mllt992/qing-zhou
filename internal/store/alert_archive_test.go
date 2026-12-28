package store

import (
	"strings"
	"testing"
	"time"
)

func TestServerAlertArchiveEligibilityAndRollback(t *testing.T) {
	st := newAlertStore(t)
	now := time.Now()
	cutoff := alertArchiveCutoff(now)
	// Timestamp equality is still protected. A historical trigger time alone
	// is insufficient evidence of when a long-running fault cleared.
	for i, row := range []struct {
		kind                 string
		read, resolved, held bool
		recovery             int64
	}{
		{"offline", true, true, false, cutoff - 1},
		{"offline", true, true, false, cutoff},
		{"offline", true, true, false, cutoff + 1},
		{"offline", true, true, false, 0},
		{"offline", false, true, false, cutoff - 1},
		{"offline", false, false, false, 0},
		{"offline", true, false, false, cutoff - 1},
		{"offline", true, true, true, cutoff - 1},
		{AlertRestartLoop, true, true, false, cutoff - 1},
		{AlertRestartLoop, true, false, false, 0},
		{"custom", true, true, false, cutoff - 1},
	} {
		if _, err := st.db.Exec(`INSERT INTO server_alerts (server_id,type,message,ts,first_ts,hits,read,resolved,retained,resolved_at)
 VALUES (?,?,'legacy',?,?,12,?,?,?,?)`, i+1, row.kind, cutoff-100, cutoff-200, row.read, row.resolved, row.held, row.recovery); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := st.InsertAlert(ServerAlert{ServerID: 12, Type: "offline", Message: "extended", Ts: cutoff - 200}); err != nil {
		t.Fatal(err)
	}
	if err := st.ResolveAlert(12, "offline"); err != nil {
		t.Fatal(err)
	}
	if ts := scalar(t, st, "SELECT resolved_at FROM server_alerts WHERE server_id=12"); ts < now.Unix() {
		t.Fatal(ts)
	}
	if err := st.ResolveAlert(1, "offline"); err != nil {
		t.Fatal(err)
	}
	if n, err := st.AlertArchiveCandidates(now); err != nil || n != 1 {
		t.Fatal(n, err)
	}
	if _, err := st.db.Exec(`CREATE TRIGGER deny_archive BEFORE INSERT ON server_alert_archive BEGIN SELECT RAISE(ABORT,'archive failed'); END`); err != nil {
		t.Fatal(err)
	}
	if n, err := st.ArchiveServerAlerts(now); err == nil || n != 0 {
		t.Fatal(n, err)
	}
	if scalar(t, st, "SELECT COUNT(*) FROM server_alerts") != 12 || scalar(t, st, "SELECT COUNT(*) FROM server_alert_archive") != 0 {
		t.Fatal("partial archive")
	}
	if _, err := st.db.Exec("DROP TRIGGER deny_archive"); err != nil {
		t.Fatal(err)
	}
	if n, err := st.ArchiveServerAlerts(now); err != nil || n != 1 {
		t.Fatal(n, err)
	}
	if n, err := st.ArchiveServerAlerts(now); err != nil || n != 0 {
		t.Fatal(n, err)
	}
	if n, err := st.UnreadAlertCount(); err != nil || n != 2 {
		t.Fatal(n, err)
	}
	if open, err := st.IsAlertOpen(10, AlertRestartLoop); err != nil || !open {
		t.Fatal(open, err)
	}
	if scalar(t, st, "SELECT COUNT(*) FROM server_alert_archive WHERE server_id=1 AND hits=12 AND resolved_at=? AND archived_at=?", cutoff-1, now.Unix()) != 1 {
		t.Fatal("wrong archive")
	}
	if fresh, err := st.InsertAlert(ServerAlert{ServerID: 1, Type: "offline", Message: "back"}); err != nil || !fresh {
		t.Fatal(fresh, err)
	}
	if fresh, err := st.InsertAlert(ServerAlert{ServerID: 6, Type: "offline", Message: "merge"}); err != nil || fresh {
		t.Fatal(fresh, err)
	}
}

func TestServerAlertArchiveHistoryPlanAndBatch(t *testing.T) {
	st := newAlertStore(t)
	now := time.Now()
	_, err := st.db.Exec(`WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<10000)
 INSERT INTO server_alerts(server_id,type,message,ts,read,resolved,resolved_at)
 SELECT i,'high_cpu','same timestamp',1,1,1,CASE WHEN i%2=0 AND i>9700 THEN 1 ELSE 0 END FROM seq`)
	if err != nil {
		t.Fatal(err)
	}
	plan := func(query string, args ...any) string {
		t.Helper()
		rows, err := st.db.Query("EXPLAIN QUERY PLAN "+query, args...)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var result string
		for rows.Next() {
			var id, parent, unused int
			var detail string
			if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
				t.Fatal(err)
			}
			result += " " + detail
		}
		if err := rows.Err(); err != nil {
			t.Fatal(err)
		}
		return result
	}
	before := plan("SELECT " + alertCols + " FROM server_alerts NOT INDEXED ORDER BY ts DESC,id DESC LIMIT 26")
	after := plan(alertHistoryQuery(false), 26, 0)
	deep := plan(alertHistoryQuery(true), 1, 701, 1, 701, 26, 0)
	t.Logf("unindexed %s; indexed %s; deep %s", before, after, deep)
	if !strings.Contains(before, "TEMP B-TREE") {
		t.Fatal(before)
	}
	for _, p := range []string{after, deep} {
		if strings.Contains(p, "TEMP B-TREE") || !strings.Contains(p, "idx_alerts_history") || !strings.Contains(p, "idx_archive_history") {
			t.Fatal(p)
		}
	}
	first, err := st.ListAlertHistoryPage(0)
	if err != nil || len(first) != 26 {
		t.Fatal(err, len(first))
	}
	if n, err := st.ArchiveServerAlerts(now); err != nil || n != AlertArchiveBatch {
		t.Fatal(n, err)
	}
	if n, err := st.ArchiveServerAlerts(now); err != nil || n != 50 {
		t.Fatal(n, err)
	}
	if _, err := st.InsertAlert(ServerAlert{ServerID: 10001, Type: "offline", Message: "between pages", Ts: 2}); err != nil {
		t.Fatal(err)
	}
	second, err := st.AlertHistoryBefore(first[24].Ts, first[24].ID)
	if err != nil || len(second) != 26 {
		t.Fatal(err, len(second))
	}
	for i, a := range second {
		if a.ID != 9975-int64(i) || (a.ArchivedAt > 0) != (a.ID%2 == 0) {
			t.Fatalf("row %d: %+v", i, a)
		}
	}
}

func TestUpgradeFromPlanChangesPreservesHistory(t *testing.T) {
	st := openUnmigrated(t)
	chain := st.migrations()
	want := []string{
		"000037_plan_subscriptions_and_bandwidth", "000038_plan_changes",
		"000039_routing_audience", "000040_admin_access_and_write_audit", "000041_server_alert_archive",
	}
	for i, version := range want {
		if len(chain) <= 36+i || chain[36+i].version() != version {
			t.Fatalf("missing or reordered migration %s", version)
		}
	}
	if err := st.runMigrations(chain[:38]); err != nil {
		t.Fatal(err)
	}
	if _, err := st.db.Exec(`
		INSERT INTO routing_policies(rule_set_id,owner_type,action,tier,sort_order,created_at,updated_at)
		VALUES(1,'admin','direct','admin_locked',17,1,1);
		INSERT INTO mcp_audit_logs(tool_name,created_at) VALUES('historical_read',2);
		INSERT INTO server_alerts(server_id,type,message,ts,first_ts,hits,read,resolved)
		VALUES(1,'offline','old outage',3,3,1,1,1);`); err != nil {
		t.Fatal(err)
	}
	for pass := 1; pass <= 2; pass++ {
		if err := st.Migrate(); err != nil {
			t.Fatalf("pass %d: %v", pass, err)
		}
		if n, err := st.ArchiveServerAlerts(time.Now()); err != nil || n != 0 {
			t.Fatalf("archived %d events with unknown recovery date: %v", n, err)
		}
		for _, query := range []string{
			"SELECT COUNT(*) FROM routing_policies WHERE sort_order=17 AND audience_kind='all' AND audience_id=0",
			"SELECT COUNT(*) FROM mcp_audit_logs WHERE tool_name='historical_read' AND auth_kind='mcp'",
			"SELECT COUNT(*) FROM server_alerts WHERE message='old outage' AND resolved=1 AND resolved_at=0",
		} {
			if n := scalar(t, st, query); n != 1 {
				t.Fatalf("pass %d: %s returned %d", pass, query, n)
			}
		}
	}
}
