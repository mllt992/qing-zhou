package store

import "testing"

func TestAdminOrderPageSearchAndGroupingUsesAllHistory(t *testing.T) {
	st := newAlertStore(t)
	user, err := st.CreateUser(NewUser{Username: "orders-admin-fixture", PasswordHash: "x"})
	if err != nil {
		t.Fatal(err)
	}
	tx, err := st.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	for i := 1; i <= 321; i++ {
		snap, status := `{"name":"常规套餐","type":"plan"}`, "paid"
		if i == 1 {
			snap, status = `{"name":"早期套餐","type":"plan"}`, "refunded"
		}
		if i == 2 {
			snap = "旧格式"
		}
		if _, err := tx.Exec("INSERT INTO orders(id,user_id,package_id,package_snapshot,price_points,status,created_at) VALUES(?,?,1,?,3,?,1)", i, user, snap, status); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	rows, total, _, err := st.ListOrdersAdminPage("早期套餐", "", "", false, 20, 0)
	if err != nil || total != 1 || len(rows) != 1 || rows[0].ID != 1 {
		t.Fatalf("legacy order search: %v, total=%d, err=%v", rows, total, err)
	}
	rows, total, _, err = st.ListOrdersAdminPage("orders-admin-fixture", "", "", false, 20, 20)
	if err != nil || total != 321 || len(rows) != 20 || rows[0].ID != 301 {
		t.Fatalf("page 2 rows=%d, total=%d, err=%v", len(rows), total, err)
	}
	_, _, groups, err := st.ListOrdersAdminPage("", "status", "", false, 20, 0)
	if err != nil || len(groups) != 2 || groups[0].Key != "paid" || groups[0].Count != 320 || groups[0].Points != 960 {
		t.Fatalf("groups=%v, err=%v", groups, err)
	}
	rows, total, _, err = st.ListOrdersAdminPage("", "package", "未分类", true, 20, 0)
	if err != nil || total != 1 || len(rows) != 1 || rows[0].ID != 2 {
		t.Fatalf("invalid historical snapshot: rows=%v total=%d err=%v", rows, total, err)
	}
}
