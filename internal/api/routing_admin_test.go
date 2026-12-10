package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"qingzhou/internal/store"
)

func TestSubscriptionOverlaySkipsProxyAllAndLegacyWithoutRules(t *testing.T) {
	a, st := newResetSubAPI(t)
	if _, err := st.CreateUser(store.NewUser{Username: "sub-route", PasswordHash: "x", SubToken: "ROUTE_TOKEN"}); err != nil {
		t.Fatal(err)
	}
	get := func(query string) string {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, "/sub/ROUTE_TOKEN"+query, nil)
		w := httptest.NewRecorder()
		a.Router().ServeHTTP(w, r)
		if w.Code != http.StatusOK {
			t.Fatalf("GET %s = %d %s", query, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	legacyBefore := get("?format=clash")
	cnBefore := get("?format=clash&profile=cn-direct")
	allBefore := get("?format=clash&profile=proxy-all")
	singBefore := get("?format=singbox")

	text := "openai.com\n"
	if _, _, err := st.CreateRoutingPolicy(store.RoutingWrite{
		Name: "OpenAI", Text: &text, Action: "direct", UserControl: "locked_on",
	}); err != nil {
		t.Fatal(err)
	}
	legacyAfter := get("?format=clash")
	cnAfter := get("?format=clash&profile=cn-direct")
	allAfter := get("?format=clash&profile=proxy-all")
	singAfter := get("?format=singbox")
	if legacyBefore == legacyAfter || !strings.Contains(legacyAfter, "DOMAIN-SUFFIX,openai.com,DIRECT") {
		t.Fatal("legacy subscription did not pick up the rule")
	}
	if !strings.Contains(cnAfter, "DOMAIN-SUFFIX,openai.com,DIRECT") || !strings.Contains(cnAfter, "GEOSITE,CN,DIRECT") {
		t.Fatal("cn-direct lost the overlay or the built-in CN rule")
	}
	if cnBefore == cnAfter {
		t.Fatal("cn-direct did not change")
	}
	if allBefore != allAfter || strings.Contains(allAfter, "openai.com") {
		t.Fatal("proxy-all changed or included the overlay")
	}
	if singBefore == singAfter || !strings.Contains(singAfter, "openai.com") {
		t.Fatal("sing-box overlay missing")
	}
	if strings.Contains(singAfter, `"geosite"`) && strings.Contains(singAfter, "openai") {
		t.Fatal("sing-box used a removed geosite field for a domain rule")
	}
}

func TestAdminRoutingParseAndVersionConflict(t *testing.T) {
	a, st := newResetSubAPI(t)
	req := httptest.NewRequest(http.MethodPost, "/api/admin/routing/parse", strings.NewReader(`{"text":"Example.COM\nnot a domain\n"}`))
	w := httptest.NewRecorder()
	a.handleAdminRoutingParse(w, req)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"accepted":1`) || !strings.Contains(w.Body.String(), "不是有效域名") {
		t.Fatalf("parse %d %s", w.Code, w.Body.String())
	}

	bad := httptest.NewRequest(http.MethodPost, "/api/admin/routing/policies", strings.NewReader(`{"version":0,"name":"空","text":"@@@\n"}`))
	bw := httptest.NewRecorder()
	a.handleAdminRoutingCreatePolicy(bw, bad)
	if bw.Code != http.StatusBadRequest || !strings.Contains(bw.Body.String(), `"issues"`) {
		t.Fatalf("reject %d %s", bw.Code, bw.Body.String())
	}

	okReq := httptest.NewRequest(http.MethodPost, "/api/admin/routing/policies", strings.NewReader(`{"version":0,"name":"公司","text":"corp.example","action":"direct","user_control":"locked_on"}`))
	ow := httptest.NewRecorder()
	a.handleAdminRoutingCreatePolicy(ow, okReq)
	if ow.Code != 200 {
		t.Fatalf("create %d %s", ow.Code, ow.Body.String())
	}
	stale := httptest.NewRequest(http.MethodPut, "/api/admin/routing/settings", strings.NewReader(`{"version":0,"overlay_enabled":false}`))
	sw := httptest.NewRecorder()
	a.handleAdminRoutingPutSettings(sw, stale)
	if sw.Code != http.StatusConflict {
		t.Fatalf("conflict %d %s", sw.Code, sw.Body.String())
	}
	_ = st
}
