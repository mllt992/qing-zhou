package api

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"qingzhou/internal/store"
)

func TestAdminRegCodePages(t *testing.T) {
	a, st := newUserEditAPI(t)
	admin, err := st.CreateUser(store.NewUser{Username: "issuer", PasswordHash: "x", Role: "admin"})
	if err != nil {
		t.Fatal(err)
	}
	_, err = st.DB().Exec(`
 WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<10000)
 INSERT INTO reg_codes(id,code,note,created_at,max_uses,used,enabled)
 SELECT i,printf('FIXTURE%05d',i),CASE WHEN i=1 THEN '末页' ELSE '初始化' END,1,
 CASE WHEN i=1 THEN 0 ELSE 1 END,CASE i WHEN 1 THEN 10000 WHEN 2 THEN 1 ELSE 0 END,i!=3 FROM seq;
 WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<10000)
 INSERT INTO reg_code_uses(code_id,user_id,username,email,used_at)
 SELECT 1,i,'Reader-'||i,'snapshot@example.test',1 FROM seq;
 INSERT INTO reg_code_user_groups(code_id,group_id) VALUES (1,42),(10000,77);`)
	if err != nil {
		t.Fatal(err)
	}
	fetch := func(path string, want int) string {
		t.Helper()
		r := pointCodeRequest(t, a, st, admin, "admin", "GET", "/api/admin/reg-codes"+path, "")
		if r.Code != want {
			t.Fatalf("%s returned %d: %.120s", path, r.Code, r.Body.String())
		}
		return r.Body.String()
	}
	list := func(path string, total int64, n int) []*store.RegCode {
		t.Helper()
		raw := fetch(path, 200)
		var data struct {
			Data store.RegCodePage[*store.RegCode]
		}
		if err := json.Unmarshal([]byte(raw), &data); err != nil || len(data.Data.Items) != n || data.Data.Total != total || strings.Contains(raw, "snapshot@example") || len(raw) > 20000 {
			t.Fatalf("unexpected page: %s %d %d %d %v", path, len(raw), len(data.Data.Items), data.Data.Total, err)
		}
		return data.Data.Items
	}
	first := list("", 10000, 20)
	if first[0].ID != 10000 || first[19].ID != 9981 || fmt.Sprint(first[0].GroupIDs) != "[77]" {
		t.Fatal("unexpected page or groups")
	}
	if list("?page=2&page_size=20", 10000, 20)[0].ID != 9980 {
		t.Fatal("overlapping pages")
	}
	for _, q := range []string{"末页", "fixture00001", "SNAPSHOT", "reader-"} {
		if item := list("?status=available&q="+q, 1, 1)[0]; item.ID != 1 || fmt.Sprint(item.GroupIDs) != "[42]" {
			t.Fatal(item)
		}
	}
	list("?q=%25", 0, 0)
	list("?status=available", 9998, 20)
	list("?status=exhausted", 1, 1)
	list("?status=disabled", 1, 1)
	for _, p := range []string{"?page_size=101", "?page=-1", "?status=missing", "/1/uses?page_size=0", "/invalid/uses"} {
		fetch(p, 400)
	}
	for _, page := range []int{1, 2, 500} {
		raw := fetch(fmt.Sprintf("/1/uses?page=%d", page), 200)
		var data struct {
			Data store.RegCodePage[store.RegCodeUse]
		}
		if err := json.Unmarshal([]byte(raw), &data); err != nil || len(data.Data.Items) != 20 || data.Data.Total != 10000 || len(raw) > 10000 {
			t.Fatal(page, len(raw), err)
		}
		for i, u := range data.Data.Items {
			if int(u.UserID) != 10000-(page-1)*20-i {
				t.Fatal(page, i, u)
			}
		}
	}
	if raw := fetch("/2/uses", 200); !strings.Contains(raw, `"items":[]`) {
		t.Fatal(raw)
	}
}
