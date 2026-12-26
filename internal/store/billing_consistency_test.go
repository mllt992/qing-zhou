package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"testing"
	"time"
)

func TestRefundRevokedSegmentPreservesOtherOrder(t *testing.T) {
	st := newRefundStore(t)
	for _, periodic := range []bool{false, true} {
		for _, mode := range []string{"prorated", "full"} {
			for _, removeQueued := range []bool{false, true} {
				name := fmt.Sprintf("periodic-%t-%s-queued-%t", periodic, mode, removeQueued)
				t.Run(name, func(t *testing.T) {
					uid := mkUser(t, st, name)
					pkg := mkPlan(t, st, "套餐", 100, 10, 30)
					pkg.MonthlyReset = periodic
					if err := st.UpdatePackage(*pkg); err != nil {
						t.Fatal(err)
					}
					first, err := st.Purchase(uid, pkg, "first", noopSync)
					if err != nil {
						t.Fatal(err)
					}
					second, err := st.Purchase(uid, pkg, "second", noopSync)
					if err != nil {
						t.Fatal(err)
					}
					removed, kept := first, second
					if removeQueued {
						removed, kept = second, first
					}
					if err := st.SetPlanAutoRenew(uid, first.PlanID, false); err != nil {
						t.Fatal(err)
					}
					if _, err := st.DeleteBucket(uid, removed.PlanID); err != nil {
						t.Fatal(err)
					}
					before := planBuckets(t, st, uid, pkg.ID)
					if len(before) != 1 || before[0].ID != kept.PlanID || before[0].Status != "active" {
						t.Fatal(before)
					}
					if _, err := st.db.Exec("UPDATE user_plans SET used_up=? WHERE id=?", 3*giB, kept.PlanID); err != nil {
						t.Fatal(err)
					}
					preview, err := st.RefundPreview(removed.Order.ID, mode)
					if err != nil || preview.RefundPoints != 100 {
						t.Fatal(err, preview)
					}
					user, quote, err := st.RefundOrder(removed.Order.ID, 1, mode, noopSync)
					if err != nil || quote.RefundPoints != preview.RefundPoints || !user.CurrentPlanID.Valid {
						t.Fatal(err, quote, user)
					}
					after := planBuckets(t, st, uid, pkg.ID)
					if len(after) != 1 || after[0].ID != kept.PlanID || after[0].ExpiryAt != before[0].ExpiryAt || after[0].TrafficLimit != 10*giB || after[0].Used() != 3*giB || after[0].AutoRenew {
						t.Fatal(after)
					}
					if o, err := st.GetOrder(kept.Order.ID); err != nil || o.Status != "success" {
						t.Fatal(o, err)
					}
					if _, _, err := st.RefundOrder(removed.Order.ID, 1, mode, noopSync); !errors.Is(err, ErrAlreadyRefunded) {
						t.Fatal(err)
					}
				})
			}
		}
	}
}

func TestRefundLegacyMergedOrdersAndMissingModernOrder(t *testing.T) {
	st := newRefundStore(t)
	uid := mkUser(t, st, "merged")
	pkg := mkPlan(t, st, "legacy", 100, 10, 30)
	a, b := buy(t, st, uid, pkg), buy(t, st, uid, pkg)
	// Legacy stack with only one order ID. Queue-era orders with no live
	// entitlement may never consume this bucket, even if it is the only one.
	snap, err := json.Marshal(map[string]any{"name": pkg.Name, "type": "plan", "traffic_bytes": pkg.TrafficBytes, "duration_days": 30})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.db.Exec(`UPDATE orders SET package_snapshot=? WHERE id IN (?,?)`, string(snap), a, b); err != nil {
		t.Fatal(err)
	}
	if _, err := st.db.Exec(`DELETE FROM user_plans WHERE order_id=?`, b); err != nil {
		t.Fatal(err)
	}
	if _, err := st.db.Exec(`UPDATE user_plans SET traffic_limit=?, duration_days=0, used_up=?, expiry_at=expiry_at+30*86400 WHERE order_id=?`, 20*giB, 5*giB, a); err != nil {
		t.Fatal(err)
	}
	modern := buy(t, st, uid, pkg)
	if _, err := st.db.Exec(`DELETE FROM user_plans WHERE order_id=?`, modern); err != nil {
		t.Fatal(err)
	}
	for _, row := range []struct{ id, points int64 }{{modern, 0}, {b, 100}, {a, 50}} {
		q, err := st.RefundPreview(row.id, "prorated")
		if err != nil || q.RefundPoints != row.points {
			t.Fatal(err, q)
		}
		_, final, err := st.RefundOrder(row.id, 1, "prorated", noopSync)
		if err != nil || final.RefundPoints != row.points {
			t.Fatal(err, final)
		}
	}
}

func TestRefundSettlesApplicationOnceAndRollsBack(t *testing.T) {
	for _, direct := range []bool{true, false} {
		t.Run(fmt.Sprint(direct), func(t *testing.T) {
			st := newRefundStore(t)
			uid := mkUser(t, st, "request")
			pkg := mkPlan(t, st, "套餐", 100, 10, 30)
			oid := buy(t, st, uid, pkg)
			rr, err := st.CreateRefundRequest(oid, uid, "test")
			if err != nil || rr.RefundPoints != 100 {
				t.Fatal(err, rr)
			}
			setBucketUsed(t, st, uid, "plan", 5*giB, 0)
			if _, _, err := st.ApproveRefundRequest(rr.ID, oid, 1, "prorated", "test", func(*User, bool) error { return errors.New("sync") }); err == nil {
				t.Fatal("missing sync failure")
			}
			if counts, err := st.RefundRequestCounts(); err != nil || counts["pending"] != 1 {
				t.Fatal(err, counts)
			}
			if direct {
				_, _, err = st.RefundOrder(oid, 1, "prorated", noopSync)
			} else {
				_, _, err = st.ApproveRefundRequest(rr.ID, oid, 1, "prorated", "approved", noopSync)
			}
			if err != nil {
				t.Fatal(err)
			}
			if _, _, err := st.ApproveRefundRequest(rr.ID, oid, 1, "full", "stale", noopSync); !errors.Is(err, ErrAlreadyRefunded) {
				t.Fatal(err)
			}
			if err := st.RejectRefundRequest(rr.ID, 1, "stale"); !errors.Is(err, ErrRefundRequestProcessed) {
				t.Fatal(err)
			}
			if counts, err := st.RefundRequestCounts(); err != nil || counts["pending"] != 0 || counts["approved"] != 1 {
				t.Fatal(err, counts)
			}
			if got, err := st.GetRefundRequest(rr.ID); err != nil || got.RefundPoints != 50 || got.RefundRatio != 0.5 || got.Status != "approved" {
				t.Fatal(err, got)
			}
			for _, status := range []string{"pending", "approved"} {
				if _, err := st.db.Exec("DELETE FROM schema_migrations WHERE version='000036_refund_order_consistency'"); err != nil {
					t.Fatal(err)
				}
				if _, err := st.db.Exec("UPDATE refund_requests SET refund_points=100,refund_ratio=1,status=?", status); err != nil {
					t.Fatal(err)
				}
				if err := st.Migrate(); err != nil {
					t.Fatal(err)
				}
				got, err := st.GetRefundRequest(rr.ID)
				if err != nil || got.RefundPoints != 50 || got.RefundRatio != 0.5 || got.Status != "approved" {
					t.Fatal(err, got)
				}
			}
			if preview, err := st.RefundPreview(oid, "full"); err != nil || !preview.AlreadyDone || preview.RefundPoints != 50 {
				t.Fatal(err, preview)
			}
			if got := scalar(t, st, "SELECT COUNT(*) FROM in_app_notifications WHERE category='refund'"); got != 1 {
				t.Fatal(got)
			}
			if got := scalar(t, st, "SELECT COUNT(*) FROM point_transactions WHERE type='refund' AND amount=50"); got != 1 {
				t.Fatal(got)
			}
		})
	}
}

func TestAutoRenewRetryOptOutSurvivesRestart(t *testing.T) {
	st := newRefundStore(t)
	pkg := mkPlan(t, st, "plan", 100, 10, 30)
	uid := mkUser(t, st, "optout")
	oid := buy(t, st, uid, pkg)
	setBucketUsed(t, st, uid, "plan", 10*giB, 0)
	expireActive(t, st, uid, time.Now().Unix()-1)
	if _, err := st.db.Exec("UPDATE users SET points=0 WHERE id=?", uid); err != nil {
		t.Fatal(err)
	}
	if changed, err := st.AutoRenewDuePlans(); err != nil || len(changed) != 0 {
		t.Fatal(err, changed)
	}
	id := scalar(t, st, "SELECT id FROM user_plans WHERE order_id=?", oid)
	if err := st.SetPlanAutoRenew(uid, id, false); err != nil {
		t.Fatal(err)
	}
	if _, err := st.db.Exec("UPDATE users SET points=100 WHERE id=?", uid); err != nil {
		t.Fatal(err)
	}
	path := st.Path()
	if err := st.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	if err := reopened.Migrate(); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if changed, err := reopened.AutoRenewDuePlans(); err != nil || len(changed) != 0 {
			t.Fatal(err, changed)
		}
	}
	if points(t, reopened, uid) != 100 || scalar(t, reopened, "SELECT COUNT(*) FROM orders WHERE user_id=?", uid) != 1 {
		t.Fatal("charged after opt-out")
	}
}
