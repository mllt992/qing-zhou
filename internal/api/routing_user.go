package api

import (
	"encoding/json"
	"net/http"
	"strconv"

	"qingzhou/internal/store"
)

func (a *API) handleUserRouting(w http.ResponseWriter, r *http.Request) {
	u, okUser := a.routingUser(w, r)
	if !okUser {
		return
	}
	view, err := a.st.UserRouting(u.ID)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	view.HasAINodes = a.userHasAINodes(u)
	ok(w, view)
}

func (a *API) handleUserRoutingPref(w http.ResponseWriter, r *http.Request) {
	u, okUser := a.routingUser(w, r)
	if !okUser {
		return
	}
	policyID, okID := routingID(w, r, "id")
	if !okID {
		return
	}
	var req struct {
		Enabled bool  `json:"enabled"`
		Version int64 `json:"version"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	version, err := a.st.SetUserRoutingPref(u.ID, policyID, req.Enabled, req.Version)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, J{"version": version})
}

func (a *API) handleUserRoutingCreateRule(w http.ResponseWriter, r *http.Request) {
	u, okUser := a.routingUser(w, r)
	if !okUser {
		return
	}
	var in store.UserRuleWrite
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	id, version, err := a.st.CreateUserRoutingRule(u.ID, in)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	a.writeUserRule(w, u.ID, id, version)
}

func (a *API) handleUserRoutingGetRule(w http.ResponseWriter, r *http.Request) {
	u, okUser := a.routingUser(w, r)
	if !okUser {
		return
	}
	id, okID := routingID(w, r, "id")
	if !okID {
		return
	}
	rule, err := a.st.GetUserRoutingRule(u.ID, id)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, rule)
}

func (a *API) handleUserRoutingUpdateRule(w http.ResponseWriter, r *http.Request) {
	u, okUser := a.routingUser(w, r)
	if !okUser {
		return
	}
	id, okID := routingID(w, r, "id")
	if !okID {
		return
	}
	var in store.UserRuleWrite
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	version, err := a.st.UpdateUserRoutingRule(u.ID, id, in)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	a.writeUserRule(w, u.ID, id, version)
}

func (a *API) handleUserRoutingDeleteRule(w http.ResponseWriter, r *http.Request) {
	u, okUser := a.routingUser(w, r)
	if !okUser {
		return
	}
	id, okID := routingID(w, r, "id")
	if !okID {
		return
	}
	version, err := strconv.ParseInt(r.URL.Query().Get("version"), 10, 64)
	if err != nil {
		fail(w, http.StatusBadRequest, "缺少版本号")
		return
	}
	next, err := a.st.DeleteUserRoutingRule(u.ID, id, version)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, J{"version": next})
}

func (a *API) handleUserRoutingReorder(w http.ResponseWriter, r *http.Request) {
	u, okUser := a.routingUser(w, r)
	if !okUser {
		return
	}
	var req struct {
		Version int64   `json:"version"`
		IDs     []int64 `json:"ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	version, err := a.st.ReorderUserRoutingRules(u.ID, req.Version, req.IDs)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, J{"version": version})
}

func (a *API) handleUserRoutingEntries(w http.ResponseWriter, r *http.Request) {
	u, okUser := a.routingUser(w, r)
	if !okUser {
		return
	}
	id, okID := routingID(w, r, "id")
	if !okID {
		return
	}
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	page, err := a.st.UserRoutingEntries(u.ID, id, offset, limit, r.URL.Query().Get("q"))
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, page)
}

func (a *API) handleUserRoutingEffective(w http.ResponseWriter, r *http.Request) {
	u, okUser := a.routingUser(w, r)
	if !okUser {
		return
	}
	view, err := a.st.UserRoutingEffective(u.ID, r.URL.Query().Get("profile"), a.userHasAINodes(u))
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, view)
}

func (a *API) writeUserRule(w http.ResponseWriter, userID, policyID, version int64) {
	rule, err := a.st.GetUserRoutingRule(userID, policyID)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, J{
		"version": version, "id": rule.ID, "rule_set_id": rule.RuleSetID,
		"name": rule.Name, "description": rule.Description, "action": rule.Action,
		"enabled": rule.Enabled, "sort_order": rule.SortOrder, "entry_count": rule.EntryCount,
		"source_kind": rule.SourceKind, "fetch_error": rule.FetchError, "opaque": rule.Opaque,
		"text": rule.Text,
	})
}

func (a *API) routingUser(w http.ResponseWriter, r *http.Request) (*store.User, bool) {
	uid, _ := r.Context().Value(ctxUserID).(int64)
	if uid <= 0 {
		fail(w, http.StatusUnauthorized, "未登录")
		return nil, false
	}
	u, err := a.st.UserByID(uid)
	if err != nil {
		fail(w, http.StatusInternalServerError, "服务器错误")
		return nil, false
	}
	if u == nil || u.Status == "banned" {
		fail(w, http.StatusUnauthorized, "未登录")
		return nil, false
	}
	return u, true
}

func (a *API) userHasAINodes(u *store.User) bool {
	if u == nil {
		return false
	}
	disabled, _ := a.st.DisabledNodeKeys(u.ID)
	for _, entry := range a.collectEntries(u) {
		if entry.IsAI && !entry.disabled(disabled) {
			return true
		}
	}
	return false
}
