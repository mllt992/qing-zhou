package api

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"qingzhou/internal/store"
)

func TestStaffAccessAndUnifiedAudit(t *testing.T) {
	a, st, h, admin := newTestAPIAndAdmin(t)
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	request := func(token, method, path string, body any, status int) string {
		t.Helper()
		rec := doAuthedJSON(t, h, method, "/api/"+path, token, body)
		if rec.Code != status {
			t.Fatalf("%s %s: %d, want %d (%s)", method, path, rec.Code, status, rec.Body.String())
		}
		return rec.Body.String()
	}
	uid, err := st.CreateUser(store.NewUser{Username: "staff", PasswordHash: "unused"})
	must(err)
	login := func() string {
		user, err := st.UserByID(uid)
		must(err)
		tok, err := a.issueLogin(httptest.NewRecorder(), httptest.NewRequest("POST", "/", nil), user)
		must(err)
		return tok
	}
	actor, _ := st.UserByUsername("admin")
	machine, token, err := st.CreateAPIToken("reader", []string{"nodes:read", "mcp:read", "users:read"}, actor.ID, 0)
	must(err)
	must(st.InsertMCPAuditLog(store.MCPAuditLog{ToolName: "get_status", TokenName: "private-token-name", ArgsSummary: "internal details", ErrorMsg: "internal error", ClientIP: "192.0.2.1"}))
	path := "admin/staff/" + strconv.FormatInt(uid, 10)
	role := func(from, to string) J { return J{"role": to, "expected_role": from} }
	if !strings.Contains(request(admin, "GET", "admin/staff?q=staff", nil, 200), "staff") {
		t.Fatal("lookup")
	}
	first := login()
	request(first, "GET", "admin/nodes", nil, 403)
	request(first, "PUT", path, role("", "operator"), 403)
	request(machine, "GET", "admin/staff", nil, 403)
	request(machine, "PUT", path, role("", "operator"), 403)
	request(admin, "PUT", "admin/staff/"+strconv.FormatInt(actor.ID, 10), role("", "auditor"), 409)
	request(admin, "PUT", path, role("", "admin"), 400)
	request(admin, "PUT", path, role("", "auditor"), 200)
	request(first, "GET", "admin/nodes", nil, 401)
	request(admin, "PUT", path, role("", "operator"), 409)
	auditTok := login()
	if got := request(auditTok, "GET", "auth/me", nil, 200); !strings.Contains(got, `"staff_role":"auditor"`) || !strings.Contains(got, `"is_admin":false`) || !strings.Contains(got, `"role":"user"`) {
		t.Fatal(got)
	}
	node, err := st.CreateNode(store.Node{Type: "external", Name: "test", Enabled: true, Protocol: "test", ShareLink: "private-link", SortOrder: 77})
	must(err)
	toggle := "admin/nodes/" + strconv.FormatInt(node, 10) + "/enabled"
	for _, tok := range []string{auditTok, machine} {
		request(tok, "PUT", toggle, J{"enabled": false}, 403)
		request(tok, "DELETE", "admin/mcp/audit-logs", nil, 403)
	}
	if strings.Contains(request(auditTok, "GET", "admin/nodes", nil, 200), "private-link") {
		t.Fatal("raw node credentials")
	}
	request(auditTok, "GET", "admin/monitor/dashboard", nil, 200)
	request(auditTok, "POST", "admin/monitor/alerts/read-all", nil, 403)
	request(auditTok, "GET", "admin/monitor/servers", nil, 403)
	request(auditTok, "GET", "admin/settings", nil, 403)
	request(auditTok, "GET", "admin/backup", nil, 403)
	request(auditTok, "PUT", "admin/settings?param=secret-query", J{"password": "secret-body"}, 403)
	staffLogs := request(auditTok, "GET", "admin/mcp/audit-logs", nil, 200)
	for _, item := range []string{"secret-query", "secret-body", "private-token-name", "internal details", "internal error", "192.0.2.1"} {
		if strings.Contains(staffLogs, item) {
			t.Fatalf("sensitive data exposed: %s", item)
		}
	}
	machineLogs := request(machine, "GET", "admin/mcp/audit-logs", nil, 200)
	if !strings.Contains(machineLogs, "get_status") || strings.Contains(machineLogs, "/api/admin/") {
		t.Fatal("mcp:read scope extended")
	}
	request(admin, "PUT", path, role("auditor", "operator"), 200)
	request(auditTok, "GET", "admin/nodes", nil, 401)
	ops := login()
	request(ops, "GET", "admin/mcp/audit-logs", nil, 403)
	request(ops, "GET", "admin/nodes", nil, 200)
	request(ops, "GET", "admin/monitor/alerts", nil, 200)
	request(ops, "GET", "admin/tokens", nil, 403)
	request(ops, "POST", "admin/monitor/alerts/read-all", nil, 200)
	request(ops, "PUT", toggle, J{"enabled": false, "share_link": "secret-body"}, 400)
	request(ops, "PUT", toggle, J{"enabled": false}, 200)
	got, err := st.GetNode(node)
	must(err)
	if got.Enabled || got.SortOrder != 77 || got.ShareLink != "private-link" {
		t.Fatalf("unexpected node update: %+v", got)
	}
	request(ops, "PUT", toggle, J{"enabled": true}, 200)
	got, err = st.GetNode(node)
	must(err)
	if !got.Enabled || got.SortOrder != 77 || got.ShareLink != "private-link" {
		t.Fatal("node not re-enabled cleanly")
	}
	request(ops, "PUT", path, role("operator", "admin"), 403)
	request(ops, "PUT", "admin/settings", J{"site_name": "attempt"}, 403)
	request(admin, "PUT", "admin/settings", J{"site_name": "accepted"}, 200)
	request(admin, "PUT", path, role("operator", ""), 200)
	request(ops, "GET", "admin/nodes", nil, 401)
	request(login(), "GET", "admin/nodes", nil, 403)
	rows, total, err := st.ListAdminAuditLogs(100, 0, "")
	must(err)
	if total < 10 {
		t.Fatalf("unexpected count: %d", total)
	}
	seenToken, seenUpdate, seenRole := false, false, false
	for _, row := range rows {
		if row.AuthKind == "mcp" {
			continue
		}
		if row.ActorID == 0 || row.HTTPStatus == 0 || strings.Contains(fmt.Sprint(row), "secret-") || strings.Contains(row.ToolName, "?") {
			t.Errorf("invalid audit record %+v", row)
		}
		if row.AuthKind == "api_token" && row.TokenID == token.ID && row.ActorID == actor.ID && row.Status == "denied" {
			seenToken = true
		}
		if row.ToolName == "PUT /api/admin/nodes/{id}/enabled" && row.TargetID == node && row.Status == "ok" && row.ActorRole == "operator" && row.ActorID == uid {
			seenUpdate = true
		}
		if row.ToolName == "PUT /api/admin/staff/{id}" && row.TargetID == uid && strings.Contains(row.ArgsSummary, "节点运维") && row.Status == "ok" {
			seenRole = true
		}
	}
	if !seenToken || !seenUpdate || !seenRole {
		t.Fatalf("missing audit metadata: token=%v node=%v role=%v", seenToken, seenUpdate, seenRole)
	}
	request(admin, "DELETE", "admin/mcp/audit-logs", nil, 200)
	rows, total, err = st.ListAdminAuditLogs(100, 0, "")
	must(err)
	if total != 1 || rows[0].ToolName != "DELETE /api/admin/mcp/audit-logs" {
		t.Fatal("clearing must leave a receipt")
	}
	must(st.PruneMCPAuditLogs(time.Now().AddDate(0, 0, 3651)))
	_, total, err = st.ListAdminAuditLogs(10, 0, "")
	must(err)
	if total != 0 {
		t.Fatal("HTTP audit should follow same retention")
	}
	// The same valid admin JWT must lose authority when its account changes.
	_, err = st.DB().Exec("UPDATE users SET role='user' WHERE id=?", actor.ID)
	must(err)
	request(admin, "GET", "admin/settings", nil, 403)
	request(machine, "GET", "admin/nodes", nil, 401)
}

func TestAdminWriteRouteCoverage(t *testing.T) {
	a, st, h, _ := newTestAPIAndAdmin(t)
	uid, err := st.CreateUser(store.NewUser{Username: "checker", PasswordHash: "unused"})
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SetStaffRole(uid, "", "auditor"); err != nil {
		t.Fatal(err)
	}
	user, _ := st.UserByID(uid)
	token, err := a.issueLogin(httptest.NewRecorder(), httptest.NewRequest("POST", "/", nil), user)
	if err != nil {
		t.Fatal(err)
	}
	checked := map[string]bool{}
	err = chi.Walk(h.(chi.Routes), func(method, pattern string, _ http.Handler, _ ...func(http.Handler) http.Handler) error {
		if !strings.HasPrefix(pattern, "/api/admin/") || method == "GET" || method == "HEAD" || method == "OPTIONS" {
			return nil
		}
		if adminRouteAllowed("auditor", method, pattern) {
			return fmt.Errorf("auditor write %s %s", method, pattern)
		}
		expectedOps := method == "PUT" && pattern == "/api/admin/nodes/{id}/enabled" || method == "POST" && (pattern == "/api/admin/monitor/alerts/{id}/read" || pattern == "/api/admin/monitor/alerts/read-all")
		if adminRouteAllowed("operator", method, pattern) != expectedOps {
			return fmt.Errorf("unexpected operator grant %s %s", method, pattern)
		}
		target := pattern
		for strings.Contains(target, "{") {
			left, right := strings.Index(target, "{"), strings.Index(target, "}")
			target = target[:left] + "17" + target[right+1:]
		}
		rec := doAuthedJSON(t, h, method, target, token, nil)
		if rec.Code != 403 {
			return fmt.Errorf("auditor %s %s: %d", method, pattern, rec.Code)
		}
		checked[method+" "+pattern] = true
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	rows, total, err := st.ListAdminAuditLogs(200, 0, "")
	if err != nil || len(checked) < 100 || total != len(checked) {
		t.Fatalf("checked=%d audited=%d err=%v", len(checked), total, err)
	}
	for _, row := range rows {
		if !checked[row.ToolName] || row.HTTPStatus != 403 || row.ActorID != uid {
			t.Fatalf("mismatched route %+v", row)
		}
		delete(checked, row.ToolName)
	}
	if len(checked) > 0 {
		t.Fatalf("missing routes: %v", checked)
	}
	t.Logf("covered %d authenticated admin writes", total)
}
