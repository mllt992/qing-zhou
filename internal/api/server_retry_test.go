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
	if err := a.st.SetSettingBool(store.ManageLocalSingbox, true); err != nil {
		t.Fatal(err)
	}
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

func TestPanelOnlyAdminActions(t *testing.T) {
	a, router, admin, user, _, _ := newThemeTestAPI(t)
	a.sbctl = sbctl.New(a.st, nil, nil, "{}", "")
	call := func(method, route, body, token string, status int) string {
		t.Helper()
		req := httptest.NewRequest(method, "/api/admin/"+route, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("%s expected %d got %d %s", route, status, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	for _, path := range []string{"servers/0/rebuild", "servers/0/rebuild/retry", "nodes/0/singbox/upgrade", "sb/resync"} {
		call("POST", path, `{"server_id":0}`, admin, 409)
	}
	if len(a.sbctl.SyncStatuses()) != 0 {
		t.Fatal("unmanaged retry queued")
	}
	if !strings.Contains(call("GET", "nodes/singbox", "", admin, 200), `"local_managed":false`) {
		t.Fatal("missing status")
	}
	if !strings.Contains(call("GET", "sb/check?server_id=0", "", admin, 200), `"stage":"unmanaged"`) {
		t.Fatal("expected structural check")
	}
	const toggle = "nodes/singbox/local"
	call("PUT", toggle, `{"enabled":true,"confirm":true}`, user, 403)
	call("PUT", toggle, `{"enabled":true}`, admin, 400)
	if a.st.LocalSingboxManaged() {
		t.Fatal("unconfirmed enable")
	}
	if err := a.st.SetSettingBool(store.ManageLocalSingbox, true); err != nil {
		t.Fatal(err)
	}
	call("PUT", toggle, `{"enabled":false,"confirm":true}`, admin, 200)
	if a.st.LocalSingboxManaged() {
		t.Fatal("disable did not persist")
	}
}
