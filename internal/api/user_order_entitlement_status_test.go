package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"qingzhou/internal/store"
)

func TestAdminUserOrdersExposeExactEntitlementAndLedgerSource(t *testing.T) {
	a, st := newUserEditAPI(t)
	makeUser := func(name, role string) int64 {
		t.Helper()
		id, err := st.CreateUser(store.NewUser{Username: name, PasswordHash: "h", Role: role})
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	admin := makeUser("order-state-admin", "admin")
	user := makeUser("order-state-user", "user")
	other := makeUser("order-other-user", "user")
	planID, err := st.CreatePackage(store.Package{Type: "plan", Name: "同一套餐", TrafficBytes: 1000, DurationDays: 30, Stock: -1, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	pkg, err := st.GetPackage(planID)
	if err != nil || pkg == nil {
		t.Fatalf("plan: %v", err)
	}
	buy := func(uid int64, key string) int64 {
		t.Helper()
		result, err := st.Purchase(uid, pkg, key, nil)
		if err != nil {
			t.Fatal(err)
		}
		return result.Order.ID
	}
	active := buy(user, "id-active") // zero-price purchase is still a user purchase
	grant, err := st.AssignPackage(user, pkg, admin, nil)
	if err != nil {
		t.Fatal(err)
	}
	queued := grant.Order.ID
	expired, legacy, withoutSource, refunded, exhausted, renewed := buy(user, "id-expired"), buy(user, "id-legacy"), buy(user, "id-unknown-source"), buy(user, "id-refunded"), buy(user, "id-exhausted"), buy(user, "id-renewed")
	foreign := buy(other, "id-foreign")
	poolID, err := st.CreatePackage(store.Package{Type: "traffic", Name: "共享流量", TrafficBytes: 4000, Stock: -1, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	pool, err := st.GetPackage(poolID)
	if err != nil || pool == nil {
		t.Fatalf("pool: %v", err)
	}
	poolResult, err := st.Purchase(user, pool, "id-pool", nil)
	if err != nil {
		t.Fatal(err)
	}
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := st.DB().Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	past := time.Now().Unix() - 10
	exec(`UPDATE user_plans SET status='active', expiry_at=? WHERE user_id=? AND order_id=?`, past, user, expired)
	exec(`UPDATE user_plans SET duration_days=0 WHERE user_id=? AND order_id=?`, user, legacy)
	exec(`UPDATE user_plans SET status='active', used_up=traffic_limit WHERE user_id=? AND order_id=?`, user, exhausted)
	exec(`UPDATE orders SET status='refunded' WHERE id=?`, refunded) // payment state takes precedence even if an old bucket still exists
	exec(`DELETE FROM point_transactions WHERE user_id=? AND ref_id=?`, user, withoutSource)
	exec(`UPDATE point_transactions SET type='auto_renew' WHERE user_id=? AND ref_id=? AND type='purchase'`, user, renewed)
	// A packet of unrelated ledger/plan records cannot alter another user's order.
	exec(`UPDATE point_transactions SET type='admin_grant',operator_id=?,ref_id=? WHERE user_id=? AND ref_id=?`, admin, withoutSource, other, foreign)
	exec(`UPDATE user_plans SET order_id=? WHERE user_id=? AND order_id=?`, expired, other, foreign)

	type state struct {
		ID          int64  `json:"id"`
		OrderID     int64  `json:"order_id"`
		OrderStatus string `json:"status"`
		Entitlement string `json:"entitlement_status"`
		Source      string `json:"order_source"`
		Operator    int64  `json:"source_operator_id"`
		Expiry      int64  `json:"entitlement_expires_at"`
	}
	read := func(actor int64, role, resource string, code int) []state {
		t.Helper()
		path := fmt.Sprintf("/api/admin/users/%d/%s", user, resource)
		w := pointCodeRequest(t, a, st, actor, role, http.MethodGet, path, "")
		if w.Code != code {
			t.Fatalf("%s=%d want %d: %s", path, w.Code, code, w.Body.String())
		}
		if code != 200 {
			return nil
		}
		var r struct{ Data []state }
		if err := json.Unmarshal(w.Body.Bytes(), &r); err != nil {
			t.Fatal(err)
		}
		return r.Data
	}
	read(user, "user", "orders", 403)
	got := make(map[int64]state)
	for _, row := range read(admin, "admin", "orders", 200) {
		got[row.ID] = row
	}
	for _, want := range []state{
		{ID: active, Entitlement: "active", Source: "purchase"},
		{ID: queued, Entitlement: "queued", Source: "admin_grant", Operator: admin},
		{ID: expired, Entitlement: "expired", Source: "purchase", Expiry: past},
		{ID: legacy, Entitlement: "unknown", Source: "purchase"},
		{ID: withoutSource, Entitlement: "queued", Source: "unknown"},
		{ID: refunded, Entitlement: "refunded", Source: "purchase"},
		{ID: exhausted, Entitlement: "exhausted", Source: "purchase"},
		{ID: renewed, Entitlement: "queued", Source: "auto_renew"},
		{ID: poolResult.Order.ID, Entitlement: "shared_pool", Source: "purchase"},
	} {
		row := got[want.ID]
		if row.Entitlement != want.Entitlement || row.Source != want.Source || row.Operator != want.Operator || (want.Expiry > 0 && row.Expiry != want.Expiry) {
			t.Errorf("order %d: %+v, want %+v", row.ID, row, want)
		}
	}
	if _, ok := got[foreign]; ok {
		t.Fatalf("another user's order visible: %+v", got[foreign])
	}
	plans := make(map[int64]state)
	for _, row := range read(admin, "admin", "plans", 200) {
		plans[row.OrderID] = row
	}
	if p := plans[queued]; p.ID == 0 || p.Source != "admin_grant" || p.Operator != admin {
		t.Fatalf("grant plan provenance: %+v", p)
	}
	if p := plans[active]; p.ID == 0 || p.Source != "purchase" {
		t.Fatalf("purchase plan provenance: %+v", p)
	}
}
