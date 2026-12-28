package api

import (
	"context"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"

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

// Resetting either the aggregate address or one plan's exclusive address must
// revoke every subscription URL belonging to the account, not just the selected
// scope. Node credentials stay untouched until the separate credential reset.
func TestResetSubscriptionRevokesAllAccountAddresses(t *testing.T) {
	a, st, uid, _, _ := setupDisableSubAPI(t)
	bs, _ := st.ListBuckets(uid)
	var bid int64
	for _, b := range bs {
		if b.Kind == "plan" && b.Status == "active" {
			bid = b.ID
		}
	}
	if bid == 0 {
		t.Fatal("missing active plan")
	}
	if err := st.UpdatePlanPreference(uid, bid, nil, "p_old_exclusive"); err != nil {
		t.Fatal(err)
	}
	get := func(token string) int {
		w := httptest.NewRecorder()
		a.Router().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/sub/"+token+"?format=base64", nil))
		return w.Code
	}
	if got := get("p_old_exclusive"); got != http.StatusOK {
		t.Fatalf("old exclusive address baseline = %d", got)
	}
	if w := post(a, uid, "/api/user/reset-sub", a.handleResetSub); w.Code != http.StatusOK {
		t.Fatalf("reset-sub = %d %s", w.Code, w.Body.String())
	}
	u, _ := st.UserByID(uid)
	newAgg := u.SubToken.String
	if newAgg == "" || newAgg == "DISABLE_TOKEN" {
		t.Fatalf("aggregate token did not rotate: %q", newAgg)
	}
	if get("DISABLE_TOKEN") != http.StatusNotFound || get("p_old_exclusive") != http.StatusNotFound || get(newAgg) != http.StatusOK {
		t.Fatalf("aggregate reset left an old address usable: aggOld=%d planOld=%d aggNew=%d", get("DISABLE_TOKEN"), get("p_old_exclusive"), get(newAgg))
	}

	// Now reset through the plan-exclusive scope. It keeps the newly minted
	// exclusive token and must also invalidate the aggregate address while
	// clearing other plan addresses.
	gs, _ := st.ListGroups()
	secondPkgID, err := st.CreatePackage(store.Package{Type: "plan", Name: "P2", PricePoints: 10, TrafficBytes: 100 << 30, DurationDays: 30, Stock: -1, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SetPlanGroups(secondPkgID, []int64{gs[0].ID}); err != nil {
		t.Fatal(err)
	}
	secondPkg, _ := st.GetPackage(secondPkgID)
	if _, err := st.Purchase(uid, secondPkg, "", nil); err != nil {
		t.Fatal(err)
	}
	bs, _ = st.ListBuckets(uid)
	var secondBID int64
	for _, b := range bs {
		if b.Kind == "plan" && b.PackageID == secondPkgID {
			secondBID = b.ID
		}
	}
	if err := st.UpdatePlanPreference(uid, secondBID, nil, "p_other_plan"); err != nil {
		t.Fatal(err)
	}
	if got := get("p_other_plan"); got != http.StatusOK {
		t.Fatalf("other plan address baseline = %d", got)
	}
	req := httptest.NewRequest(http.MethodPost, "/", nil)
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("id", strconv.FormatInt(bid, 10))
	req = req.WithContext(context.WithValue(context.WithValue(req.Context(), ctxUserID, uid), chi.RouteCtxKey, rctx))
	w := httptest.NewRecorder()
	a.handlePlanPreference(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("reset plan address = %d %s", w.Code, w.Body.String())
	}
	bs, _ = st.ListBuckets(uid)
	var newPlan string
	for _, b := range bs {
		if b.ID == bid {
			newPlan = b.PlanToken
		}
	}
	u, _ = st.UserByID(uid)
	newAgg2 := u.SubToken.String
	if newPlan == "" || newPlan == "p_other_plan" || newAgg2 == newAgg {
		t.Fatalf("tokens did not rotate: plan=%q agg_changed=%v", newPlan, newAgg2 != newAgg)
	}
	for _, old := range []string{newAgg, "p_old_exclusive", "p_other_plan"} {
		if got := get(old); got != http.StatusNotFound {
			t.Errorf("old address %q still resolves: status=%d", old, got)
		}
	}
	if get(newAgg2) != http.StatusOK || get(newPlan) != http.StatusOK {
		t.Fatalf("new addresses unusable: agg=%d plan=%d", get(newAgg2), get(newPlan))
	}
}
