package api

import (
	"testing"
	"time"

	"qingzhou/internal/inboundhealth"
	"qingzhou/internal/store"
)

func TestLocalInboundHealthAlertsIndependentOfProbe(t *testing.T) {
	a, st := newUserEditAPI(t)
	now := time.Now()
	sampleLocal(t, st, 12)
	if _, err := st.InsertAlert(store.ServerAlert{ServerID: 0, Type: "high_cpu", Message: "host alert"}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.InsertAlert(store.ServerAlert{ServerID: 0, Type: store.AlertRestartLoop, Message: "restart"}); err != nil {
		t.Fatal(err)
	}
	fail1 := inboundhealth.Result{InboundID: 1, Status: inboundhealth.Failed, Message: "TLS", CheckedAt: now.Unix()}
	fail2 := inboundhealth.Result{InboundID: 2, Status: inboundhealth.Failed, Message: "TCP", CheckedAt: now.Unix()}
	samples := func(items ...inboundhealth.Result) {
		t.Helper()
		if err := a.recordInboundHealth(items, now); err != nil {
			t.Fatal(err)
		}
	}
	samples(fail1, fail2)
	samples(fail1, fail2)
	alerts, err := st.ListAlerts(true)
	if err != nil || len(alerts) != 4 {
		t.Fatal(alerts, err)
	}
	for _, a := range alerts {
		if a.Type == "inbound_health:1" && a.Hits != 2 {
			t.Fatal(a)
		}
	}
	if _, err := st.MarkAllAlertsRead(); err != nil {
		t.Fatal(err)
	}
	samples(fail1, inboundhealth.Result{InboundID: 2, Status: inboundhealth.Unknown})
	if count, err := st.UnreadAlertCount(); err != nil || count != 0 {
		t.Fatal(count, err)
	}
	if ok, err := st.IsAlertOpen(0, "inbound_health:2"); err != nil || !ok {
		t.Fatal("unknown cleared a failure", err)
	}
	samples(inboundhealth.Result{InboundID: 1, Status: inboundhealth.OK})
	for _, typ := range []string{"inbound_health:1", "inbound_health:2"} {
		if ok, err := st.IsAlertOpen(0, typ); err != nil || ok {
			t.Fatal(typ, ok, err)
		}
	}
	for _, typ := range []string{"high_cpu", store.AlertRestartLoop} {
		if ok, err := st.IsAlertOpen(0, typ); err != nil || !ok {
			t.Fatal(typ, ok, err)
		}
	}
	if view := a.localInboundHealth.view(now.Add(time.Hour), time.Minute); view["stale"] != true || len(view["items"].([]inboundhealth.Result)) != 0 {
		t.Fatal(view)
	}
	samples(fail1)
	if n, err := st.UnreadAlertCount(); err != nil || n != 1 {
		t.Fatal(n, err)
	}
}
