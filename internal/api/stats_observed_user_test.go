package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"qingzhou/internal/store"
)

func TestAdminUserTrafficObservedKeepsOnlyRecordedDays(t *testing.T) {
	a, st := newUserEditAPI(t)
	owner, err := st.CreateUser(store.NewUser{Username: "traffic-admin", PasswordHash: "h", Role: "admin"})
	if err != nil {
		t.Fatal(err)
	}
	user, err := st.CreateUser(store.NewUser{Username: "traffic-reader", PasswordHash: "h"})
	if err != nil {
		t.Fatal(err)
	}
	old := time.Now().AddDate(0, 0, -35).Unix()
	if _, err := st.DB().Exec(`INSERT INTO traffic_samples(user_id,ts,up,down) VALUES(?,?,1,2),(?,?,7,11)`, user, time.Now().Unix(), user, old); err != nil {
		t.Fatal(err)
	}
	read := func(uid int64, role, rangeQuery string, code int) []store.DayTraffic {
		t.Helper()
		path := fmt.Sprintf("/api/admin/stats/user/%d/traffic?%s", user, rangeQuery)
		w := pointCodeRequest(t, a, st, uid, role, http.MethodGet, path, "")
		if w.Code != code {
			t.Fatalf("GET %s = %d want %d: %s", path, w.Code, code, w.Body.String())
		}
		if code != 200 {
			return nil
		}
		var output struct{ Data []store.DayTraffic }
		if err := json.Unmarshal(w.Body.Bytes(), &output); err != nil {
			t.Fatal(err)
		}
		return output.Data
	}
	read(user, "user", "range=90d&observed=1", 403)
	if rows := read(owner, "admin", "range=14d&observed=1", 200); len(rows) != 1 || rows[0].Up != 1 || rows[0].Down != 2 {
		t.Fatalf("14 days: %+v", rows)
	}
	if rows := read(owner, "admin", "range=90d&observed=1", 200); len(rows) != 2 || rows[0].Up != 7 || rows[0].Down != 11 {
		t.Fatalf("90 days: %+v", rows)
	}
	if rows := read(owner, "admin", "range=14d", 200); len(rows) != 14 {
		t.Fatalf("dense legacy response length: %d", len(rows))
	}
}
