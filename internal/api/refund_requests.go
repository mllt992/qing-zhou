package api

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/go-chi/chi/v5"

	"qingzhou/internal/store"
)

// GET /api/user/orders/{id}/refund-preview
func (a *API) handleUserRefundPreview(w http.ResponseWriter, r *http.Request) {
	u := a.currentUser(r)
	if u == nil {
		fail(w, http.StatusUnauthorized, "未登录")
		return
	}
	id := atoi(chi.URLParam(r, "id"))
	o, _ := a.st.GetOrder(id)
	if o == nil || o.UserID != u.ID {
		fail(w, http.StatusNotFound, "订单不存在")
		return
	}
	q, err := a.st.RefundPreview(id, "")
	if err != nil {
		fail(w, http.StatusInternalServerError, "计算退款预估失败")
		return
	}
	ok(w, q)
}

// POST /api/user/orders/{id}/refund-request
func (a *API) handleUserCreateRefundRequest(w http.ResponseWriter, r *http.Request) {
	u := a.currentUser(r)
	if u == nil {
		fail(w, http.StatusUnauthorized, "未登录")
		return
	}
	id := atoi(chi.URLParam(r, "id"))
	var req struct {
		Reason string `json:"reason"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	rr, err := a.st.CreateRefundRequest(id, u.ID, req.Reason)
	if err != nil {
		switch {
		case errors.Is(err, store.ErrOrderNotFound):
			fail(w, http.StatusNotFound, "订单不存在")
		case errors.Is(err, store.ErrAlreadyRefunded):
			fail(w, http.StatusConflict, "该订单已退款")
		case errors.Is(err, store.ErrRefundRequestPending):
			fail(w, http.StatusConflict, "该订单已有待处理的退款申请")
		default:
			fail(w, http.StatusBadRequest, err.Error())
		}
		return
	}
	ok(w, rr)
}

// GET /api/user/refund-requests
func (a *API) handleUserListRefundRequests(w http.ResponseWriter, r *http.Request) {
	u := a.currentUser(r)
	if u == nil {
		fail(w, http.StatusUnauthorized, "未登录")
		return
	}
	items, err := a.st.ListRefundRequests(u.ID, "", 100)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取退款申请失败")
		return
	}
	ok(w, items)
}

// GET /api/admin/refund-requests
func (a *API) handleAdminListRefundRequests(w http.ResponseWriter, r *http.Request) {
	status := r.URL.Query().Get("status")
	items, err := a.st.ListRefundRequests(0, status, 200)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取退款申请失败")
		return
	}
	counts, _ := a.st.RefundRequestCounts()
	ok(w, J{"items": items, "counts": counts})
}

// POST /api/admin/refund-requests/{id}/approve
func (a *API) handleAdminApproveRefundRequest(w http.ResponseWriter, r *http.Request) {
	id := atoi(chi.URLParam(r, "id"))
	operatorID, _ := r.Context().Value(ctxUserID).(int64)
	rr, err := a.st.GetRefundRequest(id)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取退款申请失败")
		return
	}
	if rr == nil {
		fail(w, http.StatusNotFound, "退款申请不存在")
		return
	}
	if rr.Status != "pending" {
		failData(w, http.StatusConflict, "该退款申请已处理", rr)
		return
	}
	var req struct {
		Mode string `json:"mode"`
		Note string `json:"note"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	updated, quote, err := a.st.ApproveRefundRequest(id, rr.OrderID, operatorID, req.Mode, req.Note, a.syncEntitlement)
	if err != nil {
		switch {
		case errors.Is(err, store.ErrAlreadyRefunded), errors.Is(err, store.ErrRefundRequestProcessed):
			final, _ := a.st.GetRefundRequest(id)
			failData(w, http.StatusConflict, "该退款申请已处理", final)
		case errors.Is(err, store.ErrOrderNotFound):
			fail(w, http.StatusNotFound, "订单不存在")
		default:
			fail(w, http.StatusBadGateway, "退款执行失败，已回滚："+err.Error())
		}
		return
	}
	a.invalidateLinks(rr.UserID)
	a.sbRebuildLog()
	ok(w, J{
		"id":            id,
		"order_id":      rr.OrderID,
		"status":        "approved",
		"refund_points": quote.RefundPoints,
		"refund_ratio":  quote.Ratio,
		"points":        updated.Points,
	})
}

// POST /api/admin/refund-requests/{id}/reject
func (a *API) handleAdminRejectRefundRequest(w http.ResponseWriter, r *http.Request) {
	id := atoi(chi.URLParam(r, "id"))
	operatorID, _ := r.Context().Value(ctxUserID).(int64)
	rr, err := a.st.GetRefundRequest(id)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取退款申请失败")
		return
	}
	if rr == nil {
		fail(w, http.StatusNotFound, "退款申请不存在")
		return
	}
	var req struct {
		Note string `json:"note"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	if err := a.st.RejectRefundRequest(id, operatorID, req.Note); err != nil {
		if errors.Is(err, store.ErrRefundRequestProcessed) {
			final, _ := a.st.GetRefundRequest(id)
			failData(w, http.StatusConflict, "该退款申请已处理", final)
			return
		}
		fail(w, http.StatusInternalServerError, "更新退款申请状态失败")
		return
	}
	ok(w, J{"id": id, "status": "rejected"})
}
