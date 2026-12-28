package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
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

func migrateRefundOrders(tx *sql.Tx) error {
	_, err := tx.Exec(`
 CREATE TABLE IF NOT EXISTS revoked_order_plans (
   order_id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, package_id INTEGER NOT NULL,
   traffic_limit INTEGER NOT NULL, used INTEGER NOT NULL, expiry_at INTEGER NOT NULL,
   status TEXT NOT NULL, period_days INTEGER NOT NULL, revoked_at INTEGER NOT NULL
 );
 UPDATE refund_requests AS r
 SET status='approved',refund_points=o.refunded_points,refund_ratio=o.refund_ratio,
     admin_note=CASE WHEN r.status='pending' THEN '订单已直接退款' ELSE r.admin_note END,
     resolved_at=CASE WHEN r.status='pending' THEN o.refunded_at ELSE r.resolved_at END,
     resolved_by=CASE WHEN r.status='pending' THEN COALESCE((
       SELECT operator_id FROM point_transactions WHERE type='refund' AND ref_id=o.id AND user_id=o.user_id ORDER BY id DESC LIMIT 1
     ),0) ELSE r.resolved_by END
 FROM orders AS o WHERE r.user_id=o.user_id AND r.order_id=o.id AND o.status='refunded'
   AND r.status IN ('pending','approved')
   AND (r.status='pending' OR r.refund_points<>o.refunded_points OR r.refund_ratio<>o.refund_ratio);
 `)
	return err
}

// A direct refund (including bulk actions) and a request approval both pass
// through this transaction. Even duplicate historical requests notify once.
func settleRefundRequests(tx *sql.Tx, orderID, userID, operatorID int64, note string, quote *RefundQuote, now int64) error {
	var id int64
	err := tx.QueryRow(`SELECT id FROM refund_requests WHERE order_id=? AND user_id=? AND status='pending' ORDER BY id DESC LIMIT 1`, orderID, userID).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if _, err := tx.Exec(`UPDATE refund_requests SET status='approved',admin_note=?,resolved_by=?,resolved_at=?,refund_points=?,refund_ratio=?
 WHERE order_id=? AND user_id=? AND status='pending'`, note, operatorID, now, quote.RefundPoints, quote.Ratio, orderID, userID); err != nil {
		return err
	}
	content := fmt.Sprintf("退回积分：%d", quote.RefundPoints)
	if note != "" {
		content += "\n备注：" + note
	}
	return createInAppNotification(tx, userID, fmt.Sprintf("退款申请已批准（订单 #%d）", orderID), content, "refund", id)
}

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

	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var ownerID, price, pkgID int64
	var status, snapStr string
	err = tx.QueryRow(`SELECT user_id,price_points,status,package_snapshot,entitlement_package_id FROM entitlement_orders WHERE id=?`, orderID).
		Scan(&ownerID, &price, &status, &snapStr, &pkgID)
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
	if err := tx.QueryRow(`SELECT COUNT(*) FROM refund_requests WHERE order_id=? AND status='pending'`, orderID).Scan(&existing); err != nil {
		return nil, err
	}
	if existing > 0 {
		return nil, ErrRefundRequestPending
	}
	var snapshot orderSnapshot
	if err := json.Unmarshal([]byte(snapStr), &snapshot); err != nil {
		return nil, err
	}
	now := time.Now().Unix()
	pol, err := refundPolicy(tx)
	if err != nil {
		return nil, err
	}
	quote, err := computeRefundQuote(tx, orderID, userID, pkgID, snapshot, price, pol, now)
	if err != nil {
		return nil, err
	}
	res, err := tx.Exec(`INSERT INTO refund_requests (order_id, user_id, reason, status, refund_points, refund_ratio, created_at)
		VALUES (?, ?, ?, 'pending', ?, ?, ?)`, orderID, userID, reason, quote.RefundPoints, quote.Ratio, now)
	if err != nil {
		return nil, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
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

func (s *Store) RejectRefundRequest(id, operatorID int64, note string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var userID, orderID int64
	note = strings.TrimSpace(note)
	err = tx.QueryRow(`UPDATE refund_requests SET status='rejected',admin_note=?,resolved_by=?,resolved_at=?,refund_points=0,refund_ratio=0
 WHERE id=? AND status='pending' RETURNING user_id,order_id`, note, operatorID, time.Now().Unix(), id).Scan(&userID, &orderID)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrRefundRequestProcessed
	}
	if err != nil {
		return err
	}
	content := "管理员已驳回此次退款申请，如有疑问请提交工单。"
	if note != "" {
		content = "原因：" + note
	}
	if err := createInAppNotification(tx, userID, fmt.Sprintf("退款申请已驳回（订单 #%d）", orderID), content, "refund", id); err != nil {
		return err
	}
	return tx.Commit()
}
