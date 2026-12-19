package api

import (
	"net/http"
	"testing"
	"time"

	"qingzhou/internal/store"
)

func TestAdminLogicalNodeUsageRouteAndScope(t *testing.T) {
	a, st := newUserEditAPI(t)
	u, _ := st.CreateUser(store.NewUser{Username: "node-user", PasswordHash: "x"})
	admin, _ := st.CreateUser(store.NewUser{Username: "node-admin", PasswordHash: "x", Role: "admin"})
	path := "/api/admin/stats/usage/nodes"
	for _, c := range []struct {
		id          int64
		role, query string
		status      int
	}{
		{0, "", "", 401}, {u, "user", "", 403}, {admin, "admin", "?preset=90d", 200},
		{admin, "admin", "?packages=1", 400}, {admin, "admin", "?server=1", 400},
		{admin, "admin", "?users=-1", 400}, {admin, "admin", "?preset=total", 400},
		{admin, "admin", "?preset=custom&from=1900-01-01&to=1900-01-02", 400},
		{admin, "admin", "?preset=custom&from=1900-01-01&to=" + time.Now().UTC().Format("2006-01-02"), 200},
	} {
		w := pointCodeRequest(t, a, st, c.id, c.role, http.MethodGet, path+c.query, "")
		if w.Code != c.status {
			t.Fatalf("%s: got %d want %d (%s)", c.query, w.Code, c.status, w.Body.String())
		}
	}
}
