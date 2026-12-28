package api

import (
	"encoding/json"
	"net/http"
	"testing"

	"qingzhou/internal/store"
)

func TestNotificationHistoryCursorAndUnread(t *testing.T) {
	a, st := newUserEditAPI(t)
	user := func(name string) int64 {
		uid, err := st.CreateUser(store.NewUser{Username: name, PasswordHash: "test", Email: name + "@example.com", EmailVerified: true})
		if err != nil {
			t.Fatal(err)
		}
		return uid
	}
	uid, other := user("inbox-owner"), user("other-inbox")
	get := func(query string) store.NotificationPage {
		t.Helper()
		w := userJSON(t, a, uid, http.MethodGet, "/api/user/notifications"+query, "", "", a.handleUserNotifications)
		var response struct{ Data store.NotificationPage }
		if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil || w.Code != 200 {
			t.Fatal(err, w.Code, w.Body.String())
		}
		for _, row := range response.Data.Items {
			if row.UserID != uid {
				t.Fatal("cross-account notification")
			}
		}
		return response.Data
	}
	add := func(userID int64) {
		if err := st.CreateInAppNotification(userID, "历史", "正文", "ticket", 1); err != nil {
			t.Fatal(err)
		}
	}
	if page := get(""); page.HasMore || len(page.Items) != 0 || page.Unread != 0 {
		t.Fatal(page)
	}
	for i := 0; i < 100; i++ {
		add(uid)
	}
	add(other)
	exact := get("")
	if len(exact.Items) != 100 || exact.HasMore || exact.NextBeforeID != 0 || exact.Unread != 100 {
		t.Fatal(exact)
	}
	add(uid)
	first := get("")
	if !first.HasMore || len(first.Items) != 100 || first.NextBeforeID != first.Items[99].ID {
		t.Fatal(first)
	}
	ids := []int64{}
	for _, n := range first.Items {
		ids = append(ids, n.ID)
	}
	if err := st.MarkInAppNotificationsRead(uid, ids, false); err != nil {
		t.Fatal(err)
	}
	if latest := get(""); latest.Unread != 1 || latest.Items[99].ReadAt == 0 {
		t.Fatal(latest)
	}
	unread := get("?unread=1")
	if unread.Unread != 1 || len(unread.Items) != 1 || unread.Items[0].ID != exact.Items[99].ID {
		t.Fatal(unread)
	}
	add(uid)
	second := get("?before_id=" + itoa(first.NextBeforeID))
	if second.HasMore || len(second.Items) != 1 || second.Items[0].ID != unread.Items[0].ID || second.Unread != 2 {
		t.Fatal(second)
	}
	for _, tc := range []struct {
		body  string
		count int64
	}{{`{"ids":[` + itoa(second.Items[0].ID) + `]}`, 1}, {`{"all":true}`, 0}} {
		w := userJSON(t, a, uid, http.MethodPost, "/api/user/notifications/read", "", tc.body, a.handleUserMarkNotificationsRead)
		var response struct{ Data store.NotificationPage }
		if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil || w.Code != 200 || response.Data.Unread != tc.count {
			t.Fatal(err, w.Code, w.Body.String())
		}
	}
	if page := get("?unread=1"); len(page.Items) != 0 || page.Unread != 0 {
		t.Fatal(page)
	}
	if n, err := st.InAppUnreadCount(other); err != nil || n != 1 {
		t.Fatal(err, n)
	}
}
