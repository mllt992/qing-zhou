package store

import (
	"context"
	"database/sql"
	"strings"
	"time"
)

// PackageEntitlement is the admin list projection. It deliberately omits
// authentication and proxy fields from the underlying user and bucket records.
type PackageEntitlement struct {
	ID           int64  `json:"id"`
	UserID       int64  `json:"user_id"`
	Username     string `json:"username"`
	Email        string `json:"email,omitempty"`
	Name         string `json:"name"`
	Status       string `json:"status"`
	Used         int64  `json:"used"`
	TrafficLimit int64  `json:"traffic_limit"`
	ExpiryAt     int64  `json:"expiry_at"`
	LineEndAt    int64  `json:"line_end_at,omitempty"`
	NextResetAt  int64  `json:"next_reset_at,omitempty"`
}

func (s *Store) ListPackageEntitlements(ctx context.Context, search string, page, size int) ([]PackageEntitlement, int, int, error) {
	if size <= 0 || size > 100 {
		size = 20
	}
	if page < 1 {
		page = 1
	}

	filter := ` FROM user_plans p JOIN users u ON u.id=p.user_id
		WHERE p.kind<>'free' AND (p.kind<>'pool' OR p.traffic_limit>0)`
	var args []any
	if search = strings.TrimSpace(search); search != "" {
		filter += ` AND (u.username LIKE ? OR u.email LIKE ? OR u.remark LIKE ?)`
		like := "%" + search + "%"
		args = append(args, like, like, like)
	}
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, 0, 0, err
	}
	defer tx.Rollback()
	var total int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*)`+filter, args...).Scan(&total); err != nil {
		return nil, 0, 0, err
	}
	last := (total + size - 1) / size
	if last == 0 {
		last = 1
	}
	if page > last {
		page = last
	}
	// Page the displayed rights first; aggregate only their distinct renewal
	// lines. Linked rights on another page still contribute to the line end.
	const lineKey = `COALESCE(NULLIF(p.queue_key,''),'pkg:'||p.package_id)`
	q := `WITH clock(now) AS (VALUES (?1)), page_rows AS (
		SELECT p.id,p.user_id,u.username,COALESCE(u.email,'') email,p.package_id,p.name,p.kind,p.status,
		       p.used_up,p.used_down,p.traffic_limit,p.expiry_at,p.period_days,p.period_start,p.period_base,
		       ` + lineKey + ` line_key
		` + filter + ` ORDER BY p.id DESC LIMIT ? OFFSET ?
	), lines AS (
		SELECT DISTINCT user_id,line_key FROM page_rows WHERE kind='plan' AND package_id>0
	), ends AS (
		SELECT l.user_id,l.line_key,
		       MAX(CASE WHEN p.status='active' AND p.expiry_at>(SELECT now FROM clock) THEN p.expiry_at ELSE 0 END) head_end,
		       MAX(CASE WHEN (p.status='active' AND p.expiry_at=0) OR
		                     (p.status='queued' AND p.duration_days<=0) THEN 1 ELSE 0 END) never,
		       SUM(CASE WHEN p.status='queued' THEN p.duration_days*86400 ELSE 0 END) queued_secs,
		       SUM(CASE WHEN p.status='queued' THEN 1 ELSE 0 END) queued_count
		FROM lines l JOIN user_plans p ON p.user_id=l.user_id AND ` + lineKey + `=l.line_key
		WHERE p.kind='plan' AND p.status<>'retired'
		  AND (p.package_id>0 OR p.status='queued')
		GROUP BY l.user_id,l.line_key
	)
	SELECT p.id,p.user_id,p.username,p.email,COALESCE(NULLIF(k.name,''),p.name),
	       p.kind,p.status,p.used_up,p.used_down,p.traffic_limit,p.expiry_at,p.period_days,p.period_start,p.period_base,
	       CASE WHEN e.never=0 AND (e.head_end>0 OR e.queued_count>0) THEN
	            (CASE WHEN e.head_end>0 THEN e.head_end ELSE (SELECT now FROM clock) END)+e.queued_secs ELSE 0 END
	FROM page_rows p LEFT JOIN packages k ON k.id=p.package_id
	LEFT JOIN ends e ON p.kind='plan' AND p.package_id>0 AND e.user_id=p.user_id AND e.line_key=p.line_key
	ORDER BY p.id DESC`
	now := time.Now().Unix()
	bindings := []any{now}
	bindings = append(bindings, args...)
	bindings = append(bindings, size, (page-1)*size)
	rows, err := tx.QueryContext(ctx, q, bindings...)
	if err != nil {
		return nil, 0, 0, err
	}
	defer rows.Close()
	out := make([]PackageEntitlement, 0, size)
	for rows.Next() {
		var item PackageEntitlement
		var b Bucket
		if err := rows.Scan(&item.ID, &item.UserID, &item.Username, &item.Email, &item.Name,
			&b.Kind, &b.Status, &b.UsedUp, &b.UsedDown, &b.TrafficLimit, &b.ExpiryAt,
			&b.PeriodDays, &b.PeriodStart, &b.PeriodBase, &item.LineEndAt); err != nil {
			return nil, 0, 0, err
		}
		item.Used, item.TrafficLimit, item.ExpiryAt, item.NextResetAt = b.Used(), b.ShownQuota(), b.ExpiryAt, b.NextResetAt()
		switch {
		case b.Status == "queued":
			item.Status = "queued"
		case b.Status == StatusRetired || !b.NotExpired(now):
			item.Status = "expired"
		case !b.HasQuota():
			item.Status = "exhausted"
		default:
			item.Status = "active"
		}
		out = append(out, item)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, 0, err
	}
	return out, total, page, nil
}
