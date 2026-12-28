package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/go-chi/chi/v5"
	"qingzhou/internal/store"
)

func (a *API) handleAdminChangePlan(w http.ResponseWriter, r *http.Request) {
	uid, bid := atoi(chi.URLParam(r, "id")), atoi(chi.URLParam(r, "planID"))
	actor, _ := r.Context().Value(ctxUserID).(int64)
	var in store.PlanChange
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	dec.DisallowUnknownFields()
	if dec.Decode(&in) != nil || dec.Decode(new(any)) != io.EOF || uid <= 0 || bid <= 0 || actor <= 0 {
		fail(w, 400, "变更请求无效")
		return
	}
	// Check capabilities outside the write transaction. A concurrent product
	// edit also changes the revision checked inside ChangePlan.
	check := in
	check.Revision = ""
	out, err := a.st.ChangePlan(uid, bid, actor, check)
	if err == nil && in.Revision != "" && out.Revision != in.Revision {
		err = store.ErrChangeConflict
	}
	if err == nil && out.Rate != (store.Bandwidth{}) {
		err = a.st.CheckPlanBandwidth(in.Target, nil)
	}
	if err == nil && in.Revision != "" {
		out, err = a.st.ChangePlan(uid, bid, actor, in)
	}
	switch {
	case errors.Is(err, store.ErrBucketNotFound):
		fail(w, 404, "套餐不存在")
	case errors.Is(err, store.ErrChangeTarget), errors.Is(err, store.ErrChangeSource), errors.Is(err, store.ErrChangeQuota):
		fail(w, 400, err.Error())
	case errors.Is(err, store.ErrBandwidthCore), errors.Is(err, store.ErrChangeConflict), errors.Is(err, store.ErrChangeQueue), errors.Is(err, store.ErrChangeRefund):
		fail(w, 409, err.Error())
	case err != nil:
		fail(w, 500, "套餐变更失败，请刷新后重试")
	default:
		if out.Applied {
			a.sbRebuildLog()
		}
		ok(w, out)
	}
}
