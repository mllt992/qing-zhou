package api

import (
	"net/http"
	"time"
)

var sidebarSettingKeys = []string{"sidebar_show_unread", "sidebar_show_tickets", "sidebar_show_updates"}

func (a *API) sidebarIndicatorEnabled(key string) bool {
	v, err := a.st.GetSetting(key)
	return err == nil && (v == "" || v == "true" || v == "1")
}

func (a *API) handleUserSidebarIndicators(w http.ResponseWriter, r *http.Request) {
	uid, _ := r.Context().Value(ctxUserID).(int64)
	if uid <= 0 {
		fail(w, http.StatusUnauthorized, "请先登录")
		return
	}
	showUnread := a.sidebarIndicatorEnabled("sidebar_show_unread")
	showTickets := a.sidebarIndicatorEnabled("sidebar_show_tickets")
	var announcements, notices, tickets int64
	db := a.st.DB()
	if showUnread {
		now := time.Now().Unix()
		if err := db.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM announcements a
			WHERE a.enabled=1 AND (a.start_at=0 OR a.start_at<=?) AND (a.end_at=0 OR a.end_at>?)
			AND NOT EXISTS(SELECT 1 FROM announcement_reads ar WHERE ar.announcement_id=a.id AND ar.user_id=?)`,
			now, now, uid).Scan(&announcements); err != nil {
			fail(w, http.StatusInternalServerError, "读取侧栏提醒失败")
			return
		}
	}
	if showUnread || showTickets {
		// Each outstanding ticket contributes at most one badge unit. Its reply
		// notices are not also counted in the inbox badge when the ticket badge
		// is enabled. Closed or deleted tickets no longer need sidebar attention.
		if err := db.QueryRowContext(r.Context(), `SELECT
			COUNT(CASE WHEN n.category<>'ticket' OR (?=0 AND t.id IS NOT NULL AND t.status<>'closed') THEN 1 END),
			COUNT(DISTINCT CASE WHEN t.status<>'closed' THEN t.id END)
			FROM in_app_notifications n LEFT JOIN tickets t ON n.category='ticket'
			AND t.id=n.source_id AND t.user_id=n.user_id WHERE n.user_id=? AND n.read_at=0`, showTickets, uid).Scan(&notices, &tickets); err != nil {
			fail(w, http.StatusInternalServerError, "读取侧栏提醒失败")
			return
		}
	}
	if !showUnread {
		notices = 0
	}
	if !showTickets {
		tickets = 0
	}
	w.Header().Set("Cache-Control", "private, no-store")
	ok(w, J{"unread": announcements + notices, "tickets": tickets})
}

func (a *API) handleAdminSidebarIndicators(w http.ResponseWriter, r *http.Request) {
	var tickets int64
	if a.sidebarIndicatorEnabled("sidebar_show_tickets") {
		if err := a.st.DB().QueryRowContext(r.Context(), `SELECT COUNT(*) FROM tickets WHERE status='open'`).Scan(&tickets); err != nil {
			fail(w, http.StatusInternalServerError, "读取侧栏提醒失败")
			return
		}
	}
	w.Header().Set("Cache-Control", "private, no-store")
	ok(w, J{"tickets": tickets})
}
