package store

import (
	"errors"
	"testing"
	"time"
)

func TestManualEntitlementChangesOnlyGrantAndPreservesHistory(t *testing.T) {
	st := newAlertStore(t)
	uid, err := st.CreateUser(NewUser{Username: "manual-quota-fixture", PasswordHash: "h"})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().Unix()
	expiry := now + 86400
	tx, err := st.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	manual, err := insertBucket(tx, &Bucket{UserID: uid, Kind: "plan", Name: "管理员额度", ClientName: "fixture-grant", TrafficLimit: 1000, UsedUp: 10, UsedDown: 20, ExpiryAt: expiry, CreatedAt: now})
	if err != nil {
		t.Fatal(err)
	}
	commercial, err := insertBucket(tx, &Bucket{UserID: uid, Kind: "plan", PackageID: 42, OrderID: 3, Name: "付费套餐", ClientName: "fixture-paid", TrafficLimit: 2000, UsedUp: 5, UsedDown: 6, ExpiryAt: expiry, CreatedAt: now})
	if err != nil {
		t.Fatal(err)
	}
	if _, _, _, _, err := recomputeUserAggregate(tx, uid, now); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	req := ManualEntitlementChange{UserID: uid, BucketID: manual, OperatorID: 7, OperationID: "00000000000000000000000000000001", ExpectedUsed: 30, ExpectedExpiry: expiry}
	if err := st.ChangeManualEntitlement(req); err != nil {
		t.Fatal(err)
	}
	if err := st.ChangeManualEntitlement(req); !errors.Is(err, ErrManualEntitlementConflict) {
		t.Fatalf("reset retry = %v", err)
	}
	expiry2 := expiry + 86400
	req.ExpectedUsed, req.OperationID, req.Expiry = 0, "00000000000000000000000000000002", &expiry2
	if err := st.ChangeManualEntitlement(req); err != nil {
		t.Fatal(err)
	}
	req.BucketID, req.ExpectedUsed, req.OperationID = commercial, 11, "00000000000000000000000000000003"
	if err := st.ChangeManualEntitlement(req); !errors.Is(err, ErrBucketProtected) {
		t.Fatalf("paid contract edit not blocked: %v", err)
	}
	req.BucketID, req.UserID = manual, uid+1
	if err := st.ChangeManualEntitlement(req); !errors.Is(err, ErrBucketNotFound) {
		t.Fatalf("foreign bucket edit: %v", err)
	}
	rows, err := st.ListBuckets(uid)
	if err != nil {
		t.Fatal(err)
	}
	for _, b := range rows {
		switch b.ID {
		case manual:
			if b.Used() != 0 || b.ExpiryAt != expiry2 || b.TrafficLimit != 1000 {
				t.Fatalf("manual changed incorrectly: %+v", b)
			}
		case commercial:
			if b.Used() != 11 || b.ExpiryAt != expiry || b.TrafficLimit != 2000 {
				t.Fatalf("paid changed: %+v", b)
			}
		}
	}
	totals, err := st.UsageLifetimeByUser(UsageFilter{UserIDs: []int64{uid}})
	if err != nil || len(totals) != 1 || totals[0].Up != 15 || totals[0].Down != 26 {
		t.Fatalf("lifetime stats changed: %+v %v", totals, err)
	}
	scoped, err := st.UsageLifetimeByUser(UsageFilter{UserIDs: []int64{uid}, PackageIDs: []int64{42}})
	if err != nil || len(scoped) != 1 || scoped[0].Up != 5 || scoped[0].Down != 6 {
		t.Fatalf("paid stats changed: %+v %v", scoped, err)
	}
	audit, err := st.UsageByPackageLifetime(UsageFilter{UserIDs: []int64{uid}, PackageIDs: []int64{0}})
	if err != nil || len(audit) != 1 || audit[0].Up != 10 || audit[0].Down != 20 {
		t.Fatalf("missing audit totals: %+v %v", audit, err)
	}
}
