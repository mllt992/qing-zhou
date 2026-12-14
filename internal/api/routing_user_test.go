package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"

	"qingzhou/internal/store"
)

func TestUserRoutingRouteIsNotMissing(t *testing.T) {
	a, _ := newResetSubAPI(t)
	req := httptest.NewRequest(http.MethodGet, "/api/user/routing", nil)
	w := httptest.NewRecorder()
	a.Router().ServeHTTP(w, req)
	if w.Code == http.StatusNotFound {
		t.Fatal("GET /api/user/routing is still 404 while capabilities.routing_rules is advertised")
	}
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("status %d %s", w.Code, w.Body.String())
	}
}

func TestUserToggleChangesSubscriptionAndLockHolds(t *testing.T) {
	a, st := newResetSubAPI(t)
	uid, err := st.CreateUser(store.NewUser{Username: "sub-user", PasswordHash: "x", SubToken: "USER_ROUTE"})
	if err != nil {
		t.Fatal(err)
	}
	lockedText := "locked.example\n"
	locked, version, err := st.CreateRoutingPolicy(store.RoutingWrite{
		Name: "锁定", Text: &lockedText, Action: "direct", UserControl: "locked_on",
	})
	if err != nil {
		t.Fatal(err)
	}
	optText := "choice.example\n"
	optional, _, err := st.CreateRoutingPolicy(store.RoutingWrite{
		Version: version, Name: "可选", Text: &optText, Action: "block", UserControl: "optional_off",
	})
	if err != nil {
		t.Fatal(err)
	}
	view, err := st.UserRouting(uid)
	if err != nil {
		t.Fatal(err)
	}
	ownText := "mine.example\n"
	body := `{"version":` + strconv.FormatInt(view.Version, 10) + `,"name":"我的","action":"direct","text":"mine.example"}`
	created := userJSON(t, a, uid, http.MethodPost, "/api/user/routing/rules", "", body, a.handleUserRoutingCreateRule)
	if created.Code != 200 || !strings.Contains(created.Body.String(), "mine.example") {
		t.Fatalf("create %d %s", created.Code, created.Body.String())
	}
	get := func(query string) string {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, "/sub/USER_ROUTE"+query, nil)
		w := httptest.NewRecorder()
		a.Router().ServeHTTP(w, r)
		if w.Code != 200 {
			t.Fatalf("%s %d %s", query, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	cn := get("?format=clash&profile=cn-direct")
	if !strings.Contains(cn, "DOMAIN-SUFFIX,locked.example,DIRECT") || !strings.Contains(cn, "DOMAIN-SUFFIX,mine.example,DIRECT") || strings.Contains(cn, "choice.example") {
		t.Fatalf("initial overlay:\n%s", cn)
	}
	allBefore := get("?format=clash&profile=proxy-all")
	view, err = st.UserRouting(uid)
	if err != nil {
		t.Fatal(err)
	}
	pref := userJSON(t, a, uid, http.MethodPut, "/api/user/routing/policies/"+strconv.FormatInt(optional, 10)+"/pref", strconv.FormatInt(optional, 10),
		`{"enabled":true,"version":`+strconv.FormatInt(view.Version, 10)+`}`, a.handleUserRoutingPref)
	if pref.Code != 200 {
		t.Fatalf("pref %d %s", pref.Code, pref.Body.String())
	}
	cn = get("?format=clash&profile=cn-direct")
	if !strings.Contains(cn, "DOMAIN-SUFFIX,choice.example,REJECT") {
		t.Fatalf("toggle did not reach the subscription:\n%s", cn)
	}
	lockIdx := strings.Index(cn, "locked.example")
	mineIdx := strings.Index(cn, "mine.example")
	choiceIdx := strings.Index(cn, "choice.example")
	if lockIdx < 0 || mineIdx < 0 || choiceIdx < 0 || !(lockIdx < mineIdx && mineIdx < choiceIdx) {
		t.Fatalf("order lock=%d mine=%d choice=%d", lockIdx, mineIdx, choiceIdx)
	}
	view, err = st.UserRouting(uid)
	if err != nil {
		t.Fatal(err)
	}
	denied := userJSON(t, a, uid, http.MethodPut, "/api/user/routing/policies/"+strconv.FormatInt(locked, 10)+"/pref", strconv.FormatInt(locked, 10),
		`{"enabled":false,"version":`+strconv.FormatInt(view.Version, 10)+`}`, a.handleUserRoutingPref)
	if denied.Code != http.StatusBadRequest || !strings.Contains(denied.Body.String(), "管理员设定") {
		t.Fatalf("lock %d %s", denied.Code, denied.Body.String())
	}
	if !strings.Contains(get("?format=clash&profile=cn-direct"), "DOMAIN-SUFFIX,locked.example,DIRECT") {
		t.Fatal("locked rule disappeared")
	}
	if allAfter := get("?format=clash&profile=proxy-all"); allAfter != allBefore || strings.Contains(allAfter, "mine.example") {
		t.Fatal("proxy-all changed")
	}
	eff := userJSON(t, a, uid, http.MethodGet, "/api/user/routing/effective?profile=proxy-all", "", "", a.handleUserRoutingEffective)
	if eff.Code != 200 || !strings.Contains(eff.Body.String(), "全部代理") || strings.Contains(eff.Body.String(), "mine.example") {
		t.Fatalf("effective %d %s", eff.Code, eff.Body.String())
	}
	_ = ownText
}

func userJSON(t *testing.T, a *API, uid int64, method, path, id, body string, h http.HandlerFunc) *httptest.ResponseRecorder {
	t.Helper()
	var reader *strings.Reader
	if body == "" {
		reader = strings.NewReader("")
	} else {
		reader = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, path, reader)
	if id != "" {
		rctx := chi.NewRouteContext()
		rctx.URLParams.Add("id", id)
		req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))
	}
	req = req.WithContext(context.WithValue(req.Context(), ctxUserID, uid))
	w := httptest.NewRecorder()
	h(w, req)
	return w
}
