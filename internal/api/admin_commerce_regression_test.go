package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"testing"

	"qingzhou/internal/store"
)

func TestAdminOrderSelectionAndPackageRetirePreview(t *testing.T) {
	a, st := newUserEditAPI(t)
	user := func(name, role string) int64 {
		t.Helper()
		id, err := st.CreateUser(store.NewUser{Username: name, PasswordHash: "h", Role: role})
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	admin, purchaser, other := user("commerce-admin", "admin"), user("commerce-user", "user"), user("else", "user")
	pkg, err := st.CreatePackage(store.Package{Name: "测试商品", Type: "plan", DurationDays: 30, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	otherPkg, err := st.CreatePackage(store.Package{Name: "其他", Type: "plan", DurationDays: 30, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	var wanted []int64
	for i := 1; i <= 35; i++ {
		name, status, uid := "测试商品", "success", purchaser
		if i == 33 {
			status = "refunded"
		}
		if i == 34 {
			name = "其他"
		}
		if i == 35 {
			uid = other
		}
		if _, err := st.DB().Exec(`INSERT INTO orders(id,user_id,package_id,package_snapshot,price_points,status,created_at)
   VALUES(?,?,?,?,3,?,1)`, i, uid, pkg, fmt.Sprintf(`{"name":%q,"type":"plan"}`, name), status); err != nil {
			t.Fatal(err)
		}
		if i < 33 {
			wanted = append(wanted, int64(i))
		}
	}
	selectPath := "/api/admin/orders?selection=ids&q=commerce-user&status=success&group_by=package&group=测试商品"
	for _, caller := range []struct {
		id   int64
		role string
		code int
	}{
		{purchaser, "user", http.StatusForbidden}, {admin, "admin", http.StatusOK},
	} {
		w := pointCodeRequest(t, a, st, caller.id, caller.role, http.MethodGet, selectPath, "")
		if w.Code != caller.code {
			t.Fatalf("selection status=%d want %d: %s", w.Code, caller.code, w.Body.String())
		}
		if w.Code != 200 {
			continue
		}
		var response struct {
			Data struct {
				IDs []int64 `json:"ids"`
			}
		}
		if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil || !slices.Equal(response.Data.IDs, wanted) {
			t.Fatalf("wanted complete filtered ids %v got %v (%v)", wanted, response.Data.IDs, err)
		}
	}
	ids, oversized, err := st.ListAdminOrderSelection("commerce-user", "package", "测试商品", true, "success", 31)
	if err != nil || !oversized || ids != nil {
		t.Fatalf("no partial result on overflow: %+v %t %v", ids, oversized, err)
	}
	w := pointCodeRequest(t, a, st, admin, "admin", http.MethodGet, "/api/admin/orders?selection=ids&group=alien&status=success", "")
	if w.Code != 400 {
		t.Fatalf("invalid group scope accepted: %d", w.Code)
	}

	for i, row := range []struct{ u, p int64 }{{purchaser, pkg}, {purchaser, pkg}, {other, otherPkg}} {
		if _, err := st.DB().Exec(`INSERT INTO user_plans(user_id,kind,package_id,status,client_name,traffic_limit,created_at,updated_at)
    VALUES(?,'plan',?,'active',?,1000,0,0)`, row.u, row.p, fmt.Sprintf("commerce-hold-%d", i)); err != nil {
			t.Fatal(err)
		}
	}
	path := fmt.Sprintf("/api/admin/packages/%d/retire-preview", pkg)
	w = pointCodeRequest(t, a, st, purchaser, "user", http.MethodGet, path, "")
	if w.Code != 403 {
		t.Fatalf("user read retire preview: %d", w.Code)
	}
	w = pointCodeRequest(t, a, st, admin, "admin", http.MethodGet, path, "")
	var response struct {
		Data struct {
			Holders int `json:"holders"`
		}
	}
	if err := json.Unmarshal(w.Body.Bytes(), &response); w.Code != 200 || err != nil || response.Data.Holders != 1 {
		t.Fatalf("preview expected one distinct holder, got status %d, body %s (%v)", w.Code, w.Body.String(), err)
	}
	w = pointCodeRequest(t, a, st, admin, "admin", http.MethodPost, fmt.Sprintf("/api/admin/packages/%d/retire", pkg), `{"expected_holders":2}`)
	if w.Code != 409 {
		t.Fatalf("stale retirement accepted: %d %s", w.Code, w.Body.String())
	}
	after, err := st.GetPackage(pkg)
	if err != nil || after == nil || !after.Enabled {
		t.Fatalf("stale preview mutated product: %+v (%v)", after, err)
	}
}
