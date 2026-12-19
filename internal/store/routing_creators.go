package store

import (
	"context"
	"strings"
)

// AdminRoutingPolicyCreators is used only by the authenticated admin policy
// list. Do not attach identity fields to the shared policy/MCP DTO.
func (s *Store) AdminRoutingPolicyCreators(ctx context.Context) (map[int64]string, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT p.id, rs.preset_key, COALESCE(u.username,''), COALESCE(u.email,'')
		FROM routing_policies p JOIN routing_rule_sets rs ON rs.id=p.rule_set_id
		LEFT JOIN users u ON u.id=p.creator_user_id WHERE p.owner_type='admin'`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := map[int64]string{}
	for rows.Next() {
		var id int64
		var preset, username, email string
		if err := rows.Scan(&id, &preset, &username, &email); err != nil {
			return nil, err
		}
		username, email = strings.TrimSpace(username), strings.TrimSpace(email)
		switch {
		case preset != "":
			result[id] = "系统"
		case username == "":
			result[id] = "未记录"
		case email == "":
			result[id] = username
		default:
			result[id] = username + "（" + email + "）"
		}
	}
	return result, rows.Err()
}
