package api

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"qingzhou/internal/store"
)

func TestRoutingAudienceAdminAndSubscription(t *testing.T) {
	a, st := newResetSubAPI(t)
	admin, err := st.CreateUser(store.NewUser{Username: "scopeadmin", Role: "admin", PasswordHash: "x"})
	if err != nil {
		t.Fatal(err)
	}
	member, err := st.CreateUser(store.NewUser{Username: "scopemember", PasswordHash: "x", SubToken: "MEMBER_SUB"})
	if err != nil {
		t.Fatal(err)
	}
	other, err := st.CreateUser(store.NewUser{Username: "scopeother", PasswordHash: "x", SubToken: "OTHER_SUB"})
	if err != nil {
		t.Fatal(err)
	}
	gid, err := st.CreateUserGroup(store.UserGroup{Name: "ScopeTeam"})
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SetUserGroups(member, []int64{gid}); err != nil {
		t.Fatal(err)
	}
	request := func(id int64, role, method, path, body string) string {
		t.Helper()
		w := pointCodeRequest(t, a, st, id, role, method, path, body)
		if w.Code != 200 {
			t.Fatal(w.Code, path, w.Body.String())
		}
		return w.Body.String()
	}
	data := request(admin, "admin", "GET", "/api/admin/routing/policies", "")
	if !strings.Contains(data, "audience_options") || !strings.Contains(data, "ScopeTeam") {
		t.Fatal(data)
	}
	var response struct{ Data struct{ Version int64 } }
	if err := json.Unmarshal([]byte(data), &response); err != nil {
		t.Fatal(err)
	}
	body := fmt.Sprintf(`{"name":"Scoped","action":"direct","user_control":"locked_on","text":"scope-target.example","version":%d,"audience":{"kind":"user_group","id":%d}}`, response.Data.Version, gid)
	request(admin, "admin", "POST", "/api/admin/routing/policies", body)
	for _, test := range []struct {
		id    int64
		token string
		want  bool
	}{{member, "MEMBER_SUB", true}, {other, "OTHER_SUB", false}} {
		view := request(test.id, "user", "GET", "/api/user/routing", "")
		if strings.Contains(view, "ScopeTeam") != test.want {
			t.Fatal(view)
		}
		for _, format := range []string{"clash", "singbox", "surge"} {
			config := request(0, "", "GET", "/sub/"+test.token+"?format="+format, "")
			if strings.Contains(config, "scope-target.example") != test.want || strings.Contains(config, "ScopeTeam") {
				t.Fatal(test, format)
			}
		}
	}
	if err := st.SetUserGroups(member, nil); err != nil {
		t.Fatal(err)
	}
	config := request(0, "", "GET", "/sub/MEMBER_SUB?format=clash", "")
	if strings.Contains(config, "scope-target.example") {
		t.Fatal("subscription retained a formerly eligible policy")
	}
}
