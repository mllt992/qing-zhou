package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"qingzhou/internal/store"
)

func TestPurchaseQuoteAndLastStockReplay(t *testing.T) {
	a, st := newUserEditAPI(t)
	uid, err := st.CreateUser(store.NewUser{Username: "quote-buyer", Email: "quote@example.com", EmailVerified: true, PasswordHash: "h", Points: 1000})
	if err != nil {
		t.Fatal(err)
	}
	pid, err := st.CreatePackage(store.Package{Name: "套餐", Type: "plan", Stock: 1, Enabled: true, DurationDays: 30, PricePoints: 100, TrafficBytes: 10 << 30})
	if err != nil {
		t.Fatal(err)
	}
	get := httptest.NewRecorder()
	a.handleUserPackages(get, withUserAndParam(httptest.NewRequest("GET", "/api/user/packages", nil), uid, "user", "id", ""))
	var list struct{ Data []store.ShopOffer }
	if err := json.Unmarshal(get.Body.Bytes(), &list); err != nil || len(list.Data) != 1 {
		t.Fatal(err, get.Body.String())
	}
	old := list.Data[0].QuoteVersions[30]
	if old == "" {
		t.Fatal("missing quote")
	}
	type response struct {
		Offer             store.ShopOffer
		OrderID           int64  `json:"order_id"`
		PlanID            int64  `json:"plan_id"`
		EntitlementStatus string `json:"entitlement_status"`
	}
	buy := func(id, days int64, key, version string, status int) response {
		t.Helper()
		payload := J{"package_id": id, "duration_days": days, "idempotency_key": key}
		if version != "" {
			payload["quote_version"] = version
		}
		raw, err := json.Marshal(payload)
		if err != nil {
			t.Fatal(err)
		}
		w := httptest.NewRecorder()
		a.handlePurchase(w, withUserAndParam(httptest.NewRequest("POST", "/api/user/purchase", bytes.NewReader(raw)), uid, "user", "id", ""))
		var out struct{ Data response }
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil || w.Code != status {
			t.Fatalf("%v status %d want %d, %s", err, w.Code, status, w.Body.String())
		}
		return out.Data
	}
	verify := func(points, stock, quota int64, count int) {
		t.Helper()
		user, err := st.UserByID(uid)
		if err != nil || user.Points != points || user.TrafficLimit != quota {
			t.Fatal(err, user.Points, user.TrafficLimit)
		}
		pkg, err := st.GetPackage(pid)
		if err != nil || pkg.Stock != stock {
			t.Fatal(err, pkg)
		}
		orders, err := st.ListOrders(uid, 10)
		if err != nil || len(orders) != count {
			t.Fatal(err, orders)
		}
		ledger, err := st.ListTransactions(uid, 10)
		if err != nil || len(ledger) != count {
			t.Fatal(err, ledger)
		}
		buckets, err := st.ListBuckets(uid)
		if err != nil {
			t.Fatal(err)
		}
		for _, b := range buckets {
			if b.Kind == "plan" {
				count--
				if b.TrafficLimit != quota {
					t.Fatal(b)
				}
			}
		}
		if count != 0 {
			t.Fatal("entitlements mismatch")
		}
	}
	pkg := list.Data[0].Package
	pkg.PricePoints = 250
	if err := st.UpdatePackage(*pkg); err != nil {
		t.Fatal(err)
	}
	for _, version := range []string{"", old} {
		changed := buy(pid, 30, "key", version, http.StatusConflict).Offer
		if changed.PricePoints != 250 || changed.QuoteVersions[30] == old {
			t.Fatal(changed)
		}
		verify(1000, 1, 0, 0)
	}
	priceOnly := pkg.Offer().QuoteVersions[30]
	pkg.TrafficBytes = 2 << 30
	if err := st.UpdatePackage(*pkg); err != nil {
		t.Fatal(err)
	}
	changed := buy(pid, 30, "key", priceOnly, http.StatusConflict).Offer
	version := changed.QuoteVersions[30]
	if version == "" || version == priceOnly || changed.TrafficBytes != 2<<30 || changed.PricePoints != 250 {
		t.Fatal(changed)
	}
	verify(1000, 1, 0, 0)
	first := buy(pid, 30, "key", version, http.StatusOK)
	if first.OrderID == 0 || first.PlanID == 0 || first.EntitlementStatus != "active" {
		t.Fatal(first)
	}
	verify(750, 0, 2<<30, 1)
	for _, disabled := range []bool{false, true} {
		want := http.StatusConflict
		if disabled {
			pkg.Stock = 0
			pkg.Enabled = false
			if err := st.UpdatePackage(*pkg); err != nil {
				t.Fatal(err)
			}
			want = http.StatusBadRequest
		}
		for _, retryVersion := range []string{version, old, ""} {
			got := buy(pid, 30, "key", retryVersion, http.StatusOK)
			if got.OrderID != first.OrderID || got.PlanID != first.PlanID || got.EntitlementStatus != "active" {
				t.Fatal(got)
			}
		}
		buy(pid+1, 30, "key", version, http.StatusConflict)
		buy(pid, 90, "key", version, http.StatusConflict)
		buy(pid, 30, "new", version, want)
		verify(750, 0, 2<<30, 1)
	}
}

func TestPlanViewsKeepRenewalForExhaustedAndRetryingHeads(t *testing.T) {
	future := time.Now().Unix() + 3600
	buckets := []*store.Bucket{
		{ID: 1, PackageID: 1, Kind: "plan", Status: "active", AutoRenew: true, ExpiryAt: future, TrafficLimit: 10, UsedUp: 10},
		{ID: 2, PackageID: 2, Kind: "plan", Status: "active", AutoRenew: true, ExpiryAt: 1},
		{ID: 3, PackageID: 2, Kind: "plan", Status: store.StatusRetired, AutoRenew: true, ExpiryAt: 1},
		{ID: 4, PackageID: 3, QueueKey: "shared", Kind: "plan", Status: "active", AutoRenew: true, ExpiryAt: 1},
		{ID: 5, PackageID: 4, QueueKey: "shared", Kind: "plan", Status: "queued", AutoRenew: true},
		{ID: 6, Kind: "plan", Status: "active", ExpiryAt: future},
	}
	views := buildPlanViews(buckets, nil)
	if len(views) != len(buckets) || views[0].Status != "exhausted" || views[1].Status != "expired" {
		t.Fatal(views)
	}
	for _, v := range views {
		if v.CanManageAutoRenew != (v.ID == 1 || v.ID == 2 || v.ID == 4) || v.AutoRenewRetry != (v.ID == 2) {
			t.Errorf("%+v", v)
		}
	}
}

func TestDirectRefundClosesRequestBeforeStaleReview(t *testing.T) {
	a, st := newUserEditAPI(t)
	uid, err := st.CreateUser(store.NewUser{Username: "refund-buyer", Email: "refund@example.com", EmailVerified: true, PasswordHash: "h", Points: 1000})
	if err != nil {
		t.Fatal(err)
	}
	pid, err := st.CreatePackage(store.Package{Name: "套餐", Type: "plan", Stock: 1, Enabled: true, DurationDays: 30, PricePoints: 100, TrafficBytes: 10 << 30})
	if err != nil {
		t.Fatal(err)
	}
	pkg, err := st.GetPackage(pid)
	if err != nil {
		t.Fatal(err)
	}
	result, err := st.Purchase(uid, pkg, "refund-once", nil)
	if err != nil {
		t.Fatal(err)
	}
	rr, err := st.CreateRefundRequest(result.Order.ID, uid, "测试")
	if err != nil || rr.RefundPoints != 100 {
		t.Fatal(err, rr)
	}
	if _, err := st.AdjustBucketTraffic(uid, result.PlanID, -5<<30); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	a.handleAdminRefundOrder(w, withUserAndParam(httptest.NewRequest("POST", "/api/admin/orders/refund?mode=prorated", nil), 1, "admin", "id", strconv.FormatInt(result.Order.ID, 10)))
	if w.Code != http.StatusOK {
		t.Fatal(w.Body.String())
	}
	for _, review := range []http.HandlerFunc{a.handleAdminApproveRefundRequest, a.handleAdminRejectRefundRequest} {
		w := httptest.NewRecorder()
		review(w, withUserAndParam(httptest.NewRequest("POST", "/api/admin/refund-requests", nil), 1, "admin", "id", strconv.FormatInt(rr.ID, 10)))
		var response struct{ Data store.RefundRequest }
		if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil || w.Code != http.StatusConflict || response.Data.Status != "approved" || response.Data.RefundPoints != 50 || response.Data.RefundRatio != 0.5 {
			t.Fatal(err, w.Code, w.Body.String())
		}
	}
	if user, err := st.UserByID(uid); err != nil || user.Points != 950 {
		t.Fatal(err, user)
	}
}
