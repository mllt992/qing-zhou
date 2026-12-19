package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"qingzhou/internal/store"
)

func TestAdminUsersTelegramIndicatorOnlyForBrowserAdminAndRealBinding(t *testing.T) {
	a, st := newUserEditAPI(t)
	create := func(name, role string) int64 {
		t.Helper()
		id, err := st.CreateUser(store.NewUser{Username: name, PasswordHash: "h", Role: role})
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	admin, bound, unbound := create("indicator-admin", "admin"), create("bot-bound", "user"), create("contact-only", "user")
	if err := st.BindTelegram(bound, 927364, 847362, "private_tg_name", "Private TG"); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB().Exec(`UPDATE users SET contact_telegram=? WHERE id=?`, "contact_only_text", unbound); err != nil {
		t.Fatal(err)
	}
	parse := func(w *httptest.ResponseRecorder, code int) map[string]map[string]any {
		t.Helper()
		if w.Code != code {
			t.Fatalf("status %d want %d: %s", w.Code, code, w.Body.String())
		}
		if code != http.StatusOK {
			return nil
		}
		var out struct{ Data []map[string]any }
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		byName := make(map[string]map[string]any)
		for _, entry := range out.Data {
			for _, field := range []string{"telegram_id", "chat_id", "telegram_username", "contact_telegram", "first_name"} {
				if _, exists := entry[field]; exists {
					t.Fatalf("private Telegram field leaked: %s", field)
				}
			}
			byName[entry["username"].(string)] = entry
		}
		return byName
	}
	const path = "/api/admin/users"
	parse(pointCodeRequest(t, a, st, bound, "user", http.MethodGet, path, ""), 403)
	adminRows := parse(pointCodeRequest(t, a, st, admin, "admin", http.MethodGet, path, ""), 200)
	if adminRows["bot-bound"]["telegram_bot_bound"] != true || adminRows["contact-only"]["telegram_bot_bound"] != false {
		t.Fatalf("expected only the real binding to count: %+v", adminRows)
	}

	token, _, err := st.CreateAPIToken("scoped-list-test", []string{"users:read"}, admin, 0)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodGet, path, nil)
	req.Header.Set("Authorization", "Bearer "+token)
	w := httptest.NewRecorder()
	req.RemoteAddr = "127.0.0.1:1234"
	a.Router().ServeHTTP(w, req)
	for _, row := range parse(w, 200) {
		if _, exists := row["telegram_bot_bound"]; exists {
			t.Fatal("scoped machine token got browser-only binding information")
		}
	}

	if err := st.UnbindTelegram(bound); err != nil {
		t.Fatal(err)
	}
	reloaded := parse(pointCodeRequest(t, a, st, admin, "admin", http.MethodGet, path, ""), 200)
	if reloaded["bot-bound"]["telegram_bot_bound"] != false {
		t.Fatal("unbound user still flagged")
	}
}
