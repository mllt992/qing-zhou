package api

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"time"
)

func decodeManagedRequest(w http.ResponseWriter, r *http.Request, v any) bool {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
	decoder.DisallowUnknownFields()
	if decoder.Decode(v) != nil || decoder.Decode(new(any)) != io.EOF {
		fail(w, 400, "请求只能包含登记的机器或入站编号")
		return false
	}
	return true
}

func (a *API) handleAdminSbCanary(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ServerID int64 `json:"server_id"`
	}
	if !decodeManagedRequest(w, r, &req) {
		return
	}
	if a.sbctl == nil {
		fail(w, 503, "sing-box 控制器未初始化")
		return
	}
	if req.ServerID <= 0 {
		fail(w, 400, "请选择已登记的远端灰度服务器")
		return
	}
	ticket, err := a.sbctl.ScheduleCanary(r.Context(), req.ServerID)
	if err != nil {
		fail(w, 409, err.Error())
		return
	}
	ok(w, J{"canary_id": req.ServerID, "queued": "all", "revision": ticket.Revision})
}

func (a *API) handleAdminSbListenerCheck(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ServerID  int64  `json:"server_id"`
		InboundID *int64 `json:"inbound_id"`
	}
	if !decodeManagedRequest(w, r, &req) {
		return
	}
	if a.sbctl == nil {
		fail(w, 503, "sing-box 控制器未初始化")
		return
	}
	if req.ServerID <= 0 || (req.InboundID != nil && *req.InboundID <= 0) {
		fail(w, 400, "机器或入站编号无效")
		return
	}
	id := int64(0)
	if req.InboundID != nil {
		id = *req.InboundID
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	checks, err := a.sbctl.CheckRegistered(ctx, req.ServerID, id)
	if err != nil {
		fail(w, 409, err.Error())
		return
	}
	ok(w, J{"server_id": req.ServerID, "checks": checks})
}
