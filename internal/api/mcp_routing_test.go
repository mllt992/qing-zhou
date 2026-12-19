package api

import (
	"strings"
	"testing"

	"qingzhou/internal/store"
)

func TestMCP_RoutingRequiresExplicitReadScope(t *testing.T) {
	h := newMCPHarness(t)
	rawRule := "mcp-routing.example\n"
	id, version, err := h.st.CreateRoutingPolicy(store.RoutingWrite{
		Name: "MCP preview fixture", Text: &rawRule, Action: "direct", UserControl: "locked_on",
	})
	if err != nil {
		t.Fatal(err)
	}
	args := map[string]any{"user_id": h.adminID}
	admin := h.session(t, h.preset(t, "original preset", "mcp-admin"))
	mustDeny(t, admin, "list_routing_policies", nil)
	mustDeny(t, admin, "preview_user_routing", args)

	token, _ := h.token(t, "routing-only", []string{mcpRoutingReadScope})
	routing := h.session(t, token)
	mustDeny(t, routing, "get_settings", nil)
	var page struct {
		Version int64                     `json:"version"`
		Items   []store.RoutingPolicyView `json:"items"`
	}
	decodeTool(t, mustCall(t, routing, "list_routing_policies", nil), &page)
	found := false
	for _, p := range page.Items {
		found = found || (p.ID == id && p.Name == "MCP preview fixture")
	}
	if !found || page.Version != version {
		t.Fatalf("list missing policy or version: %+v", page)
	}
	preview := mustCall(t, routing, "preview_user_routing", args)
	var out store.UserEffective
	decodeTool(t, preview, &out)
	if out.Profile != "cn-direct" || !strings.Contains(preview, "MCP preview fixture") || strings.Contains(preview, "mcp-routing.example") {
		t.Fatalf("unexpected preview: %s", preview)
	}
	decodeTool(t, mustCall(t, routing, "preview_user_routing", map[string]any{"user_id": h.adminID, "profile": "proxy-all"}), &out)
	if out.Applies || len(out.Items) != 0 {
		t.Fatalf("proxy-all shouldn't apply routing rules: %+v", out)
	}
	_, invalid := callMCP(t, routing, "preview_user_routing", map[string]any{"user_id": h.adminID, "profile": "not-a-profile"})
	if !invalid.IsError {
		t.Fatal("bad profile accepted")
	}

	after, _, _, _, err := h.st.ListRoutingPolicies()
	if err != nil || after != version {
		t.Fatalf("read tools altered routing: before %d after %d err %v", version, after, err)
	}
}
