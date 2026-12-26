package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"qingzhou/internal/store"
)

// Only the admin group uses this resolver. User-facing account type and
// existing token scopes are independent of delegated browser access.
func (a *API) resolveAdminSession(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		if ctx.Value(ctxAuthKind) == "jwt" {
			uid, _ := ctx.Value(ctxUserID).(int64)
			jti, _ := ctx.Value(ctxJti).(string)
			role, err := a.st.AdminSessionRole(uid, jti)
			if err != nil || (role == "admin" && ctx.Value(ctxRole) != "admin") {
				fail(w, http.StatusUnauthorized, "登录已失效，请重新登录")
				return
			}
			r = r.WithContext(context.WithValue(ctx, ctxRole, role))
		}
		next.ServeHTTP(w, r)
	})
}

// Match the registered chi template, never a caller-controlled path prefix.
// New endpoints, unsafe GETs (exports, credentials) and new methods are denied.
func adminRouteAllowed(role, method, pattern string) bool {
	if role == "admin" {
		return true
	}
	if role != store.RoleOperator && role != store.RoleAuditor {
		return false
	}
	switch method + " " + pattern {
	case "GET /api/admin/nodes", "GET /api/admin/monitor/dashboard", "GET /api/admin/monitor/alerts":
		return true
	case "GET /api/admin/mcp/audit-logs":
		return role == store.RoleAuditor
	case "PUT /api/admin/nodes/{id}/enabled", "POST /api/admin/monitor/alerts/{id}/read", "POST /api/admin/monitor/alerts/read-all":
		return role == store.RoleOperator
	}
	return false
}

type writeAuditKey struct{}

// Use method, static route template and numeric ID only. URLs, query strings,
// request/response bodies, error details and authentication headers may all
// contain credentials. Never serialize them or inspect uploaded streams.
func (a *API) auditAdminWrites(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" || r.Method == "HEAD" || r.Method == "OPTIONS" {
			next.ServeHTTP(w, r)
			return
		}
		ctx := r.Context()
		start := time.Now()
		enabled := a.st.MCPAuditEnabled()
		entry := store.MCPAuditLog{ClientIP: a.clientIP(r)}
		entry.ActorID, _ = ctx.Value(ctxUserID).(int64)
		entry.ActorRole, _ = ctx.Value(ctxRole).(string)
		entry.AuthKind, _ = ctx.Value(ctxAuthKind).(string)
		entry.TokenID, _ = ctx.Value(ctxTokenID).(int64)
		entry.ToolName = r.Method + " " + chi.RouteContext(ctx).RoutePattern()
		if id, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64); err == nil && id > 0 {
			entry.TargetID = id
		}
		recorder := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
		returned := false
		defer func() {
			entry.DurationMS = time.Since(start).Milliseconds()
			entry.HTTPStatus = recorder.Status()
			if !returned {
				entry.HTTPStatus = 500
			} else if entry.HTTPStatus == 0 {
				entry.HTTPStatus = 200
			}
			switch {
			case entry.HTTPStatus == 401 || entry.HTTPStatus == 403:
				entry.Status = "denied"
			case entry.HTTPStatus >= 400:
				entry.Status = "error"
			default:
				entry.Status = "ok"
			}
			if err := a.st.InsertAdminAuditLog(entry, enabled); err != nil {
				log.Printf("admin audit unavailable: actor=%d action=%s status=%d", entry.ActorID, entry.ToolName, entry.HTTPStatus)
			}
		}()
		next.ServeHTTP(recorder, r.WithContext(context.WithValue(ctx, writeAuditKey{}, &entry)))
		returned = true
	})
}

func (a *API) handleStaffAccounts(w http.ResponseWriter, r *http.Request) {
	if !a.requireJWTAdmin(w, r) {
		return
	}
	page := atoi(r.URL.Query().Get("page"))
	if page < 1 || page > 100000 {
		page = 1
	}
	rows, err := a.st.ListStaffAccounts(r.URL.Query().Get("q"), int(page-1)*20)
	if err != nil {
		fail(w, 500, "无法读取授权名单")
		return
	}
	ok(w, J{"rows": rows[:min(len(rows), 20)], "more": len(rows) > 20})
}

func (a *API) handleSetStaffRole(w http.ResponseWriter, r *http.Request) {
	if !a.requireJWTAdmin(w, r) {
		return
	}
	var req struct {
		Role     *string `json:"role"`
		Expected *string `json:"expected_role"`
	}
	id := atoi(chi.URLParam(r, "id"))
	if id <= 0 || json.NewDecoder(r.Body).Decode(&req) != nil || req.Role == nil || req.Expected == nil {
		fail(w, 400, "请选择用户与受限角色")
		return
	}
	labels := map[string]string{"": "普通用户", store.RoleAuditor: "只读审计", store.RoleOperator: "节点运维"}
	if labels[*req.Role] == "" || labels[*req.Expected] == "" {
		fail(w, 400, "不支持该角色")
		return
	}
	if entry, ok := r.Context().Value(writeAuditKey{}).(*store.MCPAuditLog); ok {
		entry.ArgsSummary = labels[*req.Expected] + " 改为 " + labels[*req.Role]
	}
	if err := a.st.SetStaffRole(id, *req.Expected, *req.Role); err != nil {
		if errors.Is(err, store.ErrStaffConflict) {
			fail(w, 409, err.Error())
			return
		}
		fail(w, 500, "保存权限失败")
		return
	}
	ok(w, nil)
}

func (a *API) handleNodeEnabled(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Enabled *bool `json:"enabled"`
	}
	id := atoi(chi.URLParam(r, "id"))
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if id <= 0 || d.Decode(&req) != nil || req.Enabled == nil {
		fail(w, 400, "请指定节点启用状态")
		return
	}
	if entry, ok := r.Context().Value(writeAuditKey{}).(*store.MCPAuditLog); ok {
		entry.ArgsSummary = "enabled=" + strconv.FormatBool(*req.Enabled)
	}
	// The restricted endpoint changes only publication. Do not let a
	// disabled, broken route bypass normal node validation on re-enable.
	if *req.Enabled {
		node, err := a.st.GetNode(id)
		if err != nil || node == nil {
			fail(w, 404, "节点不存在")
			return
		}
		node.Enabled = true
		if requireNodeName(node) != "" || node.RouteUpstreamBroken || a.validateNodeRoute(node) != "" {
			fail(w, 409, "节点配置不完整，请联系管理员检查")
			return
		}
	}
	if err := a.st.SetNodeEnabled(id, *req.Enabled); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			fail(w, 404, "节点不存在")
			return
		}
		if failRelayTopology(w, err) {
			return
		}
		fail(w, 500, "更新节点失败")
		return
	}
	a.sbRebuildLog()
	ok(w, nil)
}
