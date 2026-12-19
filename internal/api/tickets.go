package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"qingzhou/internal/store"
)

// GET /api/user/tickets
func (a *API) handleUserListTickets(w http.ResponseWriter, r *http.Request) {
	u := a.currentUser(r)
	if u == nil {
		fail(w, http.StatusUnauthorized, "未登录")
		return
	}
	status := r.URL.Query().Get("status")
	q := r.URL.Query().Get("q")
	items, err := a.st.ListTickets(u.ID, status, q, 100)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取工单失败")
		return
	}
	counts, _ := a.st.TicketCounts(u.ID)
	ok(w, J{"items": items, "counts": counts})
}

// POST /api/user/tickets
func (a *API) handleUserCreateTicket(w http.ResponseWriter, r *http.Request) {
	u := a.currentUser(r)
	if u == nil {
		fail(w, http.StatusUnauthorized, "未登录")
		return
	}
	var req struct {
		Subject  string `json:"subject"`
		Category string `json:"category"`
		Priority string `json:"priority"`
		Body     string `json:"body"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	if len([]rune(strings.TrimSpace(req.Subject))) > 120 || len([]rune(strings.TrimSpace(req.Body))) > 4000 {
		fail(w, http.StatusBadRequest, "标题最多 120 字，内容最多 4000 字")
		return
	}
	t, err := a.st.CreateTicket(u.ID, u.Username, req.Subject, req.Category, req.Priority, req.Body)
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	msgs, _ := a.st.ListTicketMessages(t.ID)
	ok(w, J{"ticket": t, "messages": msgs})
}

// GET /api/user/tickets/{id}
func (a *API) handleUserGetTicket(w http.ResponseWriter, r *http.Request) {
	u := a.currentUser(r)
	if u == nil {
		fail(w, http.StatusUnauthorized, "未登录")
		return
	}
	id := atoi(chi.URLParam(r, "id"))
	t, err := a.st.GetTicket(id)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取工单失败")
		return
	}
	if t == nil || t.UserID != u.ID {
		fail(w, http.StatusNotFound, "工单不存在")
		return
	}
	msgs, err := a.st.ListTicketMessages(id)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取工单消息失败")
		return
	}
	ok(w, J{"ticket": t, "messages": msgs})
}

// POST /api/user/tickets/{id}/messages
func (a *API) handleUserReplyTicket(w http.ResponseWriter, r *http.Request) {
	u := a.currentUser(r)
	if u == nil {
		fail(w, http.StatusUnauthorized, "未登录")
		return
	}
	id := atoi(chi.URLParam(r, "id"))
	t, err := a.st.GetTicket(id)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取工单失败")
		return
	}
	if t == nil || t.UserID != u.ID {
		fail(w, http.StatusNotFound, "工单不存在")
		return
	}
	var req struct {
		Body string `json:"body"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	if len([]rune(strings.TrimSpace(req.Body))) > 4000 {
		fail(w, http.StatusBadRequest, "回复最多 4000 字")
		return
	}
	msg, err := a.st.AddTicketMessage(id, u.ID, "user", u.Username, req.Body, "open")
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	ok(w, msg)
}

// POST /api/user/tickets/{id}/close
func (a *API) handleUserCloseTicket(w http.ResponseWriter, r *http.Request) {
	u := a.currentUser(r)
	if u == nil {
		fail(w, http.StatusUnauthorized, "未登录")
		return
	}
	id := atoi(chi.URLParam(r, "id"))
	t, err := a.st.GetTicket(id)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取工单失败")
		return
	}
	if t == nil || t.UserID != u.ID {
		fail(w, http.StatusNotFound, "工单不存在")
		return
	}
	if err := a.st.SetTicketStatus(id, "closed"); err != nil {
		fail(w, http.StatusInternalServerError, "关闭工单失败")
		return
	}
	ok(w, J{"id": id, "status": "closed"})
}

// GET /api/admin/tickets
func (a *API) handleAdminListTickets(w http.ResponseWriter, r *http.Request) {
	status := r.URL.Query().Get("status")
	q := r.URL.Query().Get("q")
	items, err := a.st.ListTickets(0, status, q, 200)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取工单失败")
		return
	}
	counts, _ := a.st.TicketCounts(0)
	ok(w, J{"items": items, "counts": counts})
}

// GET /api/admin/tickets/{id}
func (a *API) handleAdminGetTicket(w http.ResponseWriter, r *http.Request) {
	id := atoi(chi.URLParam(r, "id"))
	t, err := a.st.GetTicket(id)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取工单失败")
		return
	}
	if t == nil {
		fail(w, http.StatusNotFound, "工单不存在")
		return
	}
	msgs, err := a.st.ListTicketMessages(id)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取工单消息失败")
		return
	}
	var userSummary J
	if tu, uerr := a.st.UserByID(t.UserID); uerr == nil && tu != nil {
		email := ""
		if tu.Email.Valid {
			email = tu.Email.String
		}
		userSummary = J{
			"id":       tu.ID,
			"username": tu.Username,
			"email":    email,
			"points":   tu.Points,
			"status":   tu.Status,
		}
	}
	ok(w, J{"ticket": t, "messages": msgs, "user": userSummary})
}

// POST /api/admin/tickets/{id}/reply
func (a *API) handleAdminReplyTicket(w http.ResponseWriter, r *http.Request) {
	adm := a.currentUser(r)
	if adm == nil {
		fail(w, http.StatusUnauthorized, "未登录")
		return
	}
	id := atoi(chi.URLParam(r, "id"))
	t, err := a.st.GetTicket(id)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取工单失败")
		return
	}
	if t == nil {
		fail(w, http.StatusNotFound, "工单不存在")
		return
	}
	var req struct {
		Body   string `json:"body"`
		Status string `json:"status"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	nextStatus := strings.TrimSpace(req.Status)
	if nextStatus == "" {
		nextStatus = "replied"
	}
	msg, err := a.st.AddTicketMessage(id, adm.ID, "admin", adm.Username, req.Body, nextStatus)
	if err != nil {
		if errors.Is(err, store.ErrTicketNotFound) {
			fail(w, http.StatusNotFound, "工单不存在")
			return
		}
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	_ = a.st.CreateInAppNotification(t.UserID, "工单有新回复："+t.Subject, req.Body, "ticket", t.ID)
	ok(w, msg)
}

// PUT /api/admin/tickets/{id}/status
func (a *API) handleAdminSetTicketStatus(w http.ResponseWriter, r *http.Request) {
	id := atoi(chi.URLParam(r, "id"))
	var req struct {
		Status string `json:"status"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	if err := a.st.SetTicketStatus(id, req.Status); err != nil {
		if errors.Is(err, store.ErrTicketNotFound) {
			fail(w, http.StatusNotFound, "工单不存在")
			return
		}
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	ok(w, J{"id": id, "status": req.Status})
}

// DELETE /api/admin/tickets/{id}
func (a *API) handleAdminDeleteTicket(w http.ResponseWriter, r *http.Request) {
	id := atoi(chi.URLParam(r, "id"))
	if err := a.st.DeleteTicket(id); err != nil {
		if errors.Is(err, store.ErrTicketNotFound) {
			fail(w, http.StatusNotFound, "工单不存在")
			return
		}
		fail(w, http.StatusInternalServerError, "删除工单失败")
		return
	}
	ok(w, J{"deleted": id})
}
