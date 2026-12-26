package sbctl

import (
	"context"
	"errors"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"qingzhou/internal/sshctl"
	"qingzhou/internal/store"
)

type relayDeployFixture struct {
	fleetStore
	inbounds []*store.SbInbound
	nodes    []*store.Node
	err      error
}

func (s *relayDeployFixture) ListSbInbounds() ([]*store.SbInbound, error) { return s.inbounds, s.err }
func (s *relayDeployFixture) ListNodes() ([]*store.Node, error)           { return s.nodes, nil }

type orderedDeployment struct {
	*boundedRemote
	mu               sync.Mutex
	calls            []int64
	fail             int64
	entered, release chan struct{}
}

func (r *orderedDeployment) apply(id int64) error {
	r.mu.Lock()
	r.calls = append(r.calls, id)
	r.mu.Unlock()
	if id == 2 && r.entered != nil {
		close(r.entered)
		<-r.release
	}
	if id == r.fail {
		return errors.New("模拟业务验收失败")
	}
	return nil
}
func (r *orderedDeployment) Apply([]byte) error { return r.apply(store.LocalNodeID) }
func (r *orderedDeployment) ApplyConfig(_ context.Context, cfg *sshctl.ServerConfig, _ []byte) (bool, error) {
	return true, r.apply(cfg.ID)
}

func newRelayDeployment() (*Controller, *relayDeployFixture, *orderedDeployment) {
	f := &relayDeployFixture{
		inbounds: []*store.SbInbound{
			{ID: 10, Tag: "panel", Enabled: true, ServerID: 0, UpstreamInboundID: 11},
			{ID: 11, Tag: "entry", Enabled: true, ServerID: 1},
			{ID: 12, Tag: "landing", Enabled: true, ServerID: 2},
			{ID: 13, Tag: "independent", Enabled: true, ServerID: 3},
		},
		nodes: []*store.Node{
			{Type: "self_built", Enabled: true, InboundTag: "entry", RouteUpstreamInboundID: 12},
			{Type: "self_built", Enabled: true, InboundTag: "independent", RouteUpstreamInboundID: 12, RouteUpstreamBroken: true},
		},
	}
	for id := int64(1); id <= 3; id++ {
		f.servers = append(f.servers, &store.Server{ID: id, Host: "192.0.2.1", Enabled: true})
	}
	remote := &orderedDeployment{boundedRemote: &boundedRemote{}, fail: -1}
	c := New(f, remote, nil, "{}", "")
	c.remoteMgr = remote
	for _, s := range f.servers {
		c.statsCap[s.ID] = statsProbe{ok: true}
	}
	return c, f, remote
}

func TestRelayDeploymentWaitsForLandingAndPanel(t *testing.T) {
	c, _, remote := newRelayDeployment()
	remote.entered = make(chan struct{})
	remote.release = make(chan struct{})
	done := make(chan error, 1)
	go func() { done <- c.Rebuild() }()
	select {
	case <-remote.entered:
	case <-time.After(2 * time.Second):
		close(remote.release)
		t.Fatal("landing never entered")
	}
	remote.mu.Lock()
	early := slices.Contains(remote.calls, int64(1)) || slices.Contains(remote.calls, int64(0))
	remote.mu.Unlock()
	close(remote.release)
	if err := <-done; err != nil || early {
		t.Fatalf("overlapping apply %v: %v", remote.calls, err)
	}
	if len(remote.calls) != 4 || !slices.Equal(remote.calls[2:], []int64{1, 0}) {
		t.Fatalf("expected remote and panel after landing verification, got %v", remote.calls)
	}
}

func TestRelayDeploymentFailureOnlyBlocksDependentNodes(t *testing.T) {
	c, _, remote := newRelayDeployment()
	remote.fail = 2
	if err := c.Rebuild(); err == nil {
		t.Fatal("failure not surfaced")
	}
	if len(remote.calls) != 2 || c.status(3).State != "ok" || !strings.Contains(c.status(2).Error, "业务验收失败") ||
		!strings.Contains(c.status(1).Error, "落地服务器 2") || !strings.Contains(c.status(0).Error, "落地服务器 1") {
		t.Fatalf("applies %v, results %+v", remote.calls, c.SyncStatuses())
	}
}

func TestRelayDeploymentBlocksCycleAndMissingTopology(t *testing.T) {
	c, store, remote := newRelayDeployment()
	store.inbounds[2].UpstreamInboundID = 10
	if err := c.Rebuild(); err == nil || !strings.Contains(c.status(2).Error, "循环") || !slices.Equal(remote.calls, []int64{3}) {
		t.Fatalf("cycle %v: %v", remote.calls, err)
	}
	store.err = errors.New("topology unavailable")
	if err := c.Rebuild(); err == nil || len(remote.calls) != 1 {
		t.Fatal("applied despite missing topology")
	}
}

func TestRelayDeploymentOrdersQueuedRequestsWithoutExpandingScope(t *testing.T) {
	c, _, _ := newRelayDeployment()
	var calls []int64
	apply := func(id int64) {
		calls = append(calls, id)
		c.setStatus(id, "ok", "")
	}
	c.deployQueued([]int64{0, 1, 2}, apply)
	if !slices.Equal(calls, []int64{2, 1, 0}) {
		t.Fatalf("order %v", calls)
	}
	calls = nil
	c.deployQueued([]int64{0, 1}, apply)
	if !slices.Equal(calls, []int64{1, 0}) {
		t.Fatalf("scope expanded %v", calls)
	}
}
