package store

import (
	"strconv"
	"strings"
	"time"
)

const (
	SettingMCPAuditEnabled       = "mcp_audit_enabled"
	SettingMCPAuditRetentionDays = "mcp_audit_retention_days"
	defaultMCPAuditRetentionDays = 30
)

const mcpAuditSchema = `
CREATE TABLE IF NOT EXISTS mcp_audit_logs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  token_id     INTEGER NOT NULL DEFAULT 0,
  token_name   TEXT    NOT NULL DEFAULT '',
  tool_name    TEXT    NOT NULL,
  args_summary TEXT    NOT NULL DEFAULT '',
  status       TEXT    NOT NULL DEFAULT 'ok',
  error_msg    TEXT    NOT NULL DEFAULT '',
  duration_ms  INTEGER NOT NULL DEFAULT 0,
  client_ip    TEXT    NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mcp_audit_logs_created ON mcp_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mcp_audit_logs_token ON mcp_audit_logs(token_id, created_at DESC);
`

// MCPAuditLog is one MCP tool invocation or authenticated management write.
type MCPAuditLog struct {
	AuthKind    string `json:"auth_kind"`
	ActorID     int64  `json:"actor_id,omitempty"`
	ActorRole   string `json:"actor_role,omitempty"`
	HTTPStatus  int    `json:"http_status,omitempty"`
	TargetID    int64  `json:"target_id,omitempty"`
	ID          int64  `json:"id"`
	TokenID     int64  `json:"token_id"`
	TokenName   string `json:"token_name"`
	ToolName    string `json:"tool_name"`
	ArgsSummary string `json:"args_summary"`
	Status      string `json:"status"`
	ErrorMsg    string `json:"error_msg"`
	DurationMS  int64  `json:"duration_ms"`
	ClientIP    string `json:"client_ip"`
	CreatedAt   int64  `json:"created_at"`
}

// MCPAuditEnabled reports whether MCP/operation audit logging is enabled (default true).
func (s *Store) MCPAuditEnabled() bool {
	v, err := s.GetSetting(SettingMCPAuditEnabled)
	if err != nil || strings.TrimSpace(v) == "" {
		return true
	}
	v = strings.TrimSpace(v)
	return v != "0" && !strings.EqualFold(v, "false")
}

// MCPAuditRetentionDays returns the configured retention window in days.
// 0 disables time-based pruning (the 5000-row cap still applies).
func (s *Store) MCPAuditRetentionDays() int {
	raw, err := s.GetSetting(SettingMCPAuditRetentionDays)
	if err != nil || strings.TrimSpace(raw) == "" {
		return defaultMCPAuditRetentionDays
	}
	n, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil || n < 0 {
		return defaultMCPAuditRetentionDays
	}
	if n > 3650 {
		return 3650
	}
	return n
}

// InsertMCPAuditLog persists one MCP tool invocation and keeps table growth
// bounded (retains the most recent 5000 rows via periodic lightweight pruning).
func (s *Store) InsertMCPAuditLog(entry MCPAuditLog) error {
	entry.AuthKind = "mcp"
	return s.insertAudit(entry, s.MCPAuditEnabled())
}

// InsertAdminAuditLog uses the setting at request start. Turning off audit
// logging is therefore recorded before it takes effect.
func (s *Store) InsertAdminAuditLog(entry MCPAuditLog, enabled bool) error {
	return s.insertAudit(entry, enabled || s.MCPAuditEnabled())
}

func (s *Store) insertAudit(entry MCPAuditLog, enabled bool) error {
	if !enabled {
		return nil
	}
	if entry.CreatedAt == 0 {
		entry.CreatedAt = time.Now().Unix()
	}
	if entry.Status == "" {
		entry.Status = "ok"
	}
	_, err := s.db.Exec(`INSERT INTO mcp_audit_logs
		(token_id, token_name, tool_name, args_summary, status, error_msg, duration_ms, client_ip, created_at,
        auth_kind, actor_id, actor_role, http_status, target_id)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		entry.TokenID, entry.TokenName, entry.ToolName, entry.ArgsSummary,
		entry.Status, entry.ErrorMsg, entry.DurationMS, entry.ClientIP, entry.CreatedAt, entry.AuthKind, entry.ActorID, entry.ActorRole, entry.HTTPStatus, entry.TargetID)
	if err != nil {
		return err
	}
	// Batched cap pruning every 64 inserts avoids issuing a DELETE on every
	// hot-path write while still bounding table growth on busy panels (#224).
	if s.mcpAuditWrites.Add(1)%64 == 0 {
		_, _ = s.db.Exec(`DELETE FROM mcp_audit_logs WHERE id < (SELECT COALESCE(MAX(id), 0) - 5000 FROM mcp_audit_logs)`)
	}
	return nil
}

// PruneMCPAuditLogs removes audit rows older than the configured retention days
// and enforces the 5000-row safety cap.
func (s *Store) PruneMCPAuditLogs(now time.Time) error {
	days := s.MCPAuditRetentionDays()
	if days > 0 {
		cutoff := now.AddDate(0, 0, -days).Unix()
		if _, err := s.db.Exec(`DELETE FROM mcp_audit_logs WHERE created_at < ?`, cutoff); err != nil {
			return err
		}
	}
	_, err := s.db.Exec(`DELETE FROM mcp_audit_logs WHERE id < (SELECT COALESCE(MAX(id), 0) - 5000 FROM mcp_audit_logs)`)
	return err
}

// ClearMCPAuditLogs deletes all stored audit log rows and returns the count removed.
func (s *Store) ClearMCPAuditLogs() (int64, error) {
	res, err := s.db.Exec(`DELETE FROM mcp_audit_logs`)
	if err != nil {
		return 0, err
	}
	n, _ := res.RowsAffected()
	return n, nil
}

// ListMCPAuditLogs returns recent MCP tool invocations newest first.
func (s *Store) ListMCPAuditLogs(limit, offset int, toolName string) ([]*MCPAuditLog, int, error) {
	return s.listAuditLogs(limit, offset, toolName, true)
}

// ListAdminAuditLogs is the merged view. mcp:read machine tokens must never
// inherit access to management HTTP operations.
func (s *Store) ListAdminAuditLogs(limit, offset int, toolName string) ([]*MCPAuditLog, int, error) {
	return s.listAuditLogs(limit, offset, toolName, false)
}

func (s *Store) listAuditLogs(limit, offset int, toolName string, mcpOnly bool) ([]*MCPAuditLog, int, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	var total int
	where := " WHERE 1=1"
	args := []any{}
	if mcpOnly {
		where += " AND auth_kind='mcp'"
	}
	if toolName != "" {
		where += " AND tool_name=?"
		args = append(args, toolName)
	}
	if err := s.db.QueryRow("SELECT COUNT(*) FROM mcp_audit_logs"+where, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := s.db.Query(`SELECT id, token_id, token_name, tool_name, args_summary, status, error_msg, duration_ms, client_ip, created_at,
        auth_kind, actor_id, actor_role, http_status, target_id FROM mcp_audit_logs`+where+` ORDER BY id DESC LIMIT ? OFFSET ?`, append(args, limit, offset)...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := []*MCPAuditLog{}
	for rows.Next() {
		var l MCPAuditLog
		if err := rows.Scan(&l.ID, &l.TokenID, &l.TokenName, &l.ToolName, &l.ArgsSummary,
			&l.Status, &l.ErrorMsg, &l.DurationMS, &l.ClientIP, &l.CreatedAt, &l.AuthKind, &l.ActorID, &l.ActorRole, &l.HTTPStatus, &l.TargetID); err != nil {
			return nil, 0, err
		}
		out = append(out, &l)
	}
	return out, total, rows.Err()
}
