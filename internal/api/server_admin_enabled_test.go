package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"

	"qingzhou/internal/store"
)

func TestAdminServerCreateHonorsExplicitDisabled(t *testing.T) {
	a, st := newUserEditAPI(t)
	uid, err := st.CreateUser(store.NewUser{Username: "server-form-admin", PasswordHash: "fixture", Role: "admin"})
	if err != nil {
		t.Fatal(err)
	}
	for i, tc := range []struct {
		field string
		want  bool
	}{{"", true}, {`,"enabled":true`, true}, {`,"enabled":false`, false}} {
		body := fmt.Sprintf(`{"name":"fixture %d","host":"192.0.2.%d"%s}`, i, i+1, tc.field)
		r := pointCodeRequest(t, a, st, uid, "admin", http.MethodPost, "/api/admin/servers", body)
		if r.Code != 200 {
			t.Fatalf("create %d: status %d: %s", i, r.Code, r.Body.String())
		}
		var response struct {
			Data store.Server
		}
		if err := json.Unmarshal(r.Body.Bytes(), &response); err != nil || response.Data.ID == 0 || response.Data.Enabled != tc.want {
			t.Fatalf("create %d: unexpectedly returned %s (decode=%v)", i, r.Body.String(), err)
		}
	}
	rows, err := st.ListServers()
	if err != nil || len(rows) != 3 {
		t.Fatalf("reading created rows: count %d, error %v", len(rows), err)
	}
	for _, row := range rows {
		if row.Enabled != (row.Name != "fixture 2") {
			t.Fatalf("server %s: unexpected enabled=%v", row.Name, row.Enabled)
		}
	}
}
