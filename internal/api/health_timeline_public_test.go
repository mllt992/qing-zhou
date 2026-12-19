package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"qingzhou/internal/store"
)

func TestPublicTrafficTimelineRespectsEveryVisibilityGate(t *testing.T) {
	a, st := newNodeUpgradeAPI(t)
	sampleLocal(t, st, 20)
	add := func(name, host string, probe, visible, traffic bool) int64 {
		t.Helper()
		id, err := st.CreateServer(store.Server{Name: name, Host: host, ProbeEnabled: probe, Enabled: true})
		if err != nil {
			t.Fatal(err)
		}
		m, err := st.GetServer(id)
		if err != nil {
			t.Fatal(err)
		}
		m.PublicVisible, m.PublicShowTraffic = visible, traffic
		if err := st.UpdateServer(*m); err != nil {
			t.Fatal(err)
		}
		return id
	}
	id := add("公开亚洲", "192.0.2.1", true, true, true)
	add("私有机器", "192.0.2.2", true, false, true)
	hiddenTrafficID := add("不公开流量", "192.0.2.3", true, true, false)
	add("没有探针", "192.0.2.4", false, true, true)
	add("hidden-host.example.invalid", "hidden-host.example.invalid", true, true, true)
	now := time.Now().Unix()
	for i, at := range []int64{now - 180, now - 120} {
		if err := st.InsertMetrics(id, store.ServerMetrics{Ts: at, NetTotalsValid: true, NetRxTotal: int64(100 + i*99), NetTxTotal: int64(100 + i*35)}); err != nil {
			t.Fatal(err)
		}
	}
	if err := st.InsertMetrics(hiddenTrafficID, store.ServerMetrics{Ts: now - 8, NetRx: 888, NetTx: 777, CPUPercent: 40}); err != nil {
		t.Fatal(err)
	}
	checkLegacy := func(handler http.HandlerFunc, path string, metricsNested bool) {
		t.Helper()
		var body struct {
			Data struct {
				Servers []map[string]json.RawMessage `json:"servers"`
			} `json:"data"`
		}
		getJSON(t, handler, path, &body)
		checked := 0
		for _, row := range body.Data.Servers {
			var name string
			if err := json.Unmarshal(row["name"], &name); err != nil {
				t.Fatal(err)
			}
			if name != "公开亚洲" && name != "不公开流量" {
				continue
			}
			value := row
			if metricsNested {
				if err := json.Unmarshal(row["metrics"], &value); err != nil {
					t.Fatal(err)
				}
			}
			// Public CPU/status stay usable. Both directional speed fields
			// exist only for a machine that opts in to flow disclosure.
			wantFlow := name == "公开亚洲"
			_, hasUp := value["net_up"]
			_, hasDown := value["net_down"]
			if hasUp != wantFlow || hasDown != wantFlow {
				t.Fatalf("%s: %s net fields presence=(%t, %t), want %t", path, name, hasUp, hasDown, wantFlow)
			}
			if !metricsNested && len(value["cpu"]) == 0 {
				t.Fatalf("%s: CPU missing for %s", path, name)
			}
			checked++
		}
		if checked != 2 {
			t.Fatalf("%s: read %d of the two public machines", path, checked)
		}
	}
	checkLegacy(a.handleMonitorPublic, "/api/monitor/public", true)
	checkLegacy(a.handleMonitorPublicSparklines, "/api/monitor/public/sparklines", false)
	var overview struct {
		Data struct {
			Servers []struct {
				Name string     `json:"name"`
				CPU  []*float64 `json:"cpu_trend"`
			} `json:"servers"`
		} `json:"data"`
	}
	getJSON(t, a.handleMonitorPublic, "/api/monitor/public", &overview)
	for _, row := range overview.Data.Servers {
		if len(row.CPU) > 0 {
			t.Fatal("CPU trend returned while homepage cards are off")
		}
	}
	if err := st.SetSettingBool("homepage_server_cards", true); err != nil {
		t.Fatal(err)
	}
	overview.Data.Servers = nil
	getJSON(t, a.handleMonitorPublic, "/api/monitor/public", &overview)
	foundZero, foundGap, found40 := false, false, false
	for _, row := range overview.Data.Servers {
		if row.Name == "私有机器" || row.Name == "没有探针" {
			t.Fatalf("unexpected public machine: %q", row.Name)
		}
		if row.Name == "公开亚洲" {
			if len(row.CPU) != 30 {
				t.Fatalf("want 30 buckets, got %d", len(row.CPU))
			}
			for _, v := range row.CPU {
				foundZero = foundZero || v != nil && *v == 0
				foundGap = foundGap || v == nil
			}
		}
		if row.Name == "不公开流量" {
			for _, v := range row.CPU {
				found40 = found40 || v != nil && *v == 40
			}
		}
	}
	if !foundZero || !foundGap || !found40 {
		t.Fatalf("wrong CPU sample masking: zero=%t gap=%t measured=%t", foundZero, foundGap, found40)
	}

	for i, at := range []int64{now - 180, now - 120} {
		if err := st.InsertMetrics(hiddenTrafficID, store.ServerMetrics{Ts: at, NetTotalsValid: true, NetRxTotal: int64(100 + i*99), NetTxTotal: int64(100 + i*35)}); err != nil {
			t.Fatal(err)
		}
	}
	var userTimeline struct {
		Data store.HealthTimeline `json:"data"`
	}
	if err := st.SetSettingBool("homepage_machine_health", true); err != nil {
		t.Fatal(err)
	}
	getJSON(t, a.handleUserHealthTimeline, fmt.Sprintf("/api/user/health-timeline?from=%d&to=%d", now-3600, now), &userTimeline)
	masked := false
	for _, row := range userTimeline.Data.Machines {
		if row.Name != "不公开流量" {
			continue
		}
		masked = !row.Empty && len(row.Cells) > 0 && row.MaxBytes == 0
		for _, cell := range row.Cells {
			if cell.Known || cell.Bytes != 0 {
				t.Fatalf("user dashboard includes the hidden traffic: %+v", cell)
			}
		}
	}
	if !masked {
		t.Fatal("public status should remain visible without network volume")
	}

	url := fmt.Sprintf("/api/monitor/public/health-timeline?from=%d&to=%d", now-3600, now)
	request := func(path string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		a.handlePublicTrafficTimeline(w, httptest.NewRequest(http.MethodGet, path, nil))
		return w
	}
	if w := request(url); w.Code != http.StatusNotFound {
		t.Fatalf("default status = %d (%s)", w.Code, w.Body.String())
	}
	if err := st.SetSettingBool("homepage_network_monitor", true); err != nil {
		t.Fatal(err)
	}
	read := func() []string {
		t.Helper()
		w := request(url)
		if w.Code != http.StatusOK {
			t.Fatalf("timeline response = %d: %s", w.Code, w.Body.String())
		}
		bodyText := w.Body.String()
		for _, banned := range []string{`"server_id"`, `"local"`, `"host"`, "192.0.2.", "hidden-host.example.invalid"} {
			if strings.Contains(bodyText, banned) {
				t.Fatalf("exposed %q: %s", banned, bodyText)
			}
		}
		var payload struct {
			Data struct {
				Machines []struct {
					Key   string             `json:"key"`
					Name  string             `json:"name"`
					Empty bool               `json:"empty"`
					Cells []store.HealthCell `json:"cells"`
				} `json:"machines"`
			} `json:"data"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &payload); err != nil {
			t.Fatal(err)
		}
		var names []string
		for _, m := range payload.Data.Machines {
			if !strings.HasPrefix(m.Key, "node-") {
				t.Fatalf("expected opaque key, got %q", m.Key)
			}
			names = append(names, m.Name)
			if strings.HasPrefix(m.Name, "公开节点 ") && (!m.Empty || len(m.Cells) != 0) {
				t.Fatalf("unsampled machine received made-up data: %+v", m)
			}
			if m.Name == "公开亚洲" {
				if m.Empty || len(m.Cells) == 0 {
					t.Fatalf("sampled machine missing real points: %+v", m)
				}
				for _, cell := range m.Cells {
					if (cell.State == store.HealthGap || cell.State == store.HealthBridge) && cell.Known {
						t.Fatalf("gap/missing set as known: %+v", cell)
					}
				}
			}
		}
		return names
	}
	if names := read(); len(names) != 2 || !slices.Contains(names, "公开亚洲") {
		t.Fatalf("default after global opt-in = %v, want only permitted remotes", names)
	}
	setVisible(t, a, store.LocalNodeID, true)
	if names := read(); len(names) != 3 || !slices.Contains(names, store.LocalNodeName) {
		t.Fatalf("explicitly public panel = %v, want panel plus permitted remotes", names)
	}
	if err := a.setLocalHomeVisibility(localHomeHidden); err != nil {
		t.Fatal(err)
	}
	if names := read(); slices.Contains(names, store.LocalNodeName) {
		t.Fatalf("hidden panel exposed: %v", names)
	}
	if w := request(fmt.Sprintf("/api/monitor/public/health-timeline?from=%d&to=%d", now-31*86400, now)); w.Code != http.StatusBadRequest {
		t.Fatalf("overlong public request: status=%d", w.Code)
	}
}

func TestPublicMachineExpirySeparatesActiveFromExpired(t *testing.T) {
	a, st := newNodeUpgradeAPI(t)
	now := time.Now()
	for n, spec := range []struct {
		name   string
		expiry int64
	}{
		{"expired", now.Add(-time.Hour).Unix()},
		{"short", now.Add(time.Hour).Unix()},
		{"long", now.Add(49 * time.Hour).Unix()},
		{"unset", 0},
	} {
		if _, err := st.CreateServer(store.Server{Name: spec.name, Host: fmt.Sprintf("192.0.2.%d", n+1), Enabled: true, ProbeEnabled: true, PublicVisible: true, ExpiryDate: spec.expiry}); err != nil {
			t.Fatal(err)
		}
	}
	type expiryRow struct {
		Name    string `json:"name"`
		Days    *int   `json:"days_left"`
		Expired *bool  `json:"expired"`
	}
	var body struct {
		Data struct {
			Servers []expiryRow `json:"servers"`
		} `json:"data"`
	}
	getJSON(t, a.handleMonitorPublic, "/api/public/monitor/servers", &body)
	rows := map[string]expiryRow{}
	for _, row := range body.Data.Servers {
		rows[row.Name] = row
	}
	for name, want := range map[string]int{"expired": 0, "short": 1, "long": 3} {
		got := rows[name]
		if got.Days == nil || *got.Days != want || got.Expired == nil || *got.Expired != (name == "expired") {
			t.Fatalf("%s: incorrect expiry: %+v", name, got)
		}
	}
	if unset, ok := rows["unset"]; !ok || unset.Days != nil || unset.Expired != nil {
		t.Fatalf("unset expiry must not produce a status: %+v", unset)
	}
}
