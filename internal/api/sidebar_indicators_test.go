package api

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"qingzhou/internal/store"
)

func TestSidebarIndicatorsRespectRoleReadStateAndPreferences(t *testing.T) {
	a, s := newUserEditAPI(t)
	u, _ := s.CreateUser(store.NewUser{Username: "badge-owner", PasswordHash: "x"})
	other, _ := s.CreateUser(store.NewUser{Username: "badge-other", PasswordHash: "x"})
	admin, _ := s.CreateUser(store.NewUser{Username: "badge-admin", PasswordHash: "x", Role: "admin"})
	ticket, err := s.CreateTicket(u, "badge-owner", "subject", "other", "normal", "body")
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := s.CreateInAppNotification(u, "reply", "body", "ticket", ticket.ID); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.CreateInAppNotification(u, "only mine", "body", "notice", 0); err != nil {
		t.Fatal(err)
	}
	if err := s.CreateInAppNotification(other, "only other", "body", "notice", 0); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateAnnouncement(store.Announcement{Title: "public", Enabled: true}); err != nil {
		t.Fatal(err)
	}
	now := time.Now().Unix()
	for _, item := range []store.Announcement{
		{Title: "expired", Enabled: true, EndAt: now - 60},
		{Title: "scheduled", Enabled: true, StartAt: now + 60},
		{Title: "disabled", Enabled: false},
	} {
		if _, err := s.CreateAnnouncement(item); err != nil {
			t.Fatal(err)
		}
	}
	check := func(uid int64, role, path string, status int, unread, tickets int) {
		t.Helper()
		w := pointCodeRequest(t, a, s, uid, role, http.MethodGet, path, "")
		if w.Code != status {
			t.Fatalf("%d %s", w.Code, w.Body.String())
		}
		if status != 200 {
			return
		}
		var got struct {
			Data map[string]int `json:"data"`
		}
		if e := json.Unmarshal(w.Body.Bytes(), &got); e != nil || got.Data["unread"] != unread || got.Data["tickets"] != tickets {
			t.Fatalf("result %s: %v", w.Body.String(), e)
		}
	}
	path := "/api/user/sidebar-indicators"
	check(0, "", path, 401, 0, 0)
	check(u, "user", "/api/admin/sidebar-indicators", 403, 0, 0)
	check(u, "user", path, 200, 2, 1)
	check(other, "user", path, 200, 2, 0)
	check(admin, "admin", "/api/admin/sidebar-indicators", 200, 0, 1)
	if err := s.MarkInAppNotificationsRead(u, nil, true); err != nil {
		t.Fatal(err)
	}
	check(u, "user", path, 200, 1, 0)
	if err := s.CreateInAppNotification(u, "new reply", "body", "ticket", ticket.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.SetTicketStatus(ticket.ID, "closed"); err != nil {
		t.Fatal(err)
	}
	check(u, "user", path, 200, 1, 0)
	check(admin, "admin", "/api/admin/sidebar-indicators", 200, 0, 0)
	if err := s.SetSetting("sidebar_show_unread", "false"); err != nil {
		t.Fatal(err)
	}
	check(u, "user", path, 200, 0, 0)
}
