package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"qingzhou/internal/store"
)

func TestAdminTypedRoutingPolicyContract(t *testing.T) {
	a, st := newResetSubAPI(t)
	call := func(h http.HandlerFunc, method, body string, id int64) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, "/", strings.NewReader(body))
		if id > 0 {
			r = withURLParam(r, "id", strconv.FormatInt(id, 10))
		}
		w := httptest.NewRecorder()
		h(w, r)
		return w
	}
	creating := `{"version":0,"name":"typed","action":"proxy","user_control":"locked_on","entries":[{"type":"domain","value":"X.Example.","action":"block"},{"type":"domain_suffix","value":"example","action":"inherit"},{"type":"ip","value":"2001:db8::1","action":"direct"},{"type":"ip_cidr","value":"192.0.2.19/24","action":"proxy"},{"type":"domain_keyword","value":"demo"},{"type":"geoip","value":"US","action":"block"}]}`
	created := call(a.handleAdminRoutingCreatePolicy, http.MethodPost, creating, 0)
	if created.Code != 200 {
		t.Fatalf("create = %d: %s", created.Code, created.Body.String())
	}
	version, _, policies, _, err := st.ListRoutingPolicies()
	if err != nil || len(policies) != 1 {
		t.Fatalf("list %v: %v", policies, err)
	}
	setID := policies[0].RuleSetID
	w := call(a.handleAdminRoutingRuleSet, http.MethodGet, "", setID)
	var env struct{ Data store.RoutingRuleSetView }
	if err := json.Unmarshal(w.Body.Bytes(), &env); err != nil || w.Code != 200 || len(env.Data.Entries) != 6 {
		t.Fatalf("readback: %d %v %s", w.Code, err, w.Body.String())
	}
	entries := env.Data.Entries
	if entries[0].Value != "x.example" || entries[0].Action != "block" || entries[1].Action != "" || entries[2].Type != "ip" || entries[2].Value != "2001:db8::1" || entries[3].Value != "192.0.2.0/24" || entries[5].Value != "us" || env.Data.Text != "" {
		t.Fatalf("normalized detail: %+v", env.Data)
	}
	w = call(a.handleAdminRoutingEntries, http.MethodGet, "", setID)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"action":"block"`) || !strings.Contains(w.Body.String(), `"type":"ip"`) {
		t.Fatalf("paginated entries lose action/type: %d %s", w.Code, w.Body.String())
	}
	w = call(a.handleAdminRoutingUpdatePolicy, http.MethodPut, `{"version":`+strconv.FormatInt(version, 10)+`,"action":"direct"}`, policies[0].ID)
	if w.Code != 200 {
		t.Fatalf("metadata update: %d %s", w.Code, w.Body.String())
	}
	latest, err := st.GetRoutingRuleSet(setID)
	if err != nil || latest.SHA256 != env.Data.SHA256 {
		t.Fatalf("metadata update changed rule content: %v", err)
	}
	w = call(a.handleAdminRoutingUpdatePolicy, http.MethodPut, `{"version":`+strconv.FormatInt(version+1, 10)+`,"text":"legacy.example"}`, policies[0].ID)
	if w.Code != http.StatusConflict {
		t.Fatalf("legacy write should not erase actions: %d %s", w.Code, w.Body.String())
	}
	w = call(a.handleAdminRoutingCreatePolicy, http.MethodPost, `{"version":`+strconv.FormatInt(version+1, 10)+`,"name":"invalid region","entries":[{"type":"geoip","value":"zz","action":"proxy"}]}`, 0)
	if w.Code != http.StatusBadRequest || !strings.Contains(w.Body.String(), "地区暂不支持") {
		t.Fatalf("unsupported region: %d %s", w.Code, w.Body.String())
	}
}
