package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"qingzhou/internal/store"
)

func TestSiteLayoutV1RequiresAdminValidatesAndRollsBack(t *testing.T) {
	a, st := newUserEditAPI(t)
	admin, err := st.CreateUser(store.NewUser{Username: "layout-admin", PasswordHash: "h", Role: "admin"})
	if err != nil {
		t.Fatal(err)
	}
	user, err := st.CreateUser(store.NewUser{Username: "layout-user", PasswordHash: "h"})
	if err != nil {
		t.Fatal(err)
	}
	const path = "/api/admin/site-layout"
	const data = `{"revision":0,"action":"activate","config":{"version":1,"name":"日间布局","base":"modern","layout":{"nav":"top","density":"compact","width":"wide","cards":"2"}}}`
	for _, role := range []struct {
		id     int64
		role   string
		status int
	}{{0, "", 401}, {user, "user", 403}} {
		w := pointCodeRequest(t, a, st, role.id, role.role, http.MethodPut, path, data)
		if w.Code != role.status {
			t.Fatalf("write gate=%d (%s)", w.Code, w.Body.String())
		}
	}
	for _, raw := range []string{
		strings.Replace(data, `"top"`, `"network"`, 1),
		strings.Replace(data, `"name":`, `"script":"fetch('/api/config')","name":`, 1),
		data + `{}`,
	} {
		w := pointCodeRequest(t, a, st, admin, "admin", http.MethodPut, path, raw)
		if w.Code != 400 {
			t.Fatalf("invalid layout accepted: %d", w.Code)
		}
	}
	valid := pointCodeRequest(t, a, st, admin, "admin", http.MethodPut, path, data)
	if valid.Code != 200 {
		t.Fatalf("valid layout: %d %s", valid.Code, valid.Body.String())
	}
	if stale := pointCodeRequest(t, a, st, admin, "admin", http.MethodPut, path, data); stale.Code != 409 {
		t.Fatalf("stale layout update: %d", stale.Code)
	}
	public := func() *siteLayout {
		t.Helper()
		got := pointCodeRequest(t, a, st, 0, "", http.MethodGet, "/api/config", "")
		var response struct {
			Data struct {
				Layout *siteLayout `json:"site_layout"`
			}
		}
		if got.Code != 200 || json.Unmarshal(got.Body.Bytes(), &response) != nil {
			t.Fatalf("read public config %d %s", got.Code, got.Body.String())
		}
		return response.Data.Layout
	}
	if cfg := public(); cfg == nil || cfg.Name != "日间布局" || cfg.Layout.Nav != "top" {
		t.Fatalf("public layout %v", cfg)
	}
	// The generic settings endpoint must not allow overwriting the managed key.
	if w := putSettings(a, `{"_site_layout_v1":"wrong"}`); w.Code != 200 {
		t.Fatalf("settings %d", w.Code)
	}
	if cfg := public(); cfg == nil || cfg.Name != "日间布局" {
		t.Fatalf("managed key overwritten: %v", cfg)
	}
	w := pointCodeRequest(t, a, st, admin, "admin", http.MethodPut, path, `{"revision":1,"action":"rollback"}`)
	if w.Code != 200 || public() != nil {
		t.Fatalf("rollback to builtin=%d %s", w.Code, w.Body.String())
	}
}
