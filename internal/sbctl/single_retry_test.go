package sbctl

import (
	"errors"
	"strings"
	"sync/atomic"
	"testing"

	"qingzhou/internal/sbproc"
)

type scopedRetryStore struct {
	schedFakeStore
	relay atomic.Bool
}

func (s *scopedRetryStore) RelayMeteringEnabled() bool { return s.relay.Load() }
func (*scopedRetryStore) PrepareRelayMetering() error {
	panic("explicit single retry started a fleet rebuild")
}
func (*scopedRetryStore) RelayMeteringProgress() (string, error) {
	panic("explicit single retry started a fleet rebuild")
}
func (*scopedRetryStore) RecordRelayConfigApplied(int64, []byte) error { return nil }

func TestSingleServerRetryRejectsRelayFanoutBeforeAndAfterQueue(t *testing.T) {
	st := &scopedRetryStore{}
	ap := &slowApplier{}
	c := New(st, ap, nil, "{}", "")
	st.relay.Store(true)
	if _, err := c.ScheduleSingleServerRetry(0); !errors.Is(err, ErrSingleServerRetryScope) {
		t.Fatalf("expected scope conflict, got %v", err)
	}
	if active := c.SyncStatuses(); len(active) != 0 {
		t.Fatalf("rejected retry created status: %#v", active)
	}
	st.relay.Store(false)
	// Hold the drain: simulate the option changing after enqueue but before apply.
	c.schedMu.Lock()
	c.schedRunning = true
	c.schedMu.Unlock()
	ticket, err := c.ScheduleSingleServerRetry(0)
	if err != nil || ticket.Revision == 0 || ticket.Epoch == "" {
		t.Fatalf("queued ticket = %#v %v", ticket, err)
	}
	if _, err := c.ScheduleSingleServerRetry(0); !errors.Is(err, ErrServerRetryInProgress) {
		t.Fatalf("duplicate pending retry: %v", err)
	}
	st.relay.Store(true)
	c.drain()
	if current := c.status(0); current.State != "failed" || !strings.Contains(current.Error, "不能单台重试") || current.Revision <= ticket.Revision {
		t.Fatalf("unexpected status: %#v", current)
	}
	if _, fleet := c.SyncStatuses()[AllTarget]; fleet || ap.count() != 0 {
		t.Fatalf("single retry touched fleet: %#v; apply calls = %d", c.SyncStatuses(), ap.count())
	}
}

func TestSingleServerRetryTracksLatestSuccess(t *testing.T) {
	ap := &slowApplier{}
	c := New(schedFakeStore{}, ap, nil, "{}", "")
	c.setStatus(0, "failed", "previous failure")
	ticket, err := c.ScheduleSingleServerRetry(0)
	if err != nil {
		t.Fatal(err)
	}
	waitDrained(t, c)
	if done := c.status(0); done.State != "ok" || done.Error != "" || done.Revision <= ticket.Revision || ap.count() != 1 {
		t.Fatalf("retry outcome = %#v; apply calls = %d", done, ap.count())
	}
	if _, fleet := c.SyncStatuses()[AllTarget]; fleet {
		t.Fatal("single retry scheduled a fleet rebuild")
	}
}

func TestPeriodicReconcileDoesNotReapplyRestoredRejectedConfig(t *testing.T) {
	ap := &countingApplier{err: &sbproc.ConfigApplyError{Cause: errors.New("candidate did not start"), Restored: true}}
	c := New(schedFakeStore{}, ap, nil, "{}", "")
	if err := c.Rebuild(); err == nil {
		t.Fatal("expected the apply to fail even though old service recovered")
	}
	if last := c.status(0); last.State != "failed" || last.Recovery != "restored" {
		t.Fatalf("rollback must be shown as failed with verified recovery: %#v", last)
	}
	if err := c.reconcilePeriodic(); err != nil {
		t.Fatal(err)
	}
	if ap.calls != 1 || c.status(0).State != "failed" {
		t.Fatalf("periodic pass retried a rejected candidate or hid its failure: calls=%d, status=%#v", ap.calls, c.status(0))
	}
	if c.periodicRejectedConfig(0, []byte("different"), true) {
		t.Fatal("changed configuration was incorrectly suppressed")
	}
	ap.err = nil
	if _, err := c.ScheduleSingleServerRetry(0); err != nil {
		t.Fatal(err)
	}
	waitDrained(t, c)
	if ap.calls != 2 || c.status(0).State != "ok" {
		t.Fatalf("explicit retry did not replace the failed status: calls=%d, status=%#v", ap.calls, c.status(0))
	}
}
