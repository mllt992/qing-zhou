package api

import (
	"context"
	"errors"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"qingzhou/internal/store"
	"qingzhou/internal/subconv"
)

// Routing data is granted explicitly. General read or admin preset tokens do
// not acquire access to user-specific routing without this additional scope.
const mcpRoutingReadScope = "mcp:routing:read"

type mcpRoutingListIn struct {
	Offset int `json:"offset,omitempty" jsonschema:"从零开始的分页偏移，默认 0"`
	Limit  int `json:"limit,omitempty" jsonschema:"每页数量 1 至 100，默认 50"`
}

type mcpRoutingPreviewIn struct {
	UserID  int64  `json:"user_id" jsonschema:"要预览的用户 ID"`
	Profile string `json:"profile,omitempty" jsonschema:"订阅模式：cn-direct（默认）、legacy 或 proxy-all"`
}

func (a *API) registerMCPRoutingTools(srv *mcp.Server) {
	addMCPTool(a, srv, &mcp.Tool{
		Name:        "list_routing_policies",
		Description: "只读查看全站分流规则、优先级、启用状态与规则版本；不返回规则源地址或凭据。",
	}, mcpRoutingReadScope, func(_ context.Context, _ mcpAuthInfo, in mcpRoutingListIn) (any, error) {
		if in.Limit == 0 {
			in.Limit = 50
		}
		if in.Offset < 0 || in.Limit < 1 || in.Limit > 100 {
			return nil, errors.New("分页参数无效：offset 必须非负，limit 必须在 1 至 100 之间")
		}
		version, overlay, policies, _, err := a.st.ListRoutingPolicies()
		if err != nil {
			return nil, errors.New("读取分流规则失败")
		}
		total := len(policies)
		start := min(in.Offset, total)
		end := start + min(in.Limit, total-start)
		items := make([]store.RoutingPolicyView, 0, end-start)
		for _, policy := range policies[start:end] {
			// Source failure details can include a user-supplied URL.
			policy.FetchError = ""
			items = append(items, policy)
		}
		return J{"version": version, "overlay_enabled": overlay, "total": total, "offset": in.Offset, "items": items}, nil
	})
	addMCPTool(a, srv, &mcp.Tool{
		Name:        "preview_user_routing",
		Description: "只读预览指定用户的分流规则顺序及每条规则是否生效。不输出节点配置、规则订阅地址或令牌，也不会应用变更。",
	}, mcpRoutingReadScope, func(_ context.Context, _ mcpAuthInfo, in mcpRoutingPreviewIn) (any, error) {
		if in.UserID <= 0 {
			return nil, errors.New("请选择有效的用户 ID")
		}
		profile := strings.TrimSpace(in.Profile)
		switch profile {
		case "":
			profile = string(subconv.ProfileCNDirect)
		case "legacy", string(subconv.ProfileCNDirect), string(subconv.ProfileProxyAll):
		default:
			return nil, errors.New("订阅模式无效，请选择 cn-direct、legacy 或 proxy-all")
		}
		user, err := a.st.UserByID(in.UserID)
		if err != nil {
			return nil, errors.New("读取用户失败")
		}
		if user == nil {
			return nil, errors.New("用户不存在")
		}
		effective, err := a.st.UserRoutingEffective(user.ID, string(subconv.NormalizeRoutingProfile(profile)), a.userHasAINodes(user))
		if err != nil {
			return nil, errors.New("生成分流规则预览失败")
		}
		return effective, nil
	})
}
