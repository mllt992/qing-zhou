package api

import (
	"qingzhou/internal/store"
	"strings"
	"testing"
	"time"
)

func TestAdminAlertArchiveControls(t *testing.T) {
	a, st := newUserEditAPI(t)
	uid, err := st.CreateUser(store.NewUser{Username: "monitor", PasswordHash: "x", Role: "admin"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB().Exec(`INSERT INTO server_alerts(server_id,type,message,ts,read,resolved,resolved_at) VALUES (1,'offline','legacy',1,1,1,1)`); err != nil {
		t.Fatal(err)
	}
	check := func(method, path, body string, status int, contains string) {
		t.Helper()
		w := pointCodeRequest(t, a, st, uid, "admin", method, "/api/admin/monitor/alerts"+path, body)
		if w.Code != status || !strings.Contains(w.Body.String(), contains) {
			t.Fatal(path, w.Code, w.Body.String())
		}
	}
	check("GET", "/archive-preview", "", 200, `"candidates":1`)
	check("PUT", "/1/retention", "{}", 400, "")
	check("PUT", "/1/retention", `{"retained":true}`, 200, `"retained":true`)
	check("GET", "/archive-preview", "", 200, `"candidates":0`)
	check("PUT", "/1/retention", `{"retained":false}`, 200, `"retained":false`)
	if n, err := st.ArchiveServerAlerts(time.Now()); err != nil || n != 1 {
		t.Fatal(n, err)
	}
	check("GET", "?history_page=0", "", 200, `"archived_at":`)
	check("GET", "?before_ts=1&before_id=2", "", 200, "legacy")
	check("GET", "?before_ts=1&before_id=1", "", 200, `"data":[]`)
	check("GET", "?before_id=2", "", 400, "")
	check("GET", "?before_ts=1&before_id=2&unread=1", "", 400, "")
	check("PUT", "/1/retention", `{"retained":true}`, 404, "")
}
