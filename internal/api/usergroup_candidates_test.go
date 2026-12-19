package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"qingzhou/internal/store"
)

func TestAdminUserGroupCandidatesFiltersActiveExactPackageAndPaginates(t *testing.T) {
	a, st := newUserEditAPI(t)
	user := func(name, role string) int64 {
		t.Helper()
		id, err := st.CreateUser(store.NewUser{Username: name, PasswordHash: "h", Role: role})
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	admin := user("candidate-admin", "admin")
	group, err := st.CreateUserGroup(store.UserGroup{Name: "候选筛选"})
	if err != nil {
		t.Fatal(err)
	}
	pkg, err := st.CreatePackage(store.Package{Name: "目标套餐", Type: "traffic", Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	other, err := st.CreatePackage(store.Package{Name: "其他套餐", Type: "traffic", Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().Unix()
	add := func(id, packageID int64, status string, expiry, used, period int64, suffix string) {
		t.Helper()
		_, err := st.DB().Exec(`INSERT INTO user_plans
			(user_id, kind, package_id, status, expiry_at, client_name, traffic_limit, used_up, period_days, created_at, updated_at)
			VALUES (?,'plan',?,?,?,?,1000,?,?,0,0)`, id, packageID, status, expiry, fmt.Sprintf("candidate-%d-%s", id, suffix), used, period)
		if err != nil {
			t.Fatal(err)
		}
	}
	member := user("client-member", "user")
	if err := st.SetGroupMembers(group, []int64{member}); err != nil {
		t.Fatal(err)
	}
	add(member, pkg, "active", now+3600, 0, 0, "member")
	add(admin, pkg, "active", now+3600, 0, 0, "admin")
	add(user("client-queued", "user"), pkg, "queued", 0, 0, 0, "queued")
	add(user("client-expired", "user"), pkg, "active", now-1, 0, 0, "expired")
	add(user("client-other-only", "user"), other, "active", 0, 0, 0, "other")
	add(user("client-exhausted", "user"), pkg, "active", now+3600, 1000, 0, "exhausted")
	add(user("outside-search", "user"), pkg, "active", 0, 0, 0, "outside")
	var matched []int64
	for i := 0; i < 21; i++ {
		id := user(fmt.Sprintf("client-good-%02d", i), "user")
		matched = append(matched, id)
		if i == 0 {
			add(id, pkg, "active", now+3600, 1000, 30, "periodic")
			add(id, other, "active", 0, 0, 0, "extra")
		} else {
			add(id, pkg, "active", 0, 0, 0, "primary")
		}
		if i == 20 {
			add(id, pkg, "active", 0, 0, 0, "duplicate")
		}
	}
	type result struct {
		Rows []struct {
			ID int64 `json:"id"`
		} `json:"rows"`
		Total    int `json:"total"`
		PageSize int `json:"page_size"`
	}
	read := func(caller int64, role string, page, code int) result {
		t.Helper()
		path := fmt.Sprintf("/api/admin/user-groups/%d/candidates?q=client&package_id=%d&page=%d", group, pkg, page)
		w := pointCodeRequest(t, a, st, caller, role, http.MethodGet, path, "")
		if w.Code != code {
			t.Fatalf("%s = %d want %d: %s", path, w.Code, code, w.Body.String())
		}
		var envelope struct{ Data result }
		if code == 200 {
			if err := json.Unmarshal(w.Body.Bytes(), &envelope); err != nil {
				t.Fatal(err)
			}
		}
		return envelope.Data
	}
	read(member, "user", 1, 403)
	first, second := read(admin, "admin", 1, 200), read(admin, "admin", 2, 200)
	if first.Total != 21 || second.Total != 21 || first.PageSize != 20 || len(first.Rows) != 20 || len(second.Rows) != 1 {
		t.Fatalf("unexpected candidate pages: %+v %+v", first, second)
	}
	for i, row := range append(first.Rows, second.Rows...) {
		if row.ID != matched[len(matched)-1-i] {
			t.Fatalf("candidate %d = %d, want %d", i, row.ID, matched[len(matched)-1-i])
		}
	}
}
