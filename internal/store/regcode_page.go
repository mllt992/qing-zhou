package store

import (
	"context"
	"errors"
	"strings"
)

var ErrInvalidRegPage = errors.New("注册码筛选或分页参数无效")

// RegCodePage and RegCodeUsesPage serve the admin HTTP API. The MCP list
// and full-batch CSV operations keep their existing contracts.
type RegCodePage[T any] struct {
	Items []T   `json:"items"`
	Total int64 `json:"total"`
}

func validRegPage(page, size int64) bool {
	return page > 0 && page <= 1<<31-1 && size > 0 && size <= 100
}

func (s *Store) ListRegCodesPage(ctx context.Context, status, term string, page, size int64) (RegCodePage[*RegCode], error) {
	out := RegCodePage[*RegCode]{Items: []*RegCode{}}
	if !validRegPage(page, size) {
		return out, ErrInvalidRegPage
	}
	where := " WHERE 1=1"
	switch status {
	case "", "all":
	case "available":
		where += " AND enabled=1 AND (max_uses=0 OR used<max_uses)"
	case "disabled":
		where += " AND enabled=0"
	case "exhausted":
		where += " AND enabled=1 AND max_uses>0 AND used>=max_uses"
	default:
		return out, ErrInvalidRegPage
	}
	var args []any
	if q := strings.ToLower(strings.TrimSpace(term)); q != "" {
		// Treat % and _ literally. The semi-join counts a code only once even if
		// multiple redemption snapshots match the same email or username.
		where += ` AND (instr(lower(code),?) OR instr(lower(note),?) OR id IN
  (SELECT code_id FROM reg_code_uses WHERE instr(lower(username),?) OR instr(lower(email),?)))`
		args = append(args, q, q, q, q)
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return out, err
	}
	defer tx.Rollback()
	if err := tx.QueryRowContext(ctx, "SELECT COUNT(*) FROM reg_codes"+where, args...).Scan(&out.Total); err != nil {
		return out, err
	}
	rows, err := tx.QueryContext(ctx, `SELECT id, batch_id, code, max_uses, used, enabled, note, created_at
 FROM reg_codes`+where+" ORDER BY id DESC LIMIT ? OFFSET ?", append(args, size, (page-1)*size)...)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	byID := map[int64]*RegCode{}
	ids := []any{}
	for rows.Next() {
		var c RegCode
		if err := rows.Scan(&c.ID, &c.BatchID, &c.Code, &c.MaxUses, &c.Used, &c.Enabled, &c.Note, &c.CreatedAt); err != nil {
			return out, err
		}
		out.Items = append(out.Items, &c)
		byID[c.ID] = &c
		ids = append(ids, c.ID)
	}
	if err := rows.Err(); err != nil || len(ids) == 0 {
		return out, err
	}
	placeholders := strings.Repeat("?,", len(ids)-1) + "?"
	groups, err := tx.QueryContext(ctx, "SELECT code_id, group_id FROM reg_code_user_groups WHERE code_id IN ("+placeholders+") ORDER BY group_id", ids...)
	if err != nil {
		return out, err
	}
	defer groups.Close()
	for groups.Next() {
		var id, groupID int64
		if err := groups.Scan(&id, &groupID); err != nil {
			return out, err
		}
		byID[id].GroupIDs = append(byID[id].GroupIDs, groupID)
	}
	return out, groups.Err()
}

func (s *Store) RegCodeUsesPage(ctx context.Context, id, page, size int64) (RegCodePage[RegCodeUse], error) {
	out := RegCodePage[RegCodeUse]{Items: []RegCodeUse{}}
	if id <= 0 || !validRegPage(page, size) {
		return out, ErrInvalidRegPage
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return out, err
	}
	defer tx.Rollback()
	if err := tx.QueryRowContext(ctx, "SELECT COUNT(*) FROM reg_code_uses WHERE code_id=?", id).Scan(&out.Total); err != nil {
		return out, err
	}
	// idx_rcu_code also stores rowid, so ties and deep pages need no sort.
	rows, err := tx.QueryContext(ctx, "SELECT user_id,username,email,used_at FROM reg_code_uses WHERE code_id=? ORDER BY id DESC LIMIT ? OFFSET ?", id, size, (page-1)*size)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var u RegCodeUse
		if err := rows.Scan(&u.UserID, &u.Username, &u.Email, &u.UsedAt); err != nil {
			return out, err
		}
		out.Items = append(out.Items, u)
	}
	return out, rows.Err()
}
