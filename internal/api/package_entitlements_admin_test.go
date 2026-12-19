package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"qingzhou/internal/store"
)

func TestAdminPackageEntitlementsRoute(t *testing.T) {
	app, router, admin, user, _, _ := newThemeTestAPI(t)
	bob, err := app.st.UserByUsername("bob")
	if err != nil || bob == nil {
		t.Fatalf("fixture bob=%v, err=%v", bob, err)
	}
	second, err := app.st.CreateUser(store.NewUser{
		Username: "second", Email: "second@example.com", Remark: "备注可查", PasswordHash: "fixture",
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, member := range []struct {
		id   int64
		name string
	}{{bob.ID, "bob"}, {second, "second"}} {
		if err := app.st.EnsureWelcomeBucket(member.id, member.name, 1<<30, time.Now().Add(time.Hour).Unix()); err != nil {
			t.Fatal(err)
		}
		if err := app.st.EnsureFreeBucket(member.id, member.name); err != nil {
			t.Fatal(err)
		}
	}
	get := func(token, query string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/api/admin/package-entitlements"+query, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}
	if got := get(user, "").Code; got != http.StatusForbidden {
		t.Fatalf("expected 403 for non-admin, got %d", got)
	}
	assertPage := func(query string, total, page, size int, want ...int64) {
		t.Helper()
		rec := get(admin, query)
		var result struct {
			Data struct {
				Items    []store.PackageEntitlement `json:"items"`
				Page     int                        `json:"page"`
				Total    int                        `json:"total"`
				PageSize int                        `json:"page_size"`
			} `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil || rec.Code != http.StatusOK {
			t.Fatalf("response HTTP %d: %s (%v)", rec.Code, rec.Body.String(), err)
		}
		data := result.Data
		if data.Total != total || data.Page != page || data.PageSize != size || len(data.Items) != len(want) {
			t.Fatalf("unexpected page: %+v", data)
		}
		for i := range want {
			if data.Items[i].UserID != want[i] || data.Items[i].Status != "active" {
				t.Fatalf("unexpected item %d: %+v", i, data.Items[i])
			}
		}
		if strings.Contains(rec.Body.String(), "client_secret") || strings.Contains(rec.Body.String(), "proxy_password") {
			t.Fatal("admin list projection exposed unnecessary credentials")
		}
	}
	assertPage("", 2, 1, 20, second, bob.ID)
	assertPage("?page_size=1", 2, 1, 1, second)
	assertPage("?page=2&page_size=1", 2, 2, 1, bob.ID)
	assertPage("?page=99&page_size=1", 2, 2, 1, bob.ID)
	assertPage("?q=%E5%A4%87%E6%B3%A8%E5%8F%AF%E6%9F%A5", 1, 1, 20, second)
	assertPage("?q=bob%40example.com&page_size=100000", 1, 1, 20, bob.ID)
	assertPage("?q=missing", 0, 1, 20)
}
