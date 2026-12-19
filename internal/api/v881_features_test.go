package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"

	"qingzhou/internal/store"
)

func withUserAndParam(req *http.Request, userID int64, role, paramKey, paramVal string) *http.Request {
	ctx := context.WithValue(req.Context(), ctxUserID, userID)
	if role != "" {
		ctx = context.WithValue(ctx, ctxRole, role)
	}
	if paramKey != "" {
		rc := chi.NewRouteContext()
		rc.URLParams.Add(paramKey, paramVal)
		ctx = context.WithValue(ctx, chi.RouteCtxKey, rc)
	}
	return req.WithContext(ctx)
}

func TestV881TicketsLifecycle(t *testing.T) {
	a, st := newUserEditAPI(t)
	uid1, err := st.CreateUser(store.NewUser{Username: "alice", Email: "alice@example.com", PasswordHash: "h", EmailVerified: true})
	if err != nil {
		t.Fatal(err)
	}
	uid2, err := st.CreateUser(store.NewUser{Username: "bob", Email: "bob@example.com", PasswordHash: "h", EmailVerified: true})
	if err != nil {
		t.Fatal(err)
	}
	admID, err := st.CreateUser(store.NewUser{Username: "admin", Email: "admin@example.com", PasswordHash: "h", EmailVerified: true})
	if err != nil {
		t.Fatal(err)
	}

	// User creates ticket
	w := httptest.NewRecorder()
	req := withUserAndParam(httptest.NewRequest(http.MethodPost, "/api/user/tickets",
		strings.NewReader(`{"subject":"节点延迟偏高","category":"node","priority":"high","body":"晚高峰延迟较高"}`)), uid1, "user", "", "")
	a.handleUserCreateTicket(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("create ticket failed: %d %s", w.Code, w.Body.String())
	}
	var created struct {
		Data struct {
			Ticket store.Ticket `json:"ticket"`
		} `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &created); err != nil {
		t.Fatal(err)
	}
	tid := created.Data.Ticket.ID
	if tid <= 0 || created.Data.Ticket.Status != "open" {
		t.Fatalf("unexpected ticket: %+v", created.Data.Ticket)
	}

	// Other user cannot read Alice's ticket
	w = httptest.NewRecorder()
	req = withUserAndParam(httptest.NewRequest(http.MethodGet, "/api/user/tickets/"+strconv.FormatInt(tid, 10), nil), uid2, "user", "id", strconv.FormatInt(tid, 10))
	a.handleUserGetTicket(w, req)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for other user, got %d", w.Code)
	}

	// Admin replies -> status becomes replied and creates in-app notification for Alice
	w = httptest.NewRecorder()
	req = withUserAndParam(httptest.NewRequest(http.MethodPost, "/api/admin/tickets/"+strconv.FormatInt(tid, 10)+"/reply",
		strings.NewReader(`{"body":"已切换线路，请重试"}`)), admID, "admin", "id", strconv.FormatInt(tid, 10))
	a.handleAdminReplyTicket(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("admin reply failed: %d %s", w.Code, w.Body.String())
	}
	tkt, _ := st.GetTicket(tid)
	if tkt == nil || tkt.Status != "replied" || tkt.MsgCount != 2 {
		t.Fatalf("expected replied ticket with 2 msgs, got %+v", tkt)
	}
	notifs, unread, err := st.ListInAppNotifications(uid1, 10)
	if err != nil || unread != 1 || len(notifs) != 1 {
		t.Fatalf("expected 1 unread in-app notification, got unread=%d len=%d err=%v", unread, len(notifs), err)
	}

	// User closes ticket
	w = httptest.NewRecorder()
	req = withUserAndParam(httptest.NewRequest(http.MethodPost, "/api/user/tickets/"+strconv.FormatInt(tid, 10)+"/close", nil), uid1, "user", "id", strconv.FormatInt(tid, 10))
	a.handleUserCloseTicket(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("close ticket failed: %d %s", w.Code, w.Body.String())
	}
	tkt, _ = st.GetTicket(tid)
	if tkt == nil || tkt.Status != "closed" {
		t.Fatalf("expected closed ticket, got %+v", tkt)
	}
}

func TestV881RefundRequestsLifecycle(t *testing.T) {
	a, st := newUserEditAPI(t)
	uid, err := st.CreateUser(store.NewUser{Username: "buyer", Email: "buyer@example.com", PasswordHash: "h", Points: 500, EmailVerified: true})
	if err != nil {
		t.Fatal(err)
	}
	admID, err := st.CreateUser(store.NewUser{Username: "adm", Email: "adm@example.com", PasswordHash: "h", EmailVerified: true})
	if err != nil {
		t.Fatal(err)
	}
	pkgID, err := st.CreatePackage(store.Package{
		Type:         "traffic",
		Name:         "100G 流量包",
		PricePoints:  100,
		TrafficBytes: 100 << 30,
		Enabled:      true,
		Stock:        -1,
	})
	if err != nil {
		t.Fatal(err)
	}
	pkg, _ := st.GetPackage(pkgID)
	res, err := st.PurchaseDuration(uid, pkg, 0, "idem-v881-1", func(_ *store.User, _ bool) error { return nil })
	if err != nil {
		t.Fatal(err)
	}
	oid := res.Order.ID

	// User creates refund request
	w := httptest.NewRecorder()
	req := withUserAndParam(httptest.NewRequest(http.MethodPost, "/api/user/orders/"+strconv.FormatInt(oid, 10)+"/refund-request",
		strings.NewReader(`{"reason":"误购套餐"}`)), uid, "user", "id", strconv.FormatInt(oid, 10))
	a.handleUserCreateRefundRequest(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("create refund request failed: %d %s", w.Code, w.Body.String())
	}
	var rrResp struct {
		Data store.RefundRequest `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &rrResp); err != nil {
		t.Fatal(err)
	}
	rrID := rrResp.Data.ID

	// Duplicate pending request rejected with 409
	w = httptest.NewRecorder()
	req = withUserAndParam(httptest.NewRequest(http.MethodPost, "/api/user/orders/"+strconv.FormatInt(oid, 10)+"/refund-request",
		strings.NewReader(`{"reason":"重复申请"}`)), uid, "user", "id", strconv.FormatInt(oid, 10))
	a.handleUserCreateRefundRequest(w, req)
	if w.Code != http.StatusConflict {
		t.Fatalf("expected 409 duplicate refund request, got %d", w.Code)
	}

	// Admin approves refund request
	w = httptest.NewRecorder()
	req = withUserAndParam(httptest.NewRequest(http.MethodPost, "/api/admin/refund-requests/"+strconv.FormatInt(rrID, 10)+"/approve",
		strings.NewReader(`{"mode":"full","note":"同意退还"}`)), admID, "admin", "id", strconv.FormatInt(rrID, 10))
	a.handleAdminApproveRefundRequest(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("approve refund request failed: %d %s", w.Code, w.Body.String())
	}
	uAfter, _ := st.UserByID(uid)
	if uAfter.Points != 500 {
		t.Fatalf("expected points restored to 500, got %d", uAfter.Points)
	}
	rrAfter, _ := st.GetRefundRequest(rrID)
	if rrAfter == nil || rrAfter.Status != "approved" {
		t.Fatalf("expected approved refund request, got %+v", rrAfter)
	}
}

func TestV881HomepageSwitchesAndTemplatesAndPrefs(t *testing.T) {
	a, st := newUserEditAPI(t)
	uid, _ := st.CreateUser(store.NewUser{Username: "prefuser", Email: "p@example.com", PasswordHash: "h", EmailVerified: true})

	// Homepage dual switches default false
	w := httptest.NewRecorder()
	a.handleConfig(w, httptest.NewRequest(http.MethodGet, "/api/config", nil))
	var cfg struct {
		Data map[string]any `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &cfg); err != nil {
		t.Fatal(err)
	}
	if cfg.Data["homepage_network_monitor"] != false || cfg.Data["homepage_server_cards"] != false {
		t.Fatalf("expected homepage dual switches default false, got %v / %v",
			cfg.Data["homepage_network_monitor"], cfg.Data["homepage_server_cards"])
	}
	if w := putSettings(a, `{"homepage_network_monitor":"true","homepage_server_cards":"true"}`); w.Code != http.StatusOK {
		t.Fatalf("save homepage switches failed: %d %s", w.Code, w.Body.String())
	}
	w = httptest.NewRecorder()
	a.handleConfig(w, httptest.NewRequest(http.MethodGet, "/api/config", nil))
	_ = json.Unmarshal(w.Body.Bytes(), &cfg)
	if cfg.Data["homepage_network_monitor"] != true || cfg.Data["homepage_server_cards"] != true {
		t.Fatalf("expected homepage dual switches true after save")
	}

	// Default templates include email
	w = httptest.NewRecorder()
	a.handleGetDefaultTemplates(w, httptest.NewRequest(http.MethodGet, "/api/admin/settings/default-templates", nil))
	if !strings.Contains(w.Body.String(), "email_tpl_expiry_soon") {
		t.Fatalf("expected email templates in default-templates: %s", w.Body.String())
	}

	// User colorway preference persists
	w = httptest.NewRecorder()
	req := withUserAndParam(httptest.NewRequest(http.MethodPut, "/api/user/preferences",
		strings.NewReader(`{"colorway":"clear-blue"}`)), uid, "user", "", "")
	a.handleUserPutPreferences(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("put preferences failed: %d %s", w.Code, w.Body.String())
	}
	if cw, _ := st.GetUserColorway(uid); cw != "clear-blue" {
		t.Fatalf("expected clear-blue, got %q", cw)
	}

	// Subscription content endpoint returns singbox/clash/v2ray
	_ = st.RotateSubToken(uid, "tok-v881-test-123456")
	for _, fmtName := range []string{"singbox", "clash", "surge", "base64", "v2ray"} {
		w = httptest.NewRecorder()
		req = withUserAndParam(httptest.NewRequest(http.MethodGet, "/api/user/subscription/content?format="+fmtName, nil), uid, "user", "", "")
		a.handleSubscriptionContent(w, req)
		if w.Code != http.StatusOK {
			t.Fatalf("subscription content %s failed: %d %s", fmtName, w.Code, w.Body.String())
		}
	}
}
