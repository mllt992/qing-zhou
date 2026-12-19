package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"qingzhou/internal/sbctl"
	"qingzhou/internal/store"
)

func TestAdminServerRetryRequiresAdminAndCannotWiden(t *testing.T) {
	a, router, admin, user, _, _ := newThemeTestAPI(t)
	a.sbctl = sbctl.New(a.st, nil, nil, "{}", "")
	if err := a.st.SetSetting(store.RelayMeteringSetting, "true"); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name   string
		token  string
		id     string
		status int
		detail string
	}{
		{"anonymous", "", "0", http.StatusUnauthorized, ""},
		{"ordinary", user, "0", http.StatusForbidden, ""},
		{"invalid", admin, "invalid", http.StatusBadRequest, "无效的服务器"},
		{"missing", admin, "12345", http.StatusNotFound, "服务器不存在"},
		{"relay cannot expand", admin, "0", http.StatusConflict, "不能单台重试"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/api/admin/servers/"+tc.id+"/rebuild/retry", strings.NewReader("{}"))
			if tc.token != "" {
				req.Header.Set("Authorization", "Bearer "+tc.token)
			}
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			if rec.Code != tc.status || (tc.detail != "" && !strings.Contains(rec.Body.String(), tc.detail)) {
				t.Fatalf("status/body = %d %s; want %d contains %q", rec.Code, rec.Body.String(), tc.status, tc.detail)
			}
		})
	}
	if states := a.sbctl.SyncStatuses(); len(states) != 0 {
		t.Fatalf("rejected request queued a rebuild: %#v", states)
	}
}
