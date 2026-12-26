package sbctl

import (
	"context"
	"errors"
	"testing"
	"time"

	"qingzhou/internal/sbstats"
)

type panelOnlyFleet struct{ fleetStore }

func (panelOnlyFleet) LocalSingboxManaged() bool { return false }

type localCounter struct{ probes, applies, polls int }

func (m *localCounter) Version(context.Context) (string, error) { m.probes++; return "", nil }
func (m *localCounter) Apply([]byte) error                      { m.applies++; return nil }
func (m *localCounter) QueryUserTraffic(context.Context) (map[string]*sbstats.Traffic, error) {
	m.polls++
	return nil, nil
}

func TestPanelOnlyKeepsRemoteOperations(t *testing.T) {
	c, remote := networkController(1)
	close(remote.gate)
	c.st = panelOnlyFleet{c.st.(fleetStore)}
	local := &localCounter{}
	c.mgr = local
	c.stats = local
	c.RefreshVersions()
	if err := c.Rebuild(); err != nil {
		t.Fatal(err)
	}
	// The synthetic SSH tunnel intentionally returns an error after recording the dial.
	_, _ = c.CollectStats(context.Background())
	if *local != (localCounter{}) {
		t.Fatalf("unexpected local operation %+v", local)
	}
	if remote.probes.Load() == 0 || remote.applies.Load() == 0 || remote.tunnels.Load() == 0 {
		t.Fatalf("remote probes=%d applies=%d polls=%d", remote.probes.Load(), remote.applies.Load(), remote.tunnels.Load())
	}
	if err := c.RebuildServer(0); !errors.Is(err, ErrLocalUnmanaged) {
		t.Fatal(err)
	}
	if _, err := c.ScheduleSingleServerRetry(0); !errors.Is(err, ErrLocalUnmanaged) {
		t.Fatal(err)
	}
	if _, ok := c.SyncStatuses()[0]; ok {
		t.Fatal("unexpected local status")
	}
}

type managedPanel struct{ schedFakeStore }

func (managedPanel) LocalSingboxManaged() bool { return true }

func TestLocalManagementStartsProbeAndApply(t *testing.T) {
	local := &localCounter{}
	c := New(managedPanel{}, local, local, "{}", "")
	c.StartLocalManagement()
	deadline := time.Now().Add(5 * time.Second)
	for c.SyncStatuses()[0].State != "ok" {
		if time.Now().After(deadline) {
			t.Fatalf("local deployment did not finish: %+v", c.SyncStatuses())
		}
		time.Sleep(10 * time.Millisecond)
	}
	if _, err := c.CollectStats(context.Background()); err != nil {
		t.Fatal(err)
	}
	if *local != (localCounter{probes: 1, applies: 1, polls: 1}) {
		t.Fatalf("unexpected local operations %+v", local)
	}
}
