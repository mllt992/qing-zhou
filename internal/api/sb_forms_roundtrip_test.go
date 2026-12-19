package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"

	"qingzhou/internal/singbox"
	"qingzhou/internal/store"
)

// Every write goes through the handlers used by the panel. The generated config
// comes from a temporary database; no configuration is deployed and no host is dialled.
func TestSingboxFormsRoundTripToGeneratedConfig(t *testing.T) {
	a, st := newEgressAPI(t)
	const sni = "roundtrip.example.invalid"
	cert, key, err := singbox.GenerateSelfSignedCert(sni, 30)
	if err != nil {
		t.Fatal(err)
	}
	postID := func(h http.HandlerFunc, payload map[string]any) int64 {
		t.Helper()
		w := postJSON(t, h, payload, 0)
		if w.Code != http.StatusOK {
			t.Fatalf("save failed: status=%d", w.Code)
		}
		id, _ := decodeData(t, w)["id"].(float64)
		if id < 1 {
			t.Fatal("save did not return the record ID")
		}
		return int64(id)
	}
	certID := postID(a.handleAdminCertPaste, map[string]any{"name": "cert-fixture", "domain": sni, "certificate": cert, "key": key})
	tlsID := postID(a.handleAdminSaveCertTls, map[string]any{
		"name": "tls-fixture", "server_name": sni, "cert_id": certID, "insecure": false, "min_version": "1.2", "alpn": []string{"h2"},
	})
	egressID := postID(a.handleAdminSaveSbEgress, map[string]any{
		"name": "exit-fixture", "type": "http", "host": "192.0.2.10", "port": 8080, "udp_mode": "block", "connect_timeout_ms": 3000,
	})
	const tag = "form-roundtrip"
	inboundID := postID(a.handleAdminSaveSbInbound, map[string]any{
		"tag": tag, "type": "vless", "listen": "127.0.0.1", "listen_port": 18443,
		"enabled": true, "tls_id": tlsID, "egress_id": egressID, "options": `{"transport":{"type":"ws","path":"/initial"}}`,
	})
	// Change a base field, omitting options and associations like the editor does
	// for fields it did not touch.
	w := postJSON(t, a.handleAdminSaveSbInbound, map[string]any{"listen_port": 18444}, inboundID)
	if w.Code != http.StatusOK {
		t.Fatalf("edit failed: status=%d", w.Code)
	}
	saved, err := st.GetSbInbound(inboundID)
	if err != nil || saved == nil {
		t.Fatalf("saved inbound missing: %v", err)
	}
	if saved.ListenPort != 18444 || saved.TlsID != tlsID || saved.EgressID != egressID ||
		saved.Options != `{"transport":{"type":"ws","path":"/initial"}}` {
		t.Fatalf("edit lost saved fields: port=%d tls=%d egress=%d", saved.ListenPort, saved.TlsID, saved.EgressID)
	}

	cfg, err := st.BuildSingboxConfig(singbox.DefaultBaseConfig, "", map[string][]singbox.User{
		tag: {{Name: "synthetic-user", UUID: "11111111-1111-1111-1111-111111111111"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	var generated struct {
		Inbounds  []map[string]any `json:"inbounds"`
		Outbounds []map[string]any `json:"outbounds"`
		Route     struct {
			Rules []map[string]any `json:"rules"`
		} `json:"route"`
	}
	if err := json.Unmarshal(cfg, &generated); err != nil {
		t.Fatal(err)
	}
	find := func(items []map[string]any, name string) map[string]any {
		for _, row := range items {
			if row["tag"] == name {
				return row
			}
		}
		t.Fatalf("generated config is missing %q", name)
		return nil
	}
	ib := find(generated.Inbounds, tag)
	tlsBlock, _ := ib["tls"].(map[string]any)
	transport, _ := ib["transport"].(map[string]any)
	if ib["listen_port"] != float64(18444) || tlsBlock["server_name"] != sni || tlsBlock["min_version"] != "1.2" || transport["path"] != "/initial" {
		t.Fatal("generated inbound does not preserve saved port, transport and TLS")
	}
	exitTag := fmt.Sprintf("egress-%d", egressID)
	ob := find(generated.Outbounds, exitTag)
	if ob["server"] != "192.0.2.10" || ob["server_port"] != float64(8080) || ob["connect_timeout"] != "3000ms" {
		t.Fatal("generated egress does not match the stored address, port and timeout")
	}
	for _, rule := range generated.Route.Rules {
		if rule["outbound"] != exitTag {
			continue
		}
		switch in := rule["inbound"].(type) {
		case string:
			if in == tag {
				return
			}
		case []any:
			for _, name := range in {
				if name == tag {
					return
				}
			}
		}
	}
	t.Fatal("generated config is missing the inbound-to-egress route")
}

func TestAttachNewLandingKeepsAConcurrentExit(t *testing.T) {
	a, st := newEgressAPI(t)
	remote, err := st.CreateServer(store.Server{Name: "landing-fixture-server", Host: "192.0.2.20", Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	create := func(tag string, port int, enabled bool, serverID int64) int64 {
		t.Helper()
		id, err := st.SaveSbInbound(&store.SbInbound{ServerID: serverID, Type: "vless", Tag: tag, Listen: "127.0.0.1", ListenPort: port, Enabled: enabled})
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	source := create("source-fixture", 14441, true, 0)
	landing := create("landing-fixture", 14442, true, remote)
	alternate := create("alternate-fixture", 14443, true, remote)
	disabled := create("disabled-fixture", 14444, false, remote)

	attach := func(target int64, code int) {
		t.Helper()
		w := postJSON(t, a.handleAdminAttachSbInboundLanding, map[string]any{"upstream_inbound_id": target}, source)
		if w.Code != code {
			t.Fatalf("attach returned %d, want %d: %s", w.Code, code, w.Body.String())
		}
	}

	attach(disabled, http.StatusConflict)
	attach(landing, http.StatusOK)
	attach(alternate, http.StatusConflict)
	row, err := st.GetSbInbound(source)
	if err != nil || row == nil || row.UpstreamInboundID != landing || !row.Enabled {
		t.Fatalf("stale write changed the active link: row=%v err=%v", row, err)
	}
}
