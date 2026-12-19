package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"qingzhou/internal/store"
)

func TestManualNotificationScheduledSnapshotAndInterruptedRestart(t *testing.T) {
	a, s, out := newTelegramAPI(t)
	makeUser := func(name string, chat int64) int64 {
		t.Helper()
		id, err := s.CreateUser(store.NewUser{Username: name, PasswordHash: "x"})
		if err != nil {
			t.Fatal(err)
		}
		if err = s.BindTelegram(id, chat, chat, "", ""); err != nil {
			t.Fatal(err)
		}
		return id
	}
	active := makeUser("still-active", 1001)
	suspended := makeUser("later-suspended", 1002)
	unsure := makeUser("interrupted", 1003)
	future := time.Now().Add(time.Hour).Unix()
	req := func(at int64) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		body := fmt.Sprintf(`{"title":"定时","content":"fake sender only","target_type":"selected","channel":"telegram","user_ids":[%d,%d,%d],"scheduled_at":%d}`, active, suspended, unsure, at)
		a.handleAdminCreateManualNotification(w, httptest.NewRequest(http.MethodPost, "/api/admin/manual-notifications", strings.NewReader(body)))
		return w
	}
	if w := req(time.Now().Add(-time.Minute).Unix()); w.Code != 400 {
		t.Fatalf("past schedule %d: %s", w.Code, w.Body)
	}
	if w := req(time.Now().Add(366 * 24 * time.Hour).Unix()); w.Code != 400 {
		t.Fatalf("schedule too far %d: %s", w.Code, w.Body)
	}
	w := req(future)
	var data struct {
		Data store.ManualNotification `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &data); err != nil || w.Code != 200 || data.Data.ScheduledAt != future || data.Data.Pending != 3 {
		t.Fatalf("enqueue %d %s %v", w.Code, w.Body, err)
	}
	id := data.Data.ID
	if r, err := s.ClaimManualNotificationRecipient(id); err != nil || r != nil {
		t.Fatalf("early claim: %+v %v", r, err)
	}
	a.deliverDueManualNotifications(context.Background())
	if len(*out) != 0 {
		t.Fatalf("early send: %+v", *out)
	}
	makeUser("later-user-not-in-snapshot", 1004)
	if _, err := s.DB().Exec(`UPDATE users SET status='banned' WHERE id=?`, suspended); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB().Exec(`UPDATE manual_notifications SET scheduled_at=? WHERE id=?`, time.Now().Add(-time.Second).Unix(), id); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB().Exec(`UPDATE manual_notification_recipients SET status='sending' WHERE notification_id=? AND user_id=?`, id, unsure); err != nil {
		t.Fatal(err)
	}
	if err := s.FailInterruptedManualNotifications(); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		a.deliverDueManualNotifications(context.Background())
	}
	current, err := s.ManualNotificationByID(id)
	if err != nil || current.Sent != 1 || current.Skipped != 1 || current.Failed != 1 || current.Pending != 0 || len(*out) != 1 || (*out)[0].chat != 1001 {
		t.Fatalf("delivery %+v, out %+v, err %v", current, *out, err)
	}
}
