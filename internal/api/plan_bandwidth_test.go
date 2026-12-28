package api

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"qingzhou/internal/sbver"
	"qingzhou/internal/store"
)

func TestPlanBandwidthAndScopedSubscription(t *testing.T) {
	a, st, uid, _, sid := setupDisableSubAPI(t)
	line := func(pid int64) *store.Bucket {
		bs, err := st.ListBuckets(uid)
		if err != nil {
			t.Fatal(err)
		}
		for _, b := range bs {
			if b.Kind == "plan" && b.Status == "active" && (pid == 0 || b.PackageID == pid) {
				return b
			}
		}
		t.Fatal("missing active line")
		return nil
	}
	b := line(0)
	call := func(user int64, method, body string) int {
		r := httptest.NewRequest(method, "/", strings.NewReader(body))
		route := chi.NewRouteContext()
		route.URLParams.Add("id", itoa(b.ID))
		ctx := context.WithValue(r.Context(), ctxUserID, user)
		w := httptest.NewRecorder()
		a.handlePlanPreference(w, r.WithContext(context.WithValue(ctx, chi.RouteCtxKey, route)))
		return w.Code
	}
	if b.Rate() != (store.Bandwidth{}) {
		t.Fatal("not unlimited by default")
	}
	// User self-service bandwidth endpoint must be removed from the router
	// (either 404/405 or caught by the SPA HTML fallback, never a JSON API 200).
	{
		w := httptest.NewRecorder()
		a.Router().ServeHTTP(w, httptest.NewRequest("PUT", "/api/user/plans/"+itoa(b.ID)+"/bandwidth", strings.NewReader(`{"upload_mbps":1,"download_mbps":0}`)))
		ct := w.Header().Get("Content-Type")
		if w.Code != 404 && w.Code != 405 && !strings.Contains(ct, "text/html") {
			t.Fatalf("expected user bandwidth PUT disabled, got %d (%s)", w.Code, ct)
		}
	}
	if err := st.UpdatePlanPreference(uid, b.ID, &store.Bandwidth{Download: 10}, ""); err != store.ErrUserBandwidthDisabled {
		t.Fatalf("expected ErrUserBandwidthDisabled, got %v", err)
	}
	if got := call(uid, "PUT", `{"upload_mbps":1,"download_mbps":0}`); got != 405 {
		t.Fatalf("expected direct PUT rejected 405, got %d", got)
	}
	if err := st.SetNodeSingbox(sid, sbver.Info{Version: sbver.BandwidthVersion, HasV2RayAPI: true}); err != nil {
		t.Fatal(err)
	}
	p, err := st.GetPackage(b.PackageID)
	if err != nil {
		t.Fatal(err)
	}
	p.Upload, p.Download = 20, 80
	if err = st.UpdatePackage(*p); err != nil {
		t.Fatal(err)
	}
	if line(0).Rate() != p.Bandwidth {
		t.Fatal("user must follow admin package bandwidth")
	}
	// Legacy personal overrides stored in plan_identities must be ignored.
	if _, err := st.DB().Exec("UPDATE plan_identities SET upload_mbps=5,download_mbps=15 WHERE user_id=? AND package_id=?", uid, b.PackageID); err != nil {
		t.Fatal(err)
	}
	if r := line(0).Rate(); r != p.Bandwidth {
		t.Fatalf("legacy personal rate leaked: %+v != %+v", r, p.Bandwidth)
	}
	p.Download = 10
	if err = st.UpdatePackage(*p); err != nil {
		t.Fatal(err)
	}
	if line(0).Rate() != p.Bandwidth {
		t.Fatal("tightened admin limit ignored")
	}
	other, err := st.CreateUser(store.NewUser{Username: "other-plan-user", PasswordHash: "x"})
	if err != nil {
		t.Fatal(err)
	}
	if err = st.UpdatePlanPreference(other, b.ID, nil, "cross-token"); err != store.ErrBucketNotFound {
		t.Fatal("cross-account write", err)
	}
	if got := call(uid, "POST", ""); got != 200 {
		t.Fatalf("generate %d", got)
	}
	b = line(0)
	if b.PlanToken == "" {
		t.Fatal("missing token")
	}
	read := func(token string, want int) string {
		w := httptest.NewRecorder()
		a.Router().ServeHTTP(w, httptest.NewRequest("GET", "/sub/"+token+"?format=base64", nil))
		if w.Code != want {
			t.Fatalf("fetch %d != %d", w.Code, want)
		}
		if want != 200 {
			return ""
		}
		if !strings.Contains(w.Header().Get("Subscription-Userinfo"), "total="+itoa(b.TrafficLimit)+";") {
			t.Fatal(w.Header().Get("Subscription-Userinfo"))
		}
		raw, err := base64.StdEncoding.DecodeString(strings.TrimSpace(w.Body.String()))
		if err != nil {
			t.Fatal(err)
		}
		return string(raw)
	}
	scoped := read(b.PlanToken, 200)
	if !strings.Contains(scoped, "vless://") || strings.Contains(scoped, b.ClientUUID) || !strings.Contains(scoped, "trojan://") {
		t.Fatal("bad scoped links")
	}
	uAfterPlanReset, _ := st.UserByID(uid)
	if uAfterPlanReset == nil || uAfterPlanReset.SubToken.String == "DISABLE_TOKEN" || read("DISABLE_TOKEN", 404) != "" {
		t.Fatal("aggregate address was not rotated by the plan reset")
	}
	if !strings.Contains(read(uAfterPlanReset.SubToken.String, 200), b.ClientUUID) {
		t.Fatal("aggregate changed")
	}
	byTag, err := st.BuildUsersByTag(time.Now().Unix())
	if err != nil {
		t.Fatal(err)
	}
	if len(byTag["v-in"]) != 2 {
		t.Fatal("expected scoped + aggregate")
	}
	for _, u := range byTag["v-in"] {
		if u.Limit.Group != b.ClientName || u.Limit.Download != 10 || u.Limit.Upload != 20 {
			t.Fatalf("wrong rate %+v", u.Limit)
		}
		if u.UUID != b.ClientUUID && !strings.Contains(scoped, u.UUID) {
			t.Fatal("mismatched wire credential")
		}
	}
	config, err := st.BuildSingboxConfigForServer(sid, "", "127.0.0.1:10085", byTag)
	if err != nil || !json.Valid(config) || !strings.Contains(string(config), "qz_bandwidth") {
		t.Fatal("config", err)
	}
	if _, err = st.BuildSingboxConfigForServer(sid, "", "", byTag); err == nil {
		t.Fatal("silent bypass without stats")
	}
	if got := call(uid, "POST", ""); got != 200 {
		t.Fatal(got)
	}
	read(b.PlanToken, 404)
	// A second product can share this exact inbound without exposing
	// either the aggregate credential or nodes outside the line.
	groups, err := st.PlanGroupIDs(p.ID)
	if err != nil {
		t.Fatal(err)
	}
	alt := *p
	alt.Name = "second"
	alt.DurationDays = 60
	alt.Bandwidth = store.Bandwidth{Upload: 9}
	alt.ID, err = st.CreatePackage(alt)
	if err != nil {
		t.Fatal(err)
	}
	if err = st.SetPlanGroups(alt.ID, groups); err != nil {
		t.Fatal(err)
	}
	if _, err = st.Purchase(uid, &alt, "", nil); err != nil {
		t.Fatal(err)
	}
	second := line(alt.ID)
	if err = st.UpdatePlanPreference(uid, second.ID, nil, "another-line"); err != nil {
		t.Fatal(err)
	}
	group2, err := st.CreateGroup(store.NodeGroup{Name: "only second"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = st.CreateNode(store.Node{Type: "external", Name: "extra", Protocol: "trojan", ShareLink: "trojan://extra@192.0.2.3:443#extra", Enabled: true, GroupIDs: []int64{group2}}); err != nil {
		t.Fatal(err)
	}
	if err = st.SetPlanGroups(alt.ID, append(groups, group2)); err != nil {
		t.Fatal(err)
	}
	altLinks := read("another-line", 200)
	if !strings.Contains(altLinks, "192.0.2.3") {
		t.Fatal("missing second plan node")
	}
	byTag, err = st.BuildUsersByTag(time.Now().Unix())
	if err != nil || len(byTag["v-in"]) != 3 {
		t.Fatal("shared upstream identities", err)
	}
	charged := false
	for _, u := range byTag["v-in"] {
		if !strings.Contains(altLinks, u.UUID) {
			continue
		}
		if strings.Contains(scoped, u.UUID) || u.Limit.Group != second.ClientName || u.Limit.Upload != 9 || u.Limit.Download != 0 {
			t.Fatal("crossed limits")
		}
		if err = st.AddBucketUsage(u.Name, 11, 23); err != nil {
			t.Fatal(err)
		}
		charged = true
	}
	if !charged || line(alt.ID).Used() != 34 || line(p.ID).Used() != 0 {
		t.Fatal("wrong scoped debit")
	}
	fresh := line(p.ID)
	if read(fresh.PlanToken, 200) != scoped {
		t.Fatal("URL rotation changed credentials")
	}
	if _, err = st.DB().Exec("UPDATE user_plans SET used_down=traffic_limit WHERE id=?", b.ID); err != nil {
		t.Fatal(err)
	}
	read(fresh.PlanToken, 404)
}
