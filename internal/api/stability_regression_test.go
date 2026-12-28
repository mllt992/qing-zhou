package api

import (
	"bytes"
	"context"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"

	"qingzhou/internal/store"
)

func TestLongRunningRequestMatcher(t *testing.T) {
	yes := []string{
		"/api/admin/certs/acme",
		"/api/admin/certs/12/renew",
		"/api/admin/certs/12/reissue",
		"/api/admin/sb/tls/acme",
		"/api/admin/setup/acme/install",
		"/mcp",
	}
	for _, p := range yes {
		r := httptest.NewRequest("POST", p, nil)
		if !isLongRunningRequest(r) {
			t.Fatalf("expected %s to be long-running", p)
		}
	}
	no := []string{
		"/api/admin/certs",
		"/api/admin/servers",
		"/api/user/plans",
	}
	for _, p := range no {
		r := httptest.NewRequest("POST", p, nil)
		if isLongRunningRequest(r) {
			t.Fatalf("expected %s NOT to be long-running", p)
		}
	}
	if isLongRunningRequest(httptest.NewRequest("GET", "/api/admin/certs/1/renew", nil)) {
		t.Fatal("GET must not be long-running")
	}
}

func TestCertDeleteChecksEgressAndCertServerIDsIncludesRelays(t *testing.T) {
	_, st, _, _, _ := setupDisableSubAPI(t)
	certID, err := st.SaveCert(&store.Cert{
		Name: "egress-ca", Domain: "proxy.example.com", Source: "upload",
		CertPEM: "CERT", KeyPEM: "KEY",
	})
	if err != nil {
		t.Fatal(err)
	}
	egID, err := st.SaveSbEgress(&store.SbEgress{
		Name: "eg1", Type: "https", Host: "203.0.113.10", Port: 443,
		TLSEnabled: true, TLSCertID: certID,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := st.DeleteCert(certID); err == nil || !strings.Contains(err.Error(), "出站") {
		t.Fatalf("expected DeleteCert blocked by egress, got %v", err)
	}
	svLand, err := st.CreateServer(store.Server{Name: "land", Host: "203.0.113.11", Port: 22, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	svRelay, err := st.CreateServer(store.Server{Name: "relay", Host: "203.0.113.12", Port: 22, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	landID, err := st.SaveSbInbound(&store.SbInbound{
		ServerID: svLand, Type: "vless", Tag: "land-eg", Listen: "::", ListenPort: 2443, EgressID: egID, Enabled: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.SaveSbInbound(&store.SbInbound{
		ServerID: svRelay, Type: "vless", Tag: "relay-eg", Listen: "::", ListenPort: 2444, UpstreamInboundID: landID, Enabled: true,
	}); err != nil {
		t.Fatal(err)
	}
	ids, err := st.CertServerIDs(certID)
	if err != nil {
		t.Fatal(err)
	}
	seen := map[int64]bool{}
	for _, id := range ids {
		seen[id] = true
	}
	if !seen[svLand] || !seen[svRelay] {
		t.Fatalf("expected both landing %d and relay %d in CertServerIDs, got %v", svLand, svRelay, ids)
	}
}

func TestDeleteGroupScrubsNodeSources(t *testing.T) {
	_, st, _, _, _ := setupDisableSubAPI(t)
	g1, err := st.CreateGroup(store.NodeGroup{Name: "drop-me"})
	if err != nil {
		t.Fatal(err)
	}
	g2, err := st.CreateGroup(store.NodeGroup{Name: "keep-me"})
	if err != nil {
		t.Fatal(err)
	}
	srcID, err := st.CreateSource(store.NodeSource{Name: "s", URL: "https://example.invalid/sub", Enabled: true, GroupIDs: []int64{g1, g2}})
	if err != nil {
		t.Fatal(err)
	}
	if err := st.DeleteGroup(g1); err != nil {
		t.Fatal(err)
	}
	src, err := st.GetSource(srcID)
	if err != nil || src == nil {
		t.Fatal(err)
	}
	if len(src.GroupIDs) != 1 || src.GroupIDs[0] != g2 {
		t.Fatalf("expected stale group %d scrubbed from source, got %v", g1, src.GroupIDs)
	}
}

func TestWelcomeGrantDoesNotBypassPaidPlanBandwidth(t *testing.T) {
	_, st, uid, _, _ := setupDisableSubAPI(t)
	// Give user an earlier-expiring welcome grant (package_id = -1).
	u, err := st.UserByID(uid)
	if err != nil || u == nil {
		t.Fatal(err)
	}
	if err := st.EnsureWelcomeBucket(uid, u.Username, 10<<30, time.Now().Unix()+86400); err != nil {
		t.Fatal(err)
	}
	bs, err := st.ListBuckets(uid)
	if err != nil {
		t.Fatal(err)
	}
	var pid int64
	for _, b := range bs {
		if b.Kind == "plan" && b.PackageID > 0 {
			pid = b.PackageID
			break
		}
	}
	p, err := st.GetPackage(pid)
	if err != nil || p == nil {
		t.Fatal(err)
	}
	p.Upload, p.Download = 15, 50
	if err := st.UpdatePackage(*p); err != nil {
		t.Fatal(err)
	}
	byTag, err := st.BuildUsersByTag(time.Now().Unix())
	if err != nil {
		t.Fatal(err)
	}
	users := byTag["v-in"]
	if len(users) == 0 {
		t.Fatal("expected user on v-in")
	}
	for _, usr := range users {
		if usr.Limit.Upload != 15 || usr.Limit.Download != 50 {
			t.Fatalf("welcome grant bypassed paid plan bandwidth: %+v", usr)
		}
	}
}

func TestAdminUpdateUserValidatesManualGrantBeforePasswordWrite(t *testing.T) {
	a, st, uid, _, _ := setupDisableSubAPI(t)
	before, err := st.UserByID(uid)
	if err != nil || before == nil {
		t.Fatal(err)
	}
	body := `{"password":"new-password-123","manual_enabled":true,"manual_traffic":0}`
	r := httptest.NewRequest("PUT", "/api/admin/users/"+itoa(uid), bytes.NewBufferString(body))
	route := chi.NewRouteContext()
	route.URLParams.Add("id", itoa(uid))
	r = r.WithContext(context.WithValue(r.Context(), chi.RouteCtxKey, route))
	w := httptest.NewRecorder()
	a.handleAdminUpdateUser(w, r)
	if w.Code != 400 {
		t.Fatalf("expected 400, got %d: %s", w.Code, w.Body.String())
	}
	after, err := st.UserByID(uid)
	if err != nil || after == nil {
		t.Fatal(err)
	}
	if after.PasswordHash != before.PasswordHash {
		t.Fatal("password was mutated despite manual grant validation failure")
	}
}
