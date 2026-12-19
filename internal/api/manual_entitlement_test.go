package api

import (
	"fmt"
	"net/http"
	"testing"
	"time"

	"qingzhou/internal/store"
)

func TestManualEntitlementHTTPAdminGateAndExpiry(t *testing.T) {
	a, st := newUserEditAPI(t)
	uid, err := st.CreateUser(store.NewUser{Username: "managed-allowance", PasswordHash: "h"})
	if err != nil {
		t.Fatal(err)
	}
	admin, err := st.CreateUser(store.NewUser{Username: "allowance-admin", PasswordHash: "h", Role: "admin"})
	if err != nil {
		t.Fatal(err)
	}
	before := time.Now().Unix() + 86400
	if w := putUser(a, uid, fmt.Sprintf(`{"manual_enabled":true,"manual_traffic":1048576,"manual_expiry":%d}`, before)); w.Code != 200 {
		t.Fatalf("fixture grant=%d %s", w.Code, w.Body.String())
	}
	rows, err := st.ListBuckets(uid)
	if err != nil || len(rows) != 1 {
		t.Fatalf("missing fixture bucket: %v %v", rows, err)
	}
	base := fmt.Sprintf("/api/admin/users/%d/plans", uid)
	path := fmt.Sprintf("%s/%d/entitlement", base, rows[0].ID)
	expiry := before + 86400
	body := fmt.Sprintf(`{"operation_id":"1234567890abcdef1234567890abcdef","expected_used":0,"expected_expiry":%d,"expiry_at":%d}`, before, expiry)
	if w := pointCodeRequest(t, a, st, uid, "user", http.MethodPost, path, body); w.Code != 403 {
		t.Fatalf("user updated protected admin grant: %d %s", w.Code, w.Body.String())
	}
	if w := pointCodeRequest(t, a, st, admin, "admin", http.MethodPost, path, body); w.Code != 200 {
		t.Fatalf("admin unable to update: %d %s", w.Code, w.Body.String())
	}
	rows, err = st.ListBuckets(uid)
	if err != nil || len(rows) != 1 || rows[0].ExpiryAt != expiry || rows[0].TrafficLimit != 1048576 {
		t.Fatalf("wrong updated bucket: %v %v", rows, err)
	}
	if w := pointCodeRequest(t, a, st, admin, "admin", http.MethodPost, path, body); w.Code != 409 {
		t.Fatalf("retry was not safely blocked: %d %s", w.Code, w.Body.String())
	}
}
