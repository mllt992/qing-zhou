package api

import (
	"encoding/csv"
	"net/http/httptest"
	"strings"
	"testing"

	"qingzhou/internal/store"
)

func readCommerceCSV(t *testing.T, w *httptest.ResponseRecorder) [][]string {
	t.Helper()
	if w.Code != 200 || !strings.HasPrefix(w.Header().Get("Content-Type"), "text/csv") || !strings.Contains(w.Header().Get("Cache-Control"), "no-store") || !strings.HasPrefix(w.Body.String(), "\ufeff") {
		t.Fatalf("CSV response: %d %s", w.Code, w.Body.String())
	}
	rows, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(w.Body.String(), "\ufeff"))).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	return rows
}

func TestCodeBatchCSVAndDisable(t *testing.T) {
	a, st := newUserEditAPI(t)
	uid, _ := st.CreateUser(store.NewUser{Username: "redeemer", PasswordHash: "x"})
	admin, _ := st.CreateUser(store.NewUser{Username: "issuer", PasswordHash: "x", Role: "admin"})
	// An empty group selector must not prevent issuing ungrouped invites.
	if w := pointCodeRequest(t, a, st, admin, "admin", "GET", "/api/admin/user-groups", ""); w.Code != 200 || !strings.Contains(w.Body.String(), `"data":[]`) {
		t.Fatal(w.Code, w.Body.String())
	}
	if w := pointCodeRequest(t, a, st, admin, "admin", "POST", "/api/admin/reg-codes/generate", `{"count":2,"group_ids":[999]}`); w.Code != 409 {
		t.Fatal(w.Code, w.Body.String())
	}
	if rows, err := st.ListRegCodes(); err != nil || len(rows) > 0 {
		t.Fatal("stale user group selection produced ungrouped invites")
	}
	codes, err := st.GeneratePointCodes(admin, 200, 4, 30, "=1+2")
	if err != nil {
		t.Fatal(err)
	}
	// Push this batch off the first page, with the same metadata.
	others, err := st.GeneratePointCodes(admin, 200, 100, 30, "=1+2")
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := st.RedeemPointCode(uid, codes[0].Code); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB().Exec("UPDATE point_codes SET expires_at=1 WHERE id=?", codes[1].ID); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DisablePointCodes([]int64{codes[2].ID}); err != nil {
		t.Fatal(err)
	}
	regs, err := st.GenerateRegCodes(2, 2, "+note", nil)
	if err != nil {
		t.Fatal(err)
	}
	otherRegs, err := st.GenerateRegCodes(1, 2, "+note", nil)
	if err != nil {
		t.Fatal(err)
	}
	id, ok := st.ConsumeRegCode(regs[0])
	if !ok {
		t.Fatal("reg code not consumable")
	}
	if _, ok = st.ConsumeRegCode(regs[1]); !ok {
		t.Fatal("reg code not consumable")
	}
	if _, ok = st.ConsumeRegCode(regs[1]); !ok {
		t.Fatal("reg code not consumable")
	}
	const prefix = "/api/admin/code-batches/"
	point := prefix + "point/" + itoa(codes[0].BatchID)
	reg := prefix + "reg/" + itoa(id)
	const confirm = `{"confirm":true}`
	for _, p := range []string{point, reg} {
		for _, action := range []string{"/export", "/disable"} {
			method := "GET"
			if action == "/disable" {
				method = "POST"
			}
			if w := pointCodeRequest(t, a, st, uid, "user", method, p+action, confirm); w.Code != 403 {
				t.Fatal(w.Code)
			}
		}
		if w := pointCodeRequest(t, a, st, admin, "admin", "POST", p+"/disable", "{}"); w.Code != 400 {
			t.Fatal(w.Code)
		}
	}
	for _, invalid := range []string{"reg/0", "point/-1", "other/1", "point/99999999999999999999999"} {
		if w := pointCodeRequest(t, a, st, admin, "admin", "POST", prefix+invalid+"/disable", confirm); w.Code != 400 {
			t.Fatal(w.Code)
		}
	}
	w := pointCodeRequest(t, a, st, admin, "admin", "GET", point+"/export", "")
	rows := readCommerceCSV(t, w)
	if len(rows) != 5 || rows[1][2] != codes[3].Hint || rows[4][4] != "已核销" || rows[1][7] != "'=1+2" || strings.Contains(w.Body.String(), codes[0].Code) || strings.Contains(w.Body.String(), "code_hash") {
		t.Fatal("point CSV scope or privacy")
	}
	rows = readCommerceCSV(t, pointCodeRequest(t, a, st, admin, "admin", "GET", reg+"/export", ""))
	if len(rows) != 3 || rows[1][5] != "已用尽" || rows[2][2] != regs[0] || rows[2][7] != "'+note" {
		t.Fatalf("reg CSV: %v", rows)
	}
	for _, p := range []string{point, reg} {
		for _, want := range []string{`"disabled":1`, `"disabled":0`} {
			w := pointCodeRequest(t, a, st, admin, "admin", "POST", p+"/disable", confirm)
			if w.Code != 200 || !strings.Contains(w.Body.String(), want) {
				t.Fatal(w.Code, w.Body.String())
			}
		}
	}
	if _, ok := st.RegCodeRedeemable(regs[0]); ok {
		t.Fatal("partially consumed reg code still enabled")
	}
	if _, ok := st.RegCodeRedeemable(otherRegs[0]); !ok {
		t.Fatal("other reg code disabled")
	}
	if _, _, err := st.RedeemPointCode(uid, codes[3].Code); err != store.ErrPointCodeDisabled {
		t.Fatal(err)
	}
	if _, _, err := st.RedeemPointCode(uid, others[0].Code); err != nil {
		t.Fatal(err)
	}
	rows = readCommerceCSV(t, pointCodeRequest(t, a, st, admin, "admin", "GET", point+"/export", ""))
	if rows[1][4] != "已停用" || rows[3][4] != "已过期" || rows[4][4] != "已核销" {
		t.Fatal("wrong states")
	}
}

func TestUserOrdersCSVFilteredAcrossPages(t *testing.T) {
	a, st := newUserEditAPI(t)
	uid, _ := st.CreateUser(store.NewUser{Username: "buyer", PasswordHash: "x"})
	other, _ := st.CreateUser(store.NewUser{Username: "other", PasswordHash: "x"})
	_, err := st.DB().Exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<202)
       INSERT INTO orders(user_id,package_id,package_snapshot,price_points,status,created_at)
       SELECT ?,1,'{"name":"普通套餐","type":"plan"}',100,'success',42 FROM n`, uid)
	if err != nil {
		t.Fatal(err)
	}
	_, err = st.DB().Exec(`INSERT INTO orders(user_id,package_id,package_snapshot,price_points,status,created_at,refunded_points,refunded_at) VALUES
       (?,2,'{"name":"私有流量","type":"traffic"}',200,'refunded',43,70,44),
       (?,2,'{"name":"  @流量,包","type":"traffic"}',200,'refunded',43,70,44),
       (?,2,'{"name":"取消流量","type":"traffic"}',200,'cancelled',45,0,0)`, other, uid, uid)
	if err != nil {
		t.Fatal(err)
	}
	const path = "/api/user/orders/export"
	if w := pointCodeRequest(t, a, st, 0, "", "GET", path, ""); w.Code != 401 {
		t.Fatal(w.Code)
	}
	w := pointCodeRequest(t, a, st, uid, "user", "GET", path+"?page=2&page_size=10&user_id="+itoa(other), "")
	rows := readCommerceCSV(t, w)
	if len(rows) != 205 || strings.Contains(w.Body.String(), "私有") || rows[1][4] != "0" || rows[3][6] != "100" {
		t.Fatalf("wrong export scope: %d", len(rows))
	}
	rows = readCommerceCSV(t, pointCodeRequest(t, a, st, uid, "user", "GET", path+"?status=refunded&type=traffic&q=流量", ""))
	if len(rows) != 2 || rows[1][2] != "'  @流量,包" || rows[1][4] != "200" || rows[1][5] != "70" || rows[1][6] != "130" || rows[1][7] == "" {
		t.Fatalf("refund CSV: %v", rows)
	}
}
