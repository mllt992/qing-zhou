package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"qingzhou/internal/singbox"
)

func TestBracketedIPv6SNISavesAsBareAddress(t *testing.T) {
	a, st := newUserEditAPI(t)
	cert, key, err := singbox.GenerateSelfSignedCert("[2001:db8::1]", 30)
	if err != nil {
		t.Fatal(err)
	}
	w := postJSON(t, a.handleAdminSaveCertTls, map[string]any{
		"name": "v6", "server_name": "[2001:db8::1]", "certificate": cert, "key": key,
	}, 0)
	if w.Code != http.StatusOK {
		t.Fatalf("save bracketed IPv6 SNI: %d %s", w.Code, w.Body.String())
	}
	list, err := st.ListSbTls()
	if err != nil || len(list) != 1 {
		t.Fatalf("tls profiles: %v %v", list, err)
	}
	if !strings.Contains(list[0].ServerJSON, `"server_name":"2001:db8::1"`) || strings.Contains(list[0].ServerJSON, "[2001:db8::1]") {
		t.Fatalf("stored server_name = %s", list[0].ServerJSON)
	}
	v4, v4key, err := singbox.GenerateSelfSignedCert("192.0.2.1", 30)
	if err != nil {
		t.Fatal(err)
	}
	w = postJSON(t, a.handleAdminSaveCertTls, map[string]any{
		"name": "v4", "server_name": "192.0.2.1", "certificate": v4, "key": v4key,
	}, 0)
	if w.Code != http.StatusOK {
		t.Fatalf("save IPv4 SNI: %d %s", w.Code, w.Body.String())
	}
}

func TestSubscriptionHostAcceptsBracketedIPv6(t *testing.T) {
	a, st := newUserEditAPI(t)
	w := putSettings(a, `{"node_host_override":" [2001:db8::1] "}`)
	if w.Code != http.StatusOK {
		t.Fatalf("settings: %d %s", w.Code, w.Body.String())
	}
	if got, _ := st.GetSetting("node_host_override"); got != "2001:db8::1" {
		t.Fatalf("node_host_override = %q", got)
	}
	body := `{"name":"edge","host":"192.0.2.1","host_v6":"[2001:db8::1]","domain_v6":"[2001:db8::2]"}`
	req := httptest.NewRequest(http.MethodPost, "/api/admin/servers", strings.NewReader(body))
	rec := httptest.NewRecorder()
	a.handleAdminCreateServer(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("create server: %d %s", rec.Code, rec.Body.String())
	}
	servers, err := st.ListServers()
	if err != nil || len(servers) != 1 {
		t.Fatalf("servers: %+v %v", servers, err)
	}
	sv := servers[0]
	if sv.HostV6 != "2001:db8::1" || sv.DomainV6 != "2001:db8::2" {
		t.Fatalf("stored hosts v6=%q domain_v6=%q", sv.HostV6, sv.DomainV6)
	}
	if sv.ClientHostV6() != "2001:db8::2" {
		t.Fatalf("subscription v6 host = %q", sv.ClientHostV6())
	}
}
