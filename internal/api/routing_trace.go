package api

import (
	"encoding/json"
	"net/http"

	"qingzhou/internal/subconv"
)

func (a *API) handleUserRoutingTrace(w http.ResponseWriter, r *http.Request) {
	a.routingTrace(w, r, false)
}
func (a *API) handleAdminRoutingTrace(w http.ResponseWriter, r *http.Request) {
	a.routingTrace(w, r, true)
}

// Only the administrator endpoint may select another account. Use POST for
// the read-only query to keep its destination out of request URL logs.
func (a *API) routingTrace(w http.ResponseWriter, r *http.Request, admin bool) {
	user, okUser := a.routingUser(w, r)
	if !okUser {
		return
	}
	var req struct {
		subconv.TraceInput
		UserID  int64  `json:"user_id"`
		Profile string `json:"profile"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil || req.UserID < 0 {
		fail(w, http.StatusBadRequest, "请输入有效的测试条件")
		return
	}
	if req.UserID != 0 && req.UserID != user.ID {
		if !admin {
			fail(w, http.StatusForbidden, "仅可测试当前账号的规则")
			return
		}
		other, err := a.st.UserByID(req.UserID)
		if err != nil || other == nil {
			fail(w, http.StatusNotFound, "用户不存在")
			return
		}
		user = other
	}
	profile := subconv.NormalizeRoutingProfile(req.Profile)
	template, err := a.st.GetSetting("sub_singbox_template")
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取订阅模板失败")
		return
	}
	bundle, err := a.st.RoutingTraceBundle(user.ID)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	result, err := subconv.TraceSingbox(template, profile, bundle, a.userHasAINodes(user), req.TraceInput)
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	ok(w, result)
}
