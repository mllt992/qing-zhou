package api

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/go-chi/chi/v5"
	"qingzhou/internal/store"
)

func (a *API) handleAdminEditManualEntitlement(w http.ResponseWriter, r *http.Request) {
	uid, bid := atoi(chi.URLParam(r, "id")), atoi(chi.URLParam(r, "planID"))
	actor, _ := r.Context().Value(ctxUserID).(int64)
	var req struct {
		OperationID    string `json:"operation_id"`
		ExpectedUsed   *int64 `json:"expected_used"`
		ExpectedExpiry *int64 `json:"expected_expiry"`
		Expiry         *int64 `json:"expiry_at"`
		Reset          bool   `json:"reset_used"`
	}
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	d.DisallowUnknownFields()
	// Parse one and exactly one action. A zero expiry means explicitly permanent.
	if d.Decode(&req) != nil || d.Decode(new(any)) != io.EOF || uid <= 0 || bid <= 0 || actor <= 0 ||
		req.ExpectedUsed == nil || req.ExpectedExpiry == nil || (req.Expiry != nil) == req.Reset {
		fail(w, http.StatusBadRequest, "请明确指定一项权益操作")
		return
	}
	if id, err := hex.DecodeString(req.OperationID); err != nil || len(id) != 16 {
		fail(w, http.StatusBadRequest, "缺少有效的操作编号")
		return
	}
	err := a.st.ChangeManualEntitlement(store.ManualEntitlementChange{
		UserID: uid, BucketID: bid, OperatorID: actor, OperationID: req.OperationID, ExpectedUsed: *req.ExpectedUsed, ExpectedExpiry: *req.ExpectedExpiry, Expiry: req.Expiry,
	})
	switch {
	case errors.Is(err, store.ErrBucketNotFound):
		fail(w, http.StatusNotFound, "权益不存在")
	case errors.Is(err, store.ErrManualEntitlementConflict):
		fail(w, http.StatusConflict, err.Error())
	case errors.Is(err, store.ErrBucketProtected):
		fail(w, http.StatusBadRequest, "仅未到期的独立管理员额度可调整；订单与周期权益受保护，或到期日期超出范围")
	case err != nil:
		fail(w, http.StatusInternalServerError, "保存权益调整失败")
	default:
		a.invalidateLinks(uid)
		a.sbRebuildLog()
		ok(w, J{"updated": true})
	}
}
