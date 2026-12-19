package api

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"qingzhou/internal/auth"
	"qingzhou/internal/store"
)

func TestProfileAccessAndBindings(t *testing.T) {
	a, st := newUserEditAPI(t)
	create := func(username, role, email string) int64 {
		t.Helper()
		id, err := st.CreateUser(store.NewUser{Username: username, PasswordHash: "test", Role: role, Email: email, Points: 9})
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	owner := create("owner", "user", "owner@example.com")
	other := create("other", "user", "")
	admin := create("clerk", "admin", "")
	if err := st.BindTelegram(owner, 123456, 987654, "existing_bot_identity", "Stored"); err != nil {
		t.Fatal(err)
	}
	router := a.Router()
	call := func(id int64, method, path, body string, want int) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if id > 0 {
			u, err := st.UserByID(id)
			if err != nil || u == nil {
				t.Fatalf("load user: %v", err)
			}
			jti := fmt.Sprintf("profile-test-%d", id)
			if !st.SessionValid(jti) {
				if err := st.CreateSession(id, jti, "127.0.0.1", "profile-test"); err != nil {
					t.Fatal(err)
				}
			}
			token, err := auth.Issue(a.secret, id, u.Role, jti, time.Hour)
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("%s %s: got %d want %d, %s", method, path, w.Code, want, w.Body.String())
		}
		return w
	}
	read := func(w *httptest.ResponseRecorder) map[string]any {
		t.Helper()
		var out struct{ Data map[string]any }
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		return out.Data
	}
	profile := "/api/user/profile"
	adminUser := fmt.Sprintf("/api/admin/users/%d", owner)
	adminProfile := adminUser + "/profile"
	call(0, "GET", profile, "", 401)
	call(other, "GET", adminProfile, "", 403)
	call(other, "PUT", adminUser, `{"contact_qq":"no"}`, 403)
	call(other, "PUT", profile, `{"user_id":1,"contact_qq":"no"}`, 400)

	empty := read(call(owner, "GET", profile, "", 200))
	if empty["nickname"] != "" || empty["contact_qq"] != "" {
		t.Fatalf("existing user fallback: %#v", empty)
	}
	private := read(call(owner, "PUT", profile, `{"nickname":" 小张 ","contact_qq":"11111","contact_wechat":"private-wx","contact_telegram":"@my_contact"}`, 200))
	if private["nickname"] != "小张" || private["contact_telegram"] != "@my_contact" {
		t.Fatalf("wrong private view: %#v", private)
	}
	if _, ok := private["telegram_bot_bound"]; ok {
		t.Fatal("admin-only status leaked into self profile response")
	}
	if got := read(call(other, "GET", profile+fmt.Sprintf("?user_id=%d", owner), "", 200)); got["contact_qq"] != "" {
		t.Fatalf("another account can read contact: %#v", got)
	}

	before := call(admin, "GET", adminProfile, "", 200)
	got := read(before)
	if got["contact_qq"] != "11111" || got["telegram_bot_bound"] != true || before.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("wrong admin view: %#v", got)
	}
	for _, fragment := range []string{"123456", "987654", "existing_bot_identity"} {
		if strings.Contains(before.Body.String(), fragment) {
			t.Fatal("bot binding identifiers escaped")
		}
	}
	list := call(admin, "GET", "/api/admin/users?q=%E5%B0%8F%E5%BC%A0", "", 200).Body.String()
	if !strings.Contains(list, `"username":"owner"`) || !strings.Contains(list, `"nickname":"小张"`) || strings.Contains(list, "private-wx") {
		t.Fatalf("list search or isolation failed: %s", list)
	}
	call(owner, "PUT", profile, `{"nickname":"display","contact_telegram":"one\ntwo"}`, 400)
	call(admin, "PUT", adminUser, `{"nickname":"管理员备注名","contact_qq":"","contact_telegram":"@replacement"}`, 200)
	updated := read(call(owner, "GET", profile, "", 200))
	if updated["contact_qq"] != "" || updated["contact_wechat"] != "private-wx" || updated["nickname"] != "管理员备注名" {
		t.Fatalf("partial update/clear failed: %#v", updated)
	}
	isBound := read(call(admin, "GET", adminProfile, "", 200))
	if isBound["telegram_bot_bound"] != true || isBound["contact_telegram"] != "@replacement" {
		t.Fatalf("contact changed binding: %#v", isBound)
	}
	bind, _ := st.TelegramBindByUser(owner)
	if bind == nil || bind.ChatID != 987654 || bind.Username != "existing_bot_identity" {
		t.Fatalf("binding mutated: %#v", bind)
	}
	u, _ := st.UserByUsername("owner")
	if u == nil || u.ID != owner || u.Email.String != "owner@example.com" || u.Points != 9 {
		t.Fatalf("profile edit changed account identity: %#v", u)
	}
	byNick, _ := st.UserByUsername("管理员备注名")
	if byNick != nil {
		t.Fatal("nickname became a login identifier")
	}
	call(owner, "PUT", profile, `{"nickname":"","contact_wechat":"","contact_telegram":""}`, 200)
	cleared := read(call(owner, "GET", profile, "", 200))
	if cleared["nickname"] != "" || cleared["contact_wechat"] != "" || cleared["contact_telegram"] != "" {
		t.Fatalf("clear failed: %#v", cleared)
	}
}
