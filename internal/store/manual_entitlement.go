package store

import (
	"errors"
	"time"
)

const manualEntitlementSchema = `
CREATE TABLE IF NOT EXISTS manual_entitlement_changes (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL,
 bucket_id INTEGER NOT NULL,
 operator_id INTEGER NOT NULL,
 operation_id TEXT NOT NULL,
 operation TEXT NOT NULL CHECK(operation IN ('reset','expiry')),
 previous_expiry INTEGER NOT NULL,
 expiry INTEGER NOT NULL,
 archived_up INTEGER NOT NULL DEFAULT 0,
 archived_down INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL,
 UNIQUE(operator_id,operation_id)
);
CREATE INDEX IF NOT EXISTS idx_manual_entitlement_changes_user ON manual_entitlement_changes(user_id);
`

var ErrManualEntitlementConflict = errors.New("管理员额度已变动或操作已执行，请刷新后重试")

// IsEditableManualEntitlement deliberately excludes payments, zero-price order
// grants, renewal queues, free identities and all periodic ledgers.
func (b *Bucket) IsEditableManualEntitlement(now int64) bool {
	return b != nil && b.Kind == "plan" && b.PackageID == 0 && b.OrderID == 0 && b.PeriodDays == 0 &&
		b.Status == "active" && b.Name == "管理员额度" && b.TrafficLimit > 0 && b.NotExpired(now)
}

type ManualEntitlementChange struct {
	UserID, BucketID, OperatorID int64
	OperationID                  string
	ExpectedUsed, ExpectedExpiry int64
	Expiry                       *int64 // nil explicitly means resetting current booked usage
}

func (s *Store) ChangeManualEntitlement(in ManualEntitlementChange) error {
	now := time.Now().Unix()
	if in.OperatorID <= 0 || in.UserID <= 0 || in.BucketID <= 0 || len(in.OperationID) != 32 ||
		in.ExpectedUsed < 0 || in.ExpectedExpiry < 0 || (in.Expiry != nil && (*in.Expiry < 0 || (*in.Expiry != 0 && (*in.Expiry <= now || *in.Expiry > now+20*366*86400)))) {
		return ErrBucketProtected
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	b, err := scanBucket(tx.QueryRow(`SELECT `+bucketCols+bucketFrom+` WHERE p.id=? AND p.user_id=?`, in.BucketID, in.UserID))
	if err != nil {
		return err
	}
	if b == nil {
		return ErrBucketNotFound
	}
	if !b.IsEditableManualEntitlement(now) {
		return ErrBucketProtected
	}
	if b.Used() != in.ExpectedUsed || b.ExpiryAt != in.ExpectedExpiry {
		return ErrManualEntitlementConflict
	}
	action, newExpiry, archivedUp, archivedDown := "reset", b.ExpiryAt, b.UsedUp, b.UsedDown
	up, down := int64(0), int64(0)
	if in.Expiry != nil {
		action, newExpiry, archivedUp, archivedDown = "expiry", *in.Expiry, 0, 0
		up, down = b.UsedUp, b.UsedDown
	} else if b.Used() == 0 {
		return ErrManualEntitlementConflict
	}
	result, err := tx.Exec(`INSERT OR IGNORE INTO manual_entitlement_changes
     (user_id,bucket_id,operator_id,operation_id,operation,previous_expiry,expiry,archived_up,archived_down,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?)`, in.UserID, in.BucketID, in.OperatorID, in.OperationID, action, b.ExpiryAt, newExpiry, archivedUp, archivedDown, now)
	if err != nil {
		return err
	}
	if count, err := result.RowsAffected(); err != nil || count != 1 {
		if err != nil {
			return err
		}
		return ErrManualEntitlementConflict
	}
	result, err = tx.Exec(`UPDATE user_plans SET used_up=?,used_down=?,expiry_at=?,updated_at=? WHERE id=? AND user_id=? AND used_up=? AND used_down=? AND expiry_at=?`,
		up, down, newExpiry, now, b.ID, b.UserID, b.UsedUp, b.UsedDown, b.ExpiryAt)
	if err != nil {
		return err
	}
	if count, err := result.RowsAffected(); err != nil || count != 1 {
		if err != nil {
			return err
		}
		return ErrManualEntitlementConflict
	}
	if _, _, _, _, err := recomputeUserAggregate(tx, b.UserID, now); err != nil {
		return err
	}
	return tx.Commit()
}
