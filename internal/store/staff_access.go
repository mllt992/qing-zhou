package store

import (
	"database/sql"
	"errors"
	"strings"
)

const (
	RoleAuditor  = "auditor"
	RoleOperator = "operator"
)

var ErrStaffConflict = errors.New("用户状态或受限权限已变化，请刷新后重试")

func migrateAdminAccess(tx *sql.Tx) error {
	// Keep subscription, plan, billing and usage queries on users.role='user'.
	_, err := tx.Exec(`CREATE TABLE IF NOT EXISTS staff_access(
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK(role IN ('auditor','operator'))
    )`)
	if err != nil {
		return err
	}
	for _, stmt := range []string{
		"ALTER TABLE mcp_audit_logs ADD COLUMN auth_kind TEXT NOT NULL DEFAULT 'mcp'",
		"ALTER TABLE mcp_audit_logs ADD COLUMN actor_id INTEGER NOT NULL DEFAULT 0",
		"ALTER TABLE mcp_audit_logs ADD COLUMN actor_role TEXT NOT NULL DEFAULT ''",
		"ALTER TABLE mcp_audit_logs ADD COLUMN http_status INTEGER NOT NULL DEFAULT 0",
		"ALTER TABLE mcp_audit_logs ADD COLUMN target_id INTEGER NOT NULL DEFAULT 0",
	} {
		if err := execLegacyStatement(tx, stmt); err != nil {
			return err
		}
	}
	return nil
}

// AdminSessionRole resolves the assignment and the still-live session together.
// JWT claims alone never grant access after a ban, demotion or revoked session.
func (s *Store) AdminSessionRole(id int64, jti string) (string, error) {
	var role string
	err := s.db.QueryRow(`SELECT CASE WHEN u.status<>'active' THEN 'disabled' WHEN u.role='admin' THEN 'admin'
        WHEN u.role='user' THEN COALESCE(a.role,'user') ELSE 'user' END
        FROM users u JOIN sessions s ON s.user_id=u.id
        LEFT JOIN staff_access a ON a.user_id=u.id
        WHERE u.id=? AND s.jti=?`, id, jti).Scan(&role)
	return role, err
}

func (s *Store) StaffRole(id int64) string {
	var role string
	_ = s.db.QueryRow("SELECT role FROM staff_access WHERE user_id=?", id).Scan(&role)
	return role
}

type StaffAccount struct {
	ID       int64  `json:"id"`
	Username string `json:"username"`
	Role     string `json:"role"`
	Status   string `json:"status"`
}

// Without an explicit account lookup show only assigned staff. Disabled
// accounts remain listed so their assignments can always be revoked.
func (s *Store) ListStaffAccounts(search string, offset int) ([]StaffAccount, error) {
	search = strings.TrimSpace(search)
	rows, err := s.db.Query(`SELECT u.id,u.username,COALESCE(a.role,''),u.status
        FROM users u LEFT JOIN staff_access a ON a.user_id=u.id
        WHERE u.role='user' AND ((?='' AND a.role IS NOT NULL)
        OR (?<>'' AND (u.username=? OR CAST(u.id AS TEXT)=?)))
        ORDER BY u.id LIMIT 21 OFFSET ?`, search, search, search, search, offset)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []StaffAccount{}
	for rows.Next() {
		var entry StaffAccount
		if err := rows.Scan(&entry.ID, &entry.Username, &entry.Role, &entry.Status); err != nil {
			return nil, err
		}
		out = append(out, entry)
	}
	return out, rows.Err()
}

func (s *Store) SetStaffRole(id int64, expected, role string) error {
	if role != "" && role != RoleOperator && role != RoleAuditor {
		return ErrStaffConflict
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var current, status string
	err = tx.QueryRow(`SELECT COALESCE(a.role,''),u.status FROM users u
        LEFT JOIN staff_access a ON a.user_id=u.id WHERE u.id=? AND u.role='user'`, id).Scan(&current, &status)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrStaffConflict
	}
	if err != nil {
		return err
	}
	if current != expected || role == current || (role != "" && status != "active") {
		return ErrStaffConflict
	}
	if role == "" {
		_, err = tx.Exec("DELETE FROM staff_access WHERE user_id=?", id)
	} else {
		_, err = tx.Exec("INSERT INTO staff_access(user_id,role) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET role=excluded.role", id, role)
	}
	if err != nil {
		return err
	}
	// A grant must not silently elevate existing sessions. Revoke on removal too.
	if err := deleteRebindTokensForSession(tx, id, ""); err != nil {
		return err
	}
	if _, err := tx.Exec("DELETE FROM sessions WHERE user_id=?", id); err != nil {
		return err
	}
	return tx.Commit()
}

// SetNodeEnabled changes only publication, preserving links, topology and manual order.
func (s *Store) SetNodeEnabled(id int64, enabled bool) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	result, err := tx.Exec("UPDATE nodes SET enabled=? WHERE id=?", boolToInt(enabled), id)
	if err != nil {
		return err
	}
	if n, err := result.RowsAffected(); err != nil {
		return err
	} else if n == 0 {
		return sql.ErrNoRows
	}
	if err := s.validateRelayTopologySave(tx); err != nil {
		return err
	}
	return tx.Commit()
}
