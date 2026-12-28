package api

import (
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"qingzhou/internal/store"
)

// A plan's exclusive subscription must carry every node kind it covers:
// legacy self-built nodes, routed logical nodes sharing the same entry inbound,
// and third-party external nodes. Its derived credentials must also be the ones
// present in the generated server configuration for the same plan.
func TestScopedSubscriptionCoversLegacyRoutedAndExternalNodes(t *testing.T) {
	a, st, uid, _, sid := setupDisableSubAPI(t)
	landing, err := st.SaveSbInbound(&store.SbInbound{ServerID: sid, Type: "vless", Tag: "land", Listen: "::", ListenPort: 9443, Options: "{}", Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	gs, _ := st.ListGroups()
	gid := gs[0].ID
	if _, err := st.CreateNode(store.Node{Type: "self_built", Name: "route-via", Protocol: "vless", InboundTag: "v-in", RouteUpstreamInboundID: landing, Enabled: true, GroupIDs: []int64{gid}}); err != nil {
		t.Fatal(err)
	}
	bs, _ := st.ListBuckets(uid)
	var bid int64
	for _, b := range bs {
		if b.Kind == "plan" && b.Status == "active" {
			bid = b.ID
		}
	}
	const token = "p_probe_routed"
	if err := st.UpdatePlanPreference(uid, bid, nil, token); err != nil {
		t.Fatal(err)
	}

	w := httptest.NewRecorder()
	a.Router().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/sub/"+token+"?format=base64", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("scoped subscription status=%d body=%s", w.Code, w.Body.String())
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimSpace(w.Body.String()))
	if err != nil {
		t.Fatal(err)
	}
	links := string(raw)
	if unescaped, err := url.QueryUnescape(links); err == nil {
		links = unescaped
	}
	for _, want := range []string{"香港 01", "route-via", "外链"} {
		if !strings.Contains(links, want) {
			t.Errorf("scoped base64 subscription is missing %q:\n%s", want, links)
		}
	}

	for _, format := range []string{"clash", "singbox"} {
		w := httptest.NewRecorder()
		a.Router().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/sub/"+token+"?format="+format, nil))
		body := w.Body.String()
		if w.Code != http.StatusOK || !strings.Contains(body, "route-via") || !strings.Contains(body, "香港") {
			t.Errorf("scoped %s subscription is missing nodes: status=%d body=%s", format, w.Code, body)
		}
	}

	byTag, err := st.BuildUsersByTag(time.Now().Unix())
	if err != nil {
		t.Fatal(err)
	}
	cfg, err := st.BuildSingboxConfigForServer(sid, "", "127.0.0.1:10085", byTag)
	if err != nil {
		t.Fatalf("config: %v", err)
	}
	scopedUsers := 0
	for _, u := range byTag["v-in"] {
		if !strings.Contains(u.Name, "~qzp") {
			continue
		}
		scopedUsers++
		if !strings.Contains(links, u.UUID) || !strings.Contains(string(cfg), u.UUID) {
			t.Errorf("scoped credential %s (%s) missing from links or server config", u.Name, u.UUID)
		}
	}
	if scopedUsers != 2 {
		t.Fatalf("want scoped credentials for legacy + routed nodes, got %d", scopedUsers)
	}
}
