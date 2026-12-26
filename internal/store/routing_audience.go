package store

import (
	"context"
	"database/sql"

	"qingzhou/internal/routing"
)

func migrateRoutingAudience(tx *sql.Tx) error {
	// Target IDs deliberately survive deletion of a group or package. An
	// orphaned target must never silently turn a restricted policy into a global one.
	for _, column := range []string{"audience_kind TEXT NOT NULL DEFAULT 'all'", "audience_id INTEGER NOT NULL DEFAULT 0"} {
		if err := execLegacyStatement(tx, "ALTER TABLE routing_policies ADD COLUMN "+column); err != nil {
			return err
		}
	}
	return nil
}

// Current labels are presentation only. Never use a client-supplied name for
// targeting. Deleted targets retain their kind and ID with an empty label.
const routingAudienceCols = `p.audience_kind,p.audience_id,COALESCE(CASE p.audience_kind
 WHEN 'user_group' THEN (SELECT name FROM user_groups g WHERE g.id=p.audience_id)
 WHEN 'package' THEN (SELECT name FROM packages k WHERE k.id=p.audience_id AND k.type='plan')
 END,'')`

// Match active plan buckets with quota (Bucket.Active), excluding queued
// renewals, expired balances, one-off traffic pools and deleted packages.
const routingActivePlan = `b.kind='plan' AND b.status='active'
 AND (b.expiry_at=0 OR b.expiry_at>unixepoch())
 AND b.traffic_limit>b.used_up+b.used_down`

// All user-visible routing reads and writes use this predicate. Bind the
// authenticated account ID twice. Each policy can match at most once.
const routingEligible = `(p.audience_kind='all'
 OR (p.audience_kind='user_group' AND EXISTS(
 SELECT 1 FROM user_group_members m JOIN user_groups g ON g.id=m.group_id
 WHERE m.user_id=? AND m.group_id=p.audience_id))
 OR (p.audience_kind='package' AND EXISTS(
 SELECT 1 FROM user_plans b JOIN packages k ON k.id=b.package_id AND k.type='plan'
 WHERE b.user_id=? AND b.package_id=p.audience_id AND ` + routingActivePlan + `)))`

func (s *Store) RoutingAudienceOptions(ctx context.Context) ([]routing.Audience, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT 'user_group',id,name FROM user_groups
 UNION ALL SELECT 'package',id,name FROM packages WHERE type='plan' ORDER BY 1 DESC,3,2`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []routing.Audience{}
	for rows.Next() {
		var item routing.Audience
		if err := rows.Scan(&item.Kind, &item.ID, &item.Name); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func validateRoutingAudience(tx *sql.Tx, target *routing.Audience) error {
	var query string
	switch target.Kind {
	case "all":
		if target.ID == 0 {
			return nil
		}
	case "user_group":
		query = "SELECT EXISTS(SELECT 1 FROM user_groups WHERE id=?)"
	case "package":
		query = "SELECT EXISTS(SELECT 1 FROM packages WHERE type='plan' AND id=?)"
	}
	if query == "" || target.ID <= 0 {
		return routingErr(400, "策略适用范围无效")
	}
	var exists bool
	if err := tx.QueryRow(query, target.ID).Scan(&exists); err != nil {
		return err
	}
	if !exists {
		return routingErr(409, "目标用户组或套餐已不存在，请刷新后重选")
	}
	return nil
}
