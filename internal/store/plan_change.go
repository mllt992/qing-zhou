package store

import (
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"
)

// The order and its original quote remain immutable. Only an audited change
// can redirect a paid order to a different product for renewal and reversal.
func migratePlanChanges(tx *sql.Tx) error {
	_, err := tx.Exec(`
 CREATE TABLE IF NOT EXISTS plan_changes (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, bucket_id INTEGER NOT NULL,
 order_id INTEGER NOT NULL, operator_id INTEGER NOT NULL, from_package INTEGER NOT NULL,
 to_package INTEGER NOT NULL, target_days INTEGER NOT NULL, previous_limit INTEGER NOT NULL,
 new_limit INTEGER NOT NULL, used INTEGER NOT NULL, expiry_at INTEGER NOT NULL,
 previous_period_days INTEGER NOT NULL, created_at INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS idx_plan_change_order ON plan_changes(order_id,user_id,id);
 CREATE INDEX IF NOT EXISTS idx_plan_change_source ON plan_changes(user_id,from_package,id);
 CREATE VIEW IF NOT EXISTS entitlement_orders AS
 SELECT o.*,COALESCE((SELECT c.to_package FROM plan_changes c
 WHERE c.order_id=o.id AND c.user_id=o.user_id ORDER BY c.id DESC LIMIT 1),o.package_id) AS entitlement_package_id
 FROM orders o;`)
	return err
}

var (
	ErrChangeConflict = errors.New("套餐状态或目标档位已变化，请刷新并重新预览")
	ErrChangeSource   = errors.New("只能变更尚未到期且有独立订单的当前订阅套餐")
	ErrChangeQueue    = errors.New("目标续期组已有套餐，或原续期组有排队份额。变更可能同时激活两份套餐，请先核对队列")
	ErrChangeRefund   = errors.New("该订单有待处理退款，暂不能变更套餐")
	ErrChangeQuota    = errors.New("目标额度不足以覆盖已用量和上期预支，请选择更高额度的档位")
	ErrChangeTarget   = errors.New("请选择其他有效订阅套餐的可用档位")
)

type PlanChange struct {
	From     int64  `json:"from_package_id"`
	Target   int64  `json:"package_id"`
	Days     int64  `json:"duration_days"`
	Revision string `json:"revision"`
}

type ChangePreview struct {
	Name      string    `json:"name"`
	Used      int64     `json:"used"`
	Limit     int64     `json:"limit"`
	Remaining int64     `json:"remaining"`
	Expiry    int64     `json:"expiry_at"`
	Periodic  bool      `json:"periodic"`
	NextReset int64     `json:"next_reset_at"`
	Advance   int64     `json:"advance"`
	Rate      Bandwidth `json:"rate"`
	Revision  string    `json:"revision"`
	Applied   bool      `json:"applied"`
}

// An empty revision only previews. Confirmation rebuilds the same quote in
// the write transaction. Traffic may continue to arrive between the two calls.
func (s *Store) ChangePlan(uid, bid, actor int64, in PlanChange) (*ChangePreview, error) {
	if uid <= 0 || bid <= 0 || actor <= 0 || in.From <= 0 || in.Target <= 0 || in.Target == in.From || in.Days < 0 {
		return nil, ErrChangeTarget
	}
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	now := time.Now().Unix()
	b, err := scanBucket(tx.QueryRow("SELECT "+subscriptionCols+subscriptionFrom+" WHERE p.id=? AND p.user_id=?", bid, uid))
	if err != nil {
		return nil, err
	}
	if b == nil {
		return nil, ErrBucketNotFound
	}
	if b.PackageID != in.From {
		return nil, ErrChangeConflict
	}
	if b.Kind != "plan" || b.OrderID <= 0 || b.DurationDays <= 0 || b.Status != "active" || !b.NotExpired(now) {
		return nil, ErrChangeSource
	}
	if reset := b.NextResetAt(); reset > 0 && reset <= now {
		return nil, ErrChangeConflict
	}

	var username string
	var pending bool
	var last int64
	err = tx.QueryRow(`SELECT u.username,EXISTS(SELECT 1 FROM refund_requests WHERE order_id=o.id AND status='pending'),
 COALESCE((SELECT MAX(id) FROM plan_changes WHERE order_id=o.id),0)
 FROM entitlement_orders o JOIN users u ON u.id=o.user_id
 WHERE o.id=? AND o.user_id=? AND o.entitlement_package_id=? AND o.status='success'
 AND (SELECT COUNT(*) FROM user_plans WHERE order_id=o.id)=1`, b.OrderID, uid, b.PackageID).Scan(&username, &pending, &last)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrChangeSource
	}
	if err != nil {
		return nil, err
	}
	if pending {
		return nil, ErrChangeRefund
	}

	raw, err := scanPackage(tx.QueryRow("SELECT "+pkgCols+" FROM packages WHERE id=?", in.Target))
	if err != nil {
		return nil, err
	}
	if raw == nil || raw.Type != "plan" || !raw.Enabled {
		return nil, ErrChangeTarget
	}
	p, err := raw.forDuration(in.Days)
	if err != nil || p.TrafficBytes <= 0 || p.DurationDays <= 0 {
		return nil, ErrChangeTarget
	}
	key := effectiveQueueKey(p.ID, p.QueueKey)
	var clash, queued bool
	err = tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM user_plans WHERE user_id=? AND kind='plan' AND id<>?
 AND (queue_key=? OR package_id=?) AND (status='queued' OR (status='active' AND (auto_renew=1 OR expiry_at=0 OR expiry_at>?)))),
 EXISTS(SELECT 1 FROM user_plans WHERE user_id=? AND kind='plan' AND queue_key=? AND status='queued')`,
		uid, bid, key, p.ID, now, uid, b.QueueKey).Scan(&clash, &queued)
	if err != nil {
		return nil, err
	}
	if clash || queued {
		return nil, ErrChangeQueue
	}

	next := *b
	next.PackageID, next.QueueKey = p.ID, key
	next.AllowAdvance = p.AllowAdvance
	if next.AdvanceOverride >= 0 {
		next.AllowAdvance = next.AdvanceOverride == 1
	}
	// A change keeps the original service dates, including the current reset anchor.
	next.TrafficLimit = p.TrafficBytes
	next.PeriodDays, next.PeriodStart, next.PeriodQuota, next.PeriodBase = 0, 0, 0, 0
	if p.MonthlyReset {
		next.PeriodDays = PeriodDays
		next.PeriodQuota = p.PeriodQuota()
		next.PeriodBase = next.PeriodQuota
		if b.Periodic() {
			next.PeriodStart = b.PeriodStart
			next.PeriodBase -= max(int64(0), b.PeriodQuota-b.PeriodBase)
		} else {
			start := b.CreatedAt
			if b.ExpiryAt > 0 {
				start = b.ExpiryAt - b.DurationDays*86400
			}
			if start <= 0 || start > now {
				return nil, ErrChangeConflict
			}
			next.PeriodStart = start + (now-start)/(PeriodDays*86400)*(PeriodDays*86400)
		}
		next.TrafficLimit = next.PeriodBase
	} else {
		// A lump sum covers the entire entitlement, including all closed periods.
		next.UsedUp += b.LifeUsedUp
		next.UsedDown += b.LifeUsedDown
		next.LifeUsedUp, next.LifeUsedDown = 0, 0
	}
	if next.TrafficLimit <= next.Used() {
		return nil, ErrChangeQuota
	}
	rate := b.PersonalRate.Effective(p.Bandwidth)
	preview := &ChangePreview{
		Name: p.Name, Used: next.Used(), Limit: next.TrafficLimit,
		Remaining: next.TrafficLimit - next.Used(), Expiry: b.ExpiryAt,
		Periodic: next.Periodic(), NextReset: next.NextResetAt(), Rate: rate,
	}
	if next.AllowAdvance && preview.NextReset > 0 {
		preview.Advance = next.PeriodQuota
	}
	terms, _ := json.Marshal([]any{
		uid, bid, actor, b.OrderID, last, b.PackageID, b.QueueKey, b.ExpiryAt,
		b.PeriodStart, b.TrafficLimit, p.quoteVersion(), next.TrafficLimit,
		preview.NextReset, preview.Advance, rate,
	})
	preview.Revision = fmt.Sprintf("%x", sha256.Sum256(terms))
	if in.Revision == "" {
		return preview, nil
	}
	if preview.Revision != in.Revision {
		return nil, ErrChangeConflict
	}

	// Any expired, non-renewing head in the destination line must leave
	// the slot just as it would on normal promotion.
	if _, err = tx.Exec(`UPDATE user_plans SET status=?,updated_at=? WHERE user_id=? AND queue_key=?
 AND kind='plan' AND status='active' AND id<>? AND expiry_at>0 AND expiry_at<=? AND auto_renew=0`,
		StatusRetired, now, uid, key, bid, now); err != nil {
		return nil, err
	}
	if err = ensurePlanIdentity(tx, uid, p.ID, username, now); err != nil {
		return nil, err
	}
	// Never give a previously shared URL access to another product.
	if _, err = tx.Exec("UPDATE plan_identities SET sub_token='' WHERE user_id=? AND package_id IN (?,?)", uid, b.PackageID, p.ID); err != nil {
		return nil, err
	}
	if _, err = tx.Exec("UPDATE plan_identities SET upload_mbps=?,download_mbps=?,updated_at=? WHERE user_id=? AND package_id=?", b.PersonalRate.Upload, b.PersonalRate.Download, now, uid, p.ID); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(`INSERT INTO plan_changes(user_id,bucket_id,order_id,operator_id,from_package,to_package,target_days,previous_limit,new_limit,used,expiry_at,previous_period_days,created_at)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`, uid, bid, b.OrderID, actor, b.PackageID, p.ID, p.DurationDays, b.TrafficLimit, next.TrafficLimit, next.Used(), b.ExpiryAt, b.PeriodDays, now); err != nil {
		return nil, err
	}
	res, err := tx.Exec(`UPDATE user_plans SET package_id=?,queue_key=?,name=?,traffic_limit=?,used_up=?,used_down=?,
 life_used_up=?,life_used_down=?,period_days=?,period_quota=?,period_start=?,period_base=?,auto_renew=0,updated_at=?
 WHERE id=? AND user_id=? AND package_id=? AND status='active'`, p.ID, key, p.Name, next.TrafficLimit, next.UsedUp, next.UsedDown, next.LifeUsedUp, next.LifeUsedDown, next.PeriodDays, next.PeriodQuota, next.PeriodStart, next.PeriodBase, now, bid, uid, b.PackageID)
	if err != nil {
		return nil, err
	}
	if n, err := res.RowsAffected(); err != nil || n != 1 {
		return nil, ErrChangeConflict
	}
	if _, err = tx.Exec("UPDATE users SET current_plan_id=? WHERE id=? AND current_plan_id=?", p.ID, uid, b.PackageID); err != nil {
		return nil, err
	}
	if err = refreshPeriodLimits(tx, uid, now); err != nil {
		return nil, err
	}
	if _, _, _, _, err = recomputeUserAggregate(tx, uid, now); err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	preview.Applied = true
	return preview, nil
}
