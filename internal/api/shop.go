package api

import (
	"encoding/json"
	"errors"
	"net/http"

	"qingzhou/internal/store"
)

// GET /api/user/packages — items on sale and visible to this user (packages
// restricted to user groups they're not in are hidden).
func (a *API) handleUserPackages(w http.ResponseWriter, r *http.Request) {
	u := a.currentUser(r)
	if u == nil {
		fail(w, http.StatusUnauthorized, "未登录")
		return
	}
	pkgs, err := a.st.ListPackagesForUser(u.ID)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取商品失败")
		return
	}
	offers := make([]store.ShopOffer, 0, len(pkgs))
	for _, p := range pkgs {
		offers = append(offers, p.Offer())
	}
	ok(w, offers)
}

// POST /api/user/purchase {package_id, duration_days?, quote_version, idempotency_key?}
//
// duration_days picks one of the package's selectable durations; 0/absent buys
// the default one. Pass the version keyed by the resolved duration from the offer.
func (a *API) handlePurchase(w http.ResponseWriter, r *http.Request) {
	u := a.currentUser(r)
	if u == nil {
		fail(w, http.StatusUnauthorized, "未登录")
		return
	}
	var req struct {
		QuoteVersion   string `json:"quote_version"`
		PackageID      int64  `json:"package_id"`
		DurationDays   int64  `json:"duration_days"`
		IdempotencyKey string `json:"idempotency_key"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.PackageID <= 0 {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	// Cap the client key so it can't be abused as unbounded storage.
	if len(req.IdempotencyKey) > 80 {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	result, err := a.st.PurchaseQuoted(u.ID, req.PackageID, req.DurationDays, req.IdempotencyKey, req.QuoteVersion, a.syncEntitlement)
	if err != nil {
		var changed *store.QuoteChanged
		switch {
		case errors.As(err, &changed):
			failData(w, http.StatusConflict, changed.Error(), J{"offer": changed.Offer})
		case errors.Is(err, store.ErrPurchaseMismatch):
			fail(w, http.StatusConflict, err.Error())
		case errors.Is(err, store.ErrOptionNotFound):
			fail(w, http.StatusBadRequest, "所选时长已调整，请刷新后重新选择")
		case errors.Is(err, store.ErrInsufficientFunds):
			fail(w, http.StatusPaymentRequired, "积分不足")
		case errors.Is(err, store.ErrPackageDisabled):
			fail(w, http.StatusBadRequest, "商品已下架")
		case errors.Is(err, store.ErrPackageNoTraffic):
			fail(w, http.StatusBadRequest, err.Error())
		case errors.Is(err, store.ErrPackageNotAllowed):
			fail(w, http.StatusForbidden, "该商品仅限指定用户组购买")
		case errors.Is(err, store.ErrOutOfStock):
			fail(w, http.StatusConflict, "商品库存不足")
		case errors.Is(err, store.ErrUserNotFound):
			fail(w, http.StatusNotFound, "用户不存在")
		default:
			// includes sing-box sync failure → transaction rolled back, points safe
			fail(w, http.StatusBadGateway, "购买失败，已回滚（请稍后重试）")
		}
		return
	}

	a.invalidateLinks(u.ID)
	a.sbRebuildLog()
	nu := result.User
	ok(w, J{
		"order_id":           result.Order.ID,
		"points":             nu.Points,
		"traffic_total":      nu.TrafficLimit,
		"expiry_at":          nu.ExpiryAt,
		"entitlement_status": result.EntitlementStatus,
		"plan_id":            result.PlanID,
		"plan_expiry_at":     result.PlanExpiryAt,
	})
}

// GET /api/user/orders
// Bare requests return the legacy JSON array (recent 100) for backwards compatibility.
// Requests with ?summary=1 or ?page= return server-paginated orders plus full-history totals.
func (a *API) handleUserOrders(w http.ResponseWriter, r *http.Request) {
	u := a.currentUser(r)
	if u == nil {
		fail(w, http.StatusUnauthorized, "未登录")
		return
	}
	q := r.URL.Query()
	if q.Get("summary") == "1" || q.Get("page") != "" {
		page := int(atoi(q.Get("page")))
		if page < 1 {
			page = 1
		}
		pageSize := int(atoi(q.Get("page_size")))
		if pageSize <= 0 {
			pageSize = 20
		}
		if pageSize > 200 {
			pageSize = 200
		}
		summary, err := a.st.GetUserOrderSummary(u.ID)
		if err != nil {
			fail(w, http.StatusInternalServerError, "统计订单失败")
			return
		}
		orders, total, err := a.st.ListUserOrdersPage(u.ID, q.Get("status"), q.Get("type"), q.Get("q"), pageSize, (page-1)*pageSize)
		if err != nil {
			fail(w, http.StatusInternalServerError, "读取订单失败")
			return
		}
		ok(w, J{
			"orders":    orders,
			"total":     total,
			"page":      page,
			"page_size": pageSize,
			"summary":   summary,
		})
		return
	}
	orders, err := a.st.ListOrders(u.ID, 100)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取订单失败")
		return
	}
	ok(w, orders)
}

// GET /api/user/points
func (a *API) handleUserPoints(w http.ResponseWriter, r *http.Request) {
	u := a.currentUser(r)
	if u == nil {
		fail(w, http.StatusUnauthorized, "未登录")
		return
	}
	txs, err := a.st.ListTransactions(u.ID, 100)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取积分流水失败")
		return
	}
	ok(w, J{"balance": u.Points, "transactions": txs})
}
