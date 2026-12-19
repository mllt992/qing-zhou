package store

import "context"

// RoutingAdoptionCounts reports account preferences for panel routing policies.
// This is not a client refresh or rule-traffic metric. The CASE branches match
// policyApplies; overrides of locked policies are ignored.
func (s *Store) RoutingAdoptionCounts(ctx context.Context, overlay bool) (map[int64]int64, error) {
	out := map[int64]int64{}
	if !overlay {
		return out, nil // caller presents a known zero for each visible policy
	}
	rows, err := s.db.QueryContext(ctx, `WITH eligible AS (
		SELECT id FROM users WHERE role='user' AND status='active'
	), active_total AS (
		SELECT COUNT(*) AS n FROM eligible
	), prefs AS (
		SELECT q.policy_id,
			SUM(CASE WHEN q.enabled<>0 THEN 1 ELSE 0 END) AS on_count,
			SUM(CASE WHEN q.enabled=0 THEN 1 ELSE 0 END) AS off_count
		FROM routing_user_prefs q JOIN eligible u ON u.id=q.user_id
		JOIN routing_policies p ON p.id=q.policy_id AND p.owner_type='admin' AND p.enabled=1 AND p.user_control IN ('optional_on','optional_off')
		GROUP BY q.policy_id
	)
	SELECT p.id, CASE WHEN p.enabled<>1 THEN 0
		WHEN p.user_control='locked_on' THEN active_total.n
		WHEN p.user_control='optional_on' THEN active_total.n - COALESCE(prefs.off_count,0)
		WHEN p.user_control='optional_off' THEN COALESCE(prefs.on_count,0)
		ELSE 0 END
	FROM routing_policies p JOIN routing_rule_sets r ON r.id=p.rule_set_id
	CROSS JOIN active_total LEFT JOIN prefs ON prefs.policy_id=p.id
	WHERE p.owner_type='admin'`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, count int64
		if err := rows.Scan(&id, &count); err != nil {
			return nil, err
		}
		out[id] = count
	}
	return out, rows.Err()
}
