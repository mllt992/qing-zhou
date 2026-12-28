package store

import (
	"testing"
	"time"
)

func changeBucket(t *testing.T, s *Store, uid, order int64) *Bucket {
	t.Helper()
	bs, err := s.ListBuckets(uid)
	if err != nil {
		t.Fatal(err)
	}
	for _, b := range bs {
		if b.OrderID == order {
			return b
		}
	}
	t.Fatal("missing bucket", order)
	return nil
}

func TestChangePlanInPlaceAndRefund(t *testing.T) {
	s := newRefundStore(t)
	uid := mkUser(t, s, "replace")
	old := mkPlan(t, s, "basic", 100, 100, 30)
	target := mkPlan(t, s, "plus", 300, 200, 90)
	paid, err := s.Purchase(uid, old, "first", noopSync)
	if err != nil {
		t.Fatal(err)
	}
	oid := paid.Order.ID
	b := changeBucket(t, s, uid, oid)
	if err = s.AddBucketUsage(b.ClientName, 15*giB, 25*giB); err != nil {
		t.Fatal(err)
	}
	if err = s.UpdatePlanPreference(uid, b.ID, nil, "old-link"); err != nil {
		t.Fatal(err)
	}
	if _, err = s.DB().Exec("UPDATE plan_identities SET download_mbps=10 WHERE user_id=? AND package_id=?", uid, old.ID); err != nil {
		t.Fatal(err)
	}
	req := PlanChange{From: old.ID, Target: target.ID, Days: 90}
	preview, err := s.ChangePlan(uid, b.ID, 7, req)
	if err != nil {
		t.Fatal(err)
	}
	if preview.Applied || preview.Remaining != 160*giB || preview.Expiry != b.ExpiryAt || changeBucket(t, s, uid, oid).PackageID != old.ID {
		t.Fatal(preview)
	}
	req.Revision = preview.Revision
	if _, err = s.ChangePlan(uid+1, b.ID, 7, req); err != ErrBucketNotFound {
		t.Fatal("other user", err)
	}
	if _, err = s.ChangePlan(uid, b.ID, 8, req); err != ErrChangeConflict {
		t.Fatal("other actor", err)
	}
	if err = s.AddBucketUsage(b.ClientName, 0, giB); err != nil {
		t.Fatal(err)
	}
	result, err := s.ChangePlan(uid, b.ID, 7, req)
	if err != nil || !result.Applied || result.Remaining != 159*giB {
		t.Fatal("commit", result, err)
	}
	if _, err = s.ChangePlan(uid, b.ID, 7, req); err != ErrChangeConflict {
		t.Fatal("replayed", err)
	}
	// A node can send its final counters under the old identity.
	if err = s.AddBucketUsage(b.ClientName, 0, giB); err != nil {
		t.Fatal(err)
	}
	after := changeBucket(t, s, uid, oid)
	if after.ID != b.ID || after.PackageID != target.ID || after.ExpiryAt != b.ExpiryAt || after.UsedUp != 15*giB || after.UsedDown != 27*giB || after.AutoRenew || after.Rate() != target.Bandwidth || after.PlanToken != "" {
		t.Fatal("replacement state")
	}
	if u, _, err := s.SubscriptionOwner("old-link"); err != nil || u != nil {
		t.Fatal("old URL still accessible")
	}
	user, err := s.UserByID(uid)
	if err != nil || user.Points != 1000000-100 || user.TrafficLimit != 200*giB || user.UsedUp+user.UsedDown != 42*giB || user.CurrentPlanID.Int64 != target.ID {
		t.Fatal("wrong aggregate", err)
	}
	orders, err := s.ListOrders(uid, 10)
	if err != nil || len(orders) != 1 || orders[0].PackageID != old.ID || orders[0].PricePoints != 100 {
		t.Fatal("original order changed")
	}
	states, err := s.ListOrderEntitlements(uid, orders)
	if err != nil || states[oid].Status != "active" {
		t.Fatal(states, err)
	}
	replay, err := s.Purchase(uid, old, "first", noopSync)
	if err != nil || replay.PlanID != b.ID {
		t.Fatal("purchase replay", err)
	}
	if ids, err := s.RefundableOrdersForPackage(uid, old.ID); err != nil || len(ids) != 0 {
		t.Fatal("wrong retirement scope")
	}
	if ids, err := s.RefundableOrdersForPackage(uid, target.ID); err != nil || len(ids) != 1 || ids[0] != oid {
		t.Fatal("target order missing")
	}
	q, err := s.RefundPreview(oid, "prorated")
	if err != nil || q.RefundTraffic != 58*giB {
		t.Fatal(q, err)
	}
	if _, _, err = s.RefundOrder(oid, 7, "prorated", nil); err != nil {
		t.Fatal(err)
	}
	bs, err := s.ListBuckets(uid)
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range bs {
		if row.Kind == "plan" {
			t.Fatal("orphan plan")
		}
	}
}

func TestChangePlanPeriodicAndGuards(t *testing.T) {
	s := newRefundStore(t)
	uid := mkUser(t, s, "months")
	old := mkPlan(t, s, "basic", 100, 300, 90)
	old.MonthlyReset = true
	if err := s.UpdatePackage(*old); err != nil {
		t.Fatal(err)
	}
	target := mkPlan(t, s, "pro", 500, 600, 90)
	target.MonthlyReset = true
	if err := s.UpdatePackage(*target); err != nil {
		t.Fatal(err)
	}
	oid := buy(t, s, uid, old)
	b := changeBucket(t, s, uid, oid)
	if _, err := s.db.Exec("UPDATE user_plans SET used_up=?,used_down=?,period_base=?,life_used_up=? WHERE id=?", 10*giB, 30*giB, 90*giB, 110*giB, b.ID); err != nil {
		t.Fatal(err)
	}
	req := PlanChange{From: old.ID, Target: target.ID}
	p, err := s.ChangePlan(uid, b.ID, 7, req)
	if err != nil || p.Remaining != 150*giB || p.NextReset != b.NextResetAt() {
		t.Fatal(p, err)
	}
	req.Revision = p.Revision
	target.TrafficBytes = 900 * giB
	if err = s.UpdatePackage(*target); err != nil {
		t.Fatal(err)
	}
	if _, err = s.ChangePlan(uid, b.ID, 7, req); err != ErrChangeConflict {
		t.Fatal("stale quote", err)
	}
	req.Revision = ""
	p, err = s.ChangePlan(uid, b.ID, 7, req)
	if err != nil {
		t.Fatal(err)
	}
	req.Revision = p.Revision
	if _, err = s.ChangePlan(uid, b.ID, 7, req); err != nil {
		t.Fatal(err)
	}
	updated := changeBucket(t, s, uid, oid)
	if updated.PeriodQuota != 300*giB || updated.PeriodBase != 290*giB || updated.PeriodStart != b.PeriodStart || updated.LifeUsedUp != 110*giB || updated.Used() != 40*giB {
		t.Fatal("lost usage or debt")
	}
	lump := mkPlan(t, s, "total", 200, 140, 60)
	req = PlanChange{From: target.ID, Target: lump.ID}
	if _, err = s.ChangePlan(uid, b.ID, 7, req); err != ErrChangeQuota {
		t.Fatal("lifetime usage ignored", err)
	}
	lump.TrafficBytes = 200 * giB
	if err = s.UpdatePackage(*lump); err != nil {
		t.Fatal(err)
	}
	p, err = s.ChangePlan(uid, b.ID, 7, req)
	if err != nil || p.Remaining != 50*giB {
		t.Fatal(p, err)
	}
	if _, err = s.CreateRefundRequest(oid, uid, "check"); err != nil {
		t.Fatal(err)
	}
	if _, err = s.ChangePlan(uid, b.ID, 7, req); err != ErrChangeRefund {
		t.Fatal("pending refund", err)
	}
}

func TestChangePlanGrantAndQueue(t *testing.T) {
	s := newRefundStore(t)
	uid := mkUser(t, s, "comp")
	old := mkPlan(t, s, "original", 100, 100, 30)
	target := mkPlan(t, s, "upgrade", 500, 200, 60)
	res, err := s.AssignPackage(uid, old, 7, nil)
	if err != nil {
		t.Fatal(err)
	}
	bid := changeBucket(t, s, uid, res.Order.ID).ID
	req := PlanChange{From: old.ID, Target: target.ID}
	p, err := s.ChangePlan(uid, bid, 7, req)
	if err != nil {
		t.Fatal(err)
	}
	req.Revision = p.Revision
	second := buy(t, s, uid, old)
	if _, err = s.ChangePlan(uid, bid, 7, req); err != ErrChangeQueue {
		t.Fatal("premature promotion", err)
	}
	if changeBucket(t, s, uid, second).Status != "queued" {
		t.Fatal("queue changed")
	}
	if _, _, err = s.RefundOrder(second, 7, "full", nil); err != nil {
		t.Fatal(err)
	}
	if _, err = s.ChangePlan(uid, bid, 7, req); err != nil {
		t.Fatal(err)
	}
	if _, err = s.db.Exec("UPDATE user_plans SET expiry_at=? WHERE id=?", time.Now().Unix()-5, bid); err != nil {
		t.Fatal(err)
	}
	if _, err = s.ChangePlan(uid, bid, 7, PlanChange{From: target.ID, Target: old.ID}); err != ErrChangeSource {
		t.Fatal("expired", err)
	}
}

func TestChangePlanRollsBackAndRenewsOnlyWithConsent(t *testing.T) {
	s := newRefundStore(t)
	uid := mkUser(t, s, "rollback")
	old := mkPlan(t, s, "base", 100, 100, 30)
	target := mkPlan(t, s, "higher", 300, 600, 90)
	oid := buy(t, s, uid, old)
	b := changeBucket(t, s, uid, oid)
	if err := s.UpdatePlanPreference(uid, b.ID, nil, "unchanged"); err != nil {
		t.Fatal(err)
	}
	req := PlanChange{From: old.ID, Target: target.ID, Days: 90}
	p, err := s.ChangePlan(uid, b.ID, 7, req)
	if err != nil {
		t.Fatal(err)
	}
	req.Revision = p.Revision
	if _, err = s.db.Exec(`CREATE TRIGGER fail_change BEFORE UPDATE OF package_id ON user_plans BEGIN SELECT RAISE(ABORT,'test'); END`); err != nil {
		t.Fatal(err)
	}
	if _, err = s.ChangePlan(uid, b.ID, 7, req); err == nil {
		t.Fatal("expected rollback")
	}
	orig := changeBucket(t, s, uid, oid)
	if orig.PlanToken != "unchanged" || orig.PackageID != old.ID || orig.AutoRenew != b.AutoRenew {
		t.Fatal("partial change")
	}
	if _, err = s.db.Exec("DROP TRIGGER fail_change"); err != nil {
		t.Fatal(err)
	}
	if _, err = s.ChangePlan(uid, b.ID, 7, req); err != nil {
		t.Fatal("audit not rolled back", err)
	}
	if _, err = s.db.Exec("UPDATE user_plans SET expiry_at=? WHERE id=?", time.Now().Unix()-60, b.ID); err != nil {
		t.Fatal(err)
	}
	if ids, err := s.AutoRenewDuePlans(); err != nil || len(ids) != 0 {
		t.Fatal("unexpected renewal", ids, err)
	}
	if err = s.SetPlanAutoRenew(uid, b.ID, true); err != nil {
		t.Fatal(err)
	}
	if ids, err := s.AutoRenewDuePlans(); err != nil || len(ids) != 1 {
		t.Fatal("renewal failed", ids, err)
	}
	orders, err := s.ListOrders(uid, 5)
	if err != nil || len(orders) != 2 || orders[0].PackageID != target.ID || orders[0].PricePoints != 300 {
		t.Fatal("wrong renewal", err)
	}
	fresh := changeBucket(t, s, uid, orders[0].ID)
	if fresh.DurationDays != 90 || fresh.TrafficLimit != 600*giB {
		t.Fatal("wrong renewal option")
	}
}
