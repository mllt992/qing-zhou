package api

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
)

func TestMCPTokenScopeEdit(t *testing.T) {
	a, st := openAPITokenTestAPI(t)
	mint := func(scopes []string, expiry int64) (string, int64) {
		t.Helper()
		key, token, err := st.CreateAPIToken("fixture", scopes, 1, expiry)
		if err != nil {
			t.Fatal(err)
		}
		return key, token.ID
	}
	plain, id := mint([]string{"mcp:read", "stats:read"}, 0)
	_, expiredID := mint([]string{"mcp:read"}, 1)
	_, revokedID := mint([]string{"mcp:read"}, 0)
	_, restID := mint([]string{"stats:read"}, 0)
	if err := st.RevokeAPIToken(revokedID); err != nil {
		t.Fatal(err)
	}
	r := chi.NewRouter()
	r.Put("/api/admin/tokens/{id}/mcp-scopes", a.handleAdminUpdateMCPTokenScopes)
	for _, tt := range []struct {
		name, role, kind, body string
		id                     int64
		want                   int
	}{
		{"unauthenticated", "", "", "{}", id, 403},
		{"user", "user", "jwt", "{}", id, 403},
		{"machine", "admin", "api_token", "{}", id, 403},
		{"unknown", "admin", "jwt", `{"scopes":["mcp:invented"]}`, id, 400},
		{"REST injection", "admin", "jwt", `{"scopes":["mcp:read","backup:write"]}`, id, 400},
		{"extra change", "admin", "jwt", `{"scopes":["mcp:read"],"expires_at":0}`, id, 400},
		{"empty", "admin", "jwt", `{"scopes":[]}`, id, 400},
		{"expired", "admin", "jwt", `{"scopes":["mcp:read"],"expected_mcp_scopes":["mcp:read"]}`, expiredID, 409},
		{"revoked", "admin", "jwt", `{"scopes":["mcp:read"],"expected_mcp_scopes":["mcp:read"]}`, revokedID, 409},
		{"REST only", "admin", "jwt", `{"scopes":["mcp:read"],"expected_mcp_scopes":["mcp:read"]}`, restID, 409},
		{"missing", "admin", "jwt", `{"scopes":["mcp:read"],"expected_mcp_scopes":["mcp:read"]}`, 999999, 409},
		{"missing snapshot", "admin", "jwt", `{"scopes":["mcp:read"]}`, id, 400},
		{"trailing", "admin", "jwt", `{"scopes":["mcp:read"],"expected_mcp_scopes":["mcp:read"]}{}`, id, 400},
		{"oversize", "admin", "jwt", `{"scopes":["mcp:read"],"expected_mcp_scopes":["mcp:read"]}` + strings.Repeat(" ", 4096), id, 400},
		{"valid", "admin", "jwt", `{"scopes":["mcp:routing:read"],"expected_mcp_scopes":["mcp:read"]}`, id, 200},
		{"stale second page", "admin", "jwt", `{"scopes":["mcp:nodes"],"expected_mcp_scopes":["mcp:read"]}`, id, 409},
	} {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPut, fmt.Sprintf("/api/admin/tokens/%d/mcp-scopes", tt.id), strings.NewReader(tt.body))
			ctx := context.WithValue(req.Context(), ctxRole, tt.role)
			ctx = context.WithValue(ctx, ctxAuthKind, tt.kind)
			rec := httptest.NewRecorder()
			r.ServeHTTP(rec, req.WithContext(ctx))
			if rec.Code != tt.want || strings.Contains(rec.Body.String(), plain) || strings.Contains(rec.Body.String(), "token_hash") {
				t.Fatalf("unexpected response: %d %s", rec.Code, rec.Body.String())
			}
		})
	}
	saved, err := st.LookupAPIToken(plain)
	if err != nil || saved == nil || saved.ID != id || strings.Join(saved.Scopes, ",") != "mcp:routing:read,stats:read" {
		t.Fatal("existing credential must retain identity, apply the new MCP scope and keep the REST scope")
	}
}
