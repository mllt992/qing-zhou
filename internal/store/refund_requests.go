package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

const refundRequestsSchema = `
CREATE TABLE IF NOT EXISTS refund_requests (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id        INTEGER NOT NULL,
  user_id         INTEGER NOT NULL,
  reason          TEXT    NOT NULL DEFAULT '',
  status          TEXT    NOT NULL DEFAULT 'pending',
  refund_points   INTEGER NOT NULL DEFAULT 0,
  refund_ratio    REAL    NOT NULL DEFAULT 0,
  admin_note      TEXT    NOT NULL DEFAULT '',
  resolved_by     INTEGER NOT NULL DEFAULT 0,
  resolved_at     INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_refund_requests_status ON refund_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_refund_requests_order ON refund_requests(order_id);
CREATE INDEX IF NOT EXISTS idx_refund_requests_user ON refund_requests(user_id, created_at DESC);
`

var (
	ErrRefundRequestNotFound  = errors.New("refund request not found")
	ErrRefundRequestPending   = errors.New("refund request already pending")
	ErrRefundRequestProcessed = errors.New("refund request already processed")
)

type RefundRequest struct {
	ID           int64   `json:"id"`
	OrderID      int64   `json:"order_id"`
	UserID       int64   `json:"user_id"`
	Username     string  `json:"username,omitempty"`
	PackageName  string  `json:"package_name,omitempty"`
	PackageType  string  `json:"package_type,omitempty"`
	OrderPrice   int64   `json:"order_price"`
	OrderStatus  string  `json:"order_status,omitempty"`
	Reason       string  `json:"reason"`
	Status       string  `json:"status"`
	RefundPoints int64   `json:"refund_points"`
	RefundRatio  float64 `json:"refund_ratio"`
	AdminNote    string  `json:"admin_note"`
	ResolvedBy   int64   `json:"resolved_by"`
	ResolvedName string  `json:"resolved_name,omitempty"`
	ResolvedAt   int64   `json:"resolved_at"`
	CreatedAt    int64   `json:"created_at"`
}

func (s *Store) CreateRefundRequest(orderID, userID int64, reason string) (*RefundRequest, error) {
	reason = strings.TrimSpace(reason)
	if reason == "" {
		return nil, errors.New("请填写退款原因")
	}
	if len([]rune(reason)) > 500 {
		return nil, errors.New("退款原因最多 500 字")
	}

	var ownerID, price int64
	var status, snapStr string
	err := s.db.QueryRow(`SELECT user_id, price_points, status, package_snapshot FROM orders WHERE id=?`, orderID).
		Scan(&ownerID, &price, &status, &snapStr)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrOrderNotFound
	}
	if err != nil {
		return nil, err
	}
	if ownerID != userID {
		return nil, ErrOrderNotFound
	}
	if status == "refunded" {
		return nil, ErrAlreadyRefunded
	}
	var existing int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM refund_requests WHERE order_id=? AND status='pending'`, orderID).Scan(&existing); err != nil {
		return nil, err
	}
	if existing > 0 {
		return nil, ErrRefundRequestPending
	}
	estPoints := int64(0)
	estRatio := float64(0)
	if q, qerr := s.RefundPreview(orderID, ""); qerr == nil && q != nil {
		estPoints = q.RefundPoints
		estRatio = q.Ratio
	}
	now := time.Now().Unix()
	res, err := s.db.Exec(`INSERT INTO refund_requests (order_id, user_id, reason, status, refund_points, refund_ratio, created_at)
		VALUES (?, ?, ?, 'pending', ?, ?, ?)`, orderID, userID, reason, estPoints, estRatio, now)
	if err != nil {
		return nil, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return nil, err
	}
	return s.GetRefundRequest(id)
}

func scanRefundRequest(sc scanner) (*RefundRequest, error) {
	var r RefundRequest
	var snapStr string
	err := sc.Scan(&r.ID, &r.OrderID, &r.UserID, &r.Username, &r.OrderPrice, &r.OrderStatus, &snapStr,
		&r.Reason, &r.Status, &r.RefundPoints, &r.RefundRatio, &r.AdminNote, &r.ResolvedBy, &r.ResolvedName,
		&r.ResolvedAt, &r.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var snap orderSnapshot
	if json.Unmarshal([]byte(snapStr), &snap) == nil {
		r.PackageName = snap.Name
		r.PackageType = snap.Type
	}
	return &r, nil
}

const refundRequestSelect = `SELECT r.id, r.order_id, r.user_id, COALESCE(u.username,''),
	COALESCE(o.price_points,0), COALESCE(o.status,''), COALESCE(o.package_snapshot,''),
	r.reason, r.status, r.refund_points, r.refund_ratio, r.admin_note,
	r.resolved_by, COALESCE(adm.username,''), r.resolved_at, r.created_at
	FROM refund_requests r
	LEFT JOIN orders o ON o.id=r.order_id
	LEFT JOIN users u ON u.id=r.user_id
	LEFT JOIN users adm ON adm.id=r.resolved_by`

func (s *Store) GetRefundRequest(id int64) (*RefundRequest, error) {
	return scanRefundRequest(s.db.QueryRow(refundRequestSelect+` WHERE r.id=?`, id))
}

func (s *Store) ListRefundRequests(userID int64, status string, limit int) ([]*RefundRequest, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	where := []string{"1=1"}
	args := []any{}
	if userID > 0 {
		where = append(where, "r.user_id=?")
		args = append(args, userID)
	}
	status = strings.TrimSpace(strings.ToLower(status))
	if status == "pending" || status == "approved" || status == "rejected" {
		where = append(where, "r.status=?")
		args = append(args, status)
	} else if status == "resolved" {
		where = append(where, "r.status IN ('approved','rejected')")
	}
	args = append(args, limit)
	rows, err := s.db.Query(refundRequestSelect+` WHERE `+strings.Join(where, " AND ")+` ORDER BY r.id DESC LIMIT ?`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*RefundRequest{}
	for rows.Next() {
		r, err := scanRefundRequest(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *Store) RefundRequestCounts() (map[string]int64, error) {
	rows, err := s.db.Query(`SELECT status, COUNT(*) FROM refund_requests GROUP BY status`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	counts := map[string]int64{"pending": 0, "approved": 0, "rejected": 0, "total": 0}
	for rows.Next() {
		var st string
		var n int64
		if err := rows.Scan(&st, &n); err != nil {
			return nil, err
		}
		counts[st] = n
		counts["total"] += n
	}
	return counts, rows.Err()
}

func (s *Store) MarkRefundRequestResolved(id, resolvedBy int64, status, adminNote string, refundPoints int64, refundRatio float64) error {
	if status != "approved" && status != "rejected" {
		return errors.New("invalid status")
	}
	res, err := s.db.Exec(`UPDATE refund_requests
		SET status=?, admin_note=?, resolved_by=?, resolved_at=?, refund_points=?, refund_ratio=?
		WHERE id=? AND status='pending'`,
		status, strings.TrimSpace(adminNote), resolvedBy, time.Now().Unix(), refundPoints, refundRatio, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		existing, _ := s.GetRefundRequest(id)
		if existing == nil {
			return ErrRefundRequestNotFound
		}
		return ErrRefundRequestProcessed
	}
	return nil
}
