package api

import (
	"encoding/json"
	"net/http"
)

// GET /api/user/notifications
func (a *API) handleUserNotifications(w http.ResponseWriter, r *http.Request) {
	u := a.currentUser(r)
	if u == nil {
		fail(w, http.StatusUnauthorized, "未登录")
		return
	}
	items, unread, err := a.st.ListInAppNotifications(u.ID, 100)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取站内通知失败")
		return
	}
	ok(w, J{"items": items, "unread_count": unread})
}

// POST /api/user/notifications/read
func (a *API) handleUserMarkNotificationsRead(w http.ResponseWriter, r *http.Request) {
	u := a.currentUser(r)
	if u == nil {
		fail(w, http.StatusUnauthorized, "未登录")
		return
	}
	var req struct {
		IDs []int64 `json:"ids"`
		All bool    `json:"all"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	if err := a.st.MarkInAppNotificationsRead(u.ID, req.IDs, req.All); err != nil {
		fail(w, http.StatusInternalServerError, "标记已读失败")
		return
	}
	_, unread, _ := a.st.ListInAppNotifications(u.ID, 1)
	ok(w, J{"unread_count": unread})
}

// GET /api/user/preferences
func (a *API) handleUserGetPreferences(w http.ResponseWriter, r *http.Request) {
	u := a.currentUser(r)
	if u == nil {
		fail(w, http.StatusUnauthorized, "未登录")
		return
	}
	colorway, err := a.st.GetUserColorway(u.ID)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取偏好设置失败")
		return
	}
	ok(w, J{"colorway": colorway})
}

// PUT /api/user/preferences
func (a *API) handleUserPutPreferences(w http.ResponseWriter, r *http.Request) {
	u := a.currentUser(r)
	if u == nil {
		fail(w, http.StatusUnauthorized, "未登录")
		return
	}
	var req struct {
		Colorway string `json:"colorway"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	if err := a.st.SetUserColorway(u.ID, req.Colorway); err != nil {
		fail(w, http.StatusInternalServerError, "保存偏好设置失败")
		return
	}
	ok(w, J{"colorway": req.Colorway})
}
