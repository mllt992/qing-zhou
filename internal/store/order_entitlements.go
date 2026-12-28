package store

import (
	"strings"
	"time"
)

// OrderEntitlementState is the status of a specific independently tracked
// subscription purchase, not the payment status or a customer's overall plan.
type OrderEntitlementState struct {
	Status    string
	ExpiresAt int64
}

// ListOrderEntitlements resolves only exact user + order + package matches.
func (s *Store) ListOrderEntitlements(userID int64, orders []*Order) (map[int64]OrderEntitlementState, error) {
	out := make(map[int64]OrderEntitlementState)
	args := []any{userID}
	for _, order := range orders {
		if order.UserID == userID && order.Type == "plan" && order.Status == "success" {
			args = append(args, order.ID)
		}
	}
	if len(args) == 1 {
		return out, nil
	}
	// Pre-queue buckets (duration_days=0) can be amalgamated across purchases.
	// A shared bucket's status does not establish the state of one old order.
	in := strings.TrimSuffix(strings.Repeat("?,", len(args)-1), ",")
	rows, err := s.db.Query(`SELECT p.order_id, p.status, p.expiry_at, p.traffic_limit, p.used_up+p.used_down
		FROM user_plans p JOIN entitlement_orders o ON o.id=p.order_id AND o.user_id=p.user_id AND o.entitlement_package_id=p.package_id
		WHERE p.user_id=? AND p.kind='plan' AND p.duration_days>0 AND p.order_id IN (`+in+`)`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	now := time.Now().Unix()
	seen := make(map[int64]bool)
	for rows.Next() {
		var id, expires, limit, used int64
		var state string
		if err := rows.Scan(&id, &state, &expires, &limit, &used); err != nil {
			return nil, err
		}
		// Multiple separate rows for the same order aren't a normal purchase:
		// omit a status rather than silently choosing an arbitrary entitlement.
		if seen[id] {
			delete(out, id)
			continue
		}
		seen[id] = true
		switch {
		case state == "queued":
			out[id] = OrderEntitlementState{Status: "queued"}
		case expires > 0 && expires <= now:
			out[id] = OrderEntitlementState{Status: "expired", ExpiresAt: expires}
		case state == StatusRetired:
			out[id] = OrderEntitlementState{Status: "ended", ExpiresAt: expires}
		case state == "active" && (limit <= 0 || used >= limit):
			out[id] = OrderEntitlementState{Status: "exhausted", ExpiresAt: expires}
		case state == "active":
			out[id] = OrderEntitlementState{Status: "active", ExpiresAt: expires}
		}
	}
	return out, rows.Err()
}

// OrderSource is recorded by the original transaction, independent of price.
// OperatorID is only meaningful for administrator assignments.
type OrderSource struct {
	Type       string
	OperatorID int64
}

func (s *Store) ListOrderSources(userID int64, orderIDs []int64) (map[int64]OrderSource, error) {
	out := make(map[int64]OrderSource)
	// Chunk the query so long plan histories never exceed SQLite binding limits.
	for start := 0; start < len(orderIDs); start += 400 {
		end := min(start+400, len(orderIDs))
		args := make([]any, 1, 1+end-start)
		args[0] = userID
		for _, id := range orderIDs[start:end] {
			args = append(args, id)
		}
		in := strings.TrimSuffix(strings.Repeat("?,", len(args)-1), ",")
		rows, err := s.db.Query(`SELECT pt.ref_id, pt.type, pt.operator_id
			FROM point_transactions pt JOIN orders o ON o.id=pt.ref_id AND o.user_id=pt.user_id
			WHERE pt.user_id=? AND pt.ref_id IN (`+in+`) AND pt.type IN ('admin_grant','purchase','auto_renew')`, args...)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var id, operator int64
			var kind string
			if err := rows.Scan(&id, &kind, &operator); err != nil {
				rows.Close()
				return nil, err
			}
			candidate := OrderSource{Type: kind}
			if kind == "admin_grant" && operator > 0 {
				candidate.OperatorID = operator
			}
			if previous, ok := out[id]; ok && previous != candidate {
				// Conflicting provenance is not recoverable from price or state.
				out[id] = OrderSource{Type: "unknown"}
			} else {
				out[id] = candidate
			}
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return nil, err
		}
	}
	return out, nil
}
