package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"qingzhou/internal/auth"
	"qingzhou/internal/store"
)

func TestRoutingLibraryRouterAuthorizationAndDTO(t *testing.T) {
	a, st := newResetSubAPI(t)
	session := func(username, role string) (int64, string) {
		t.Helper()
		id, err := st.CreateUser(store.NewUser{Username: username, Role: role, PasswordHash: "fixture", Email: username + "@private.example"})
		if err != nil {
			t.Fatal(err)
		}
		if err = st.CreateSession(id, username, "127.0.0.1", "fixture"); err != nil {
			t.Fatal(err)
		}
		token, err := auth.Issue(a.secret, id, role, username, time.Hour)
		if err != nil {
			t.Fatal(err)
		}
		return id, token
	}
	author, authorToken := session("author", "user")
	reader, readerToken := session("reader", "user")
	_, adminToken := session("admin", "admin")
	router := a.Router()
	do := func(method, path, token, body string, status int) string {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != status {
			t.Fatalf("%s %s: expected %d, got %d %s", method, path, status, rec.Code, rec.Body.String())
		}
		return rec.Body.String()
	}
	u := "/api/user/routing/library"
	admin := "/api/admin/routing/library/submissions"
	do(http.MethodGet, u, "", "", 401)
	do(http.MethodGet, admin, readerToken, "", 403)
	view, err := st.UserRouting(author)
	if err != nil {
		t.Fatal(err)
	}
	text := "example.test"
	rule, _, err := st.CreateUserRoutingRule(author, store.UserRuleWrite{Version: view.Version, Name: "未公开私有名称", Text: &text})
	if err != nil {
		t.Fatal(err)
	}
	req := fmt.Sprintf(`{"rule_id":%d,"name":"共享规则","description":"公开说明"}`, rule)
	do(http.MethodPost, u+"/submissions", readerToken, req, 404)
	payload := do(http.MethodPost, u+"/submissions", authorToken, req, 200)
	var parsed struct {
		Data store.RoutingLibrarySubmission `json:"data"`
	}
	if err = json.Unmarshal([]byte(payload), &parsed); err != nil || parsed.Data.ID == 0 {
		t.Fatalf("bad submission response %s %v", payload, err)
	}
	detail := fmt.Sprintf("%s/%d", u, parsed.Data.ID)
	review := fmt.Sprintf("%s/%d/review", admin, parsed.Data.ID)
	do(http.MethodGet, detail, readerToken, "", 404)
	if pending := do(http.MethodGet, u+"?page=0", readerToken, "", 200); strings.Contains(pending, "共享规则") {
		t.Fatalf("pending entry leaked to catalog: %s", pending)
	}
	do(http.MethodPost, review, readerToken, `{"decision":"approve"}`, 403)
	do(http.MethodPost, review, adminToken, `{"decision":"approve","note":"私下备注"}`, 200)
	public := do(http.MethodGet, detail, readerToken, "", 200)
	for _, secret := range []string{"private.example", "未公开私有名称", "私下备注", "submitter", "owner_user_id", "source_url"} {
		if strings.Contains(public, secret) {
			t.Fatalf("public DTO leaked %q: %s", secret, public)
		}
	}
	if !strings.Contains(public, "example.test") {
		t.Fatalf("entries missing: %s", public)
	}
	if matching := do(http.MethodGet, u+"?q="+url.QueryEscape("公开说明"), readerToken, "", 200); !strings.Contains(matching, "共享规则") {
		t.Fatalf("search did not find approved rule: %s", matching)
	}
	for _, suffix := range []string{"?page=1", "?q=no-match"} {
		if filtered := do(http.MethodGet, u+suffix, readerToken, "", 200); strings.Contains(filtered, "共享规则") {
			t.Fatalf("filter did not constrain results: %s", filtered)
		}
	}
	do(http.MethodGet, u+"?page=-1", readerToken, "", 400)
	install := detail + "/install"
	do(http.MethodPost, install, readerToken, `{}`, 400)
	readerView, err := st.UserRouting(reader)
	if err != nil {
		t.Fatal(err)
	}
	installed := do(http.MethodPost, install, readerToken, fmt.Sprintf(`{"version":%d}`, readerView.Version), 200)
	if !strings.Contains(installed, `"enabled":false`) {
		t.Fatalf("not disabled: %s", installed)
	}
}
