package sbctl

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"

	"qingzhou/internal/singbox"
	"qingzhou/internal/sshctl"
	"qingzhou/internal/store"
)

type canaryFixture struct{ *relayDeployFixture }

func (f canaryFixture) ListSbInboundsByServer(id int64) ([]*store.SbInbound, error) {
	return f.inbounds, nil
}
func (f canaryFixture) GetSbTls(id int64) (*store.SbTls, error) {
	return nil, errors.New("no TLS profiles")
}
func (f canaryFixture) BuildSingboxConfigForServer(id int64, _ string, _ string, _ map[string][]singbox.User) ([]byte, error) {
	ib := f.inbounds[id]
	return []byte(fmt.Sprintf(`{"inbounds":[{"tag":"%s","type":"%s","listen_port":1080,"listen":"::"}]}`, ib.Tag, ib.Type)), nil
}

type canaryRemote struct {
	*orderedDeployment
	fixture   canaryFixture
	inspected int
}

func (r *canaryRemote) ReadRemoteConfigAtPath(_ context.Context, cfg *sshctl.ServerConfig, _ string) ([]byte, error) {
	r.inspected++
	return r.fixture.BuildSingboxConfigForServer(cfg.ID, "", "", nil)
}
func (r *canaryRemote) CheckListeners(_ context.Context, cfg *sshctl.ServerConfig) ([]sshctl.ListenerReport, error) {
	if len(cfg.BusinessListeners) != 1 || cfg.BusinessListeners[0].ID != 12 {
		return nil, errors.New("unregistered scope")
	}
	return []sshctl.ListenerReport{{InboundID: 12, Status: "handshake", Message: "本机测试夹具"}}, nil
}

func newCanaryFixture() (*Controller, *canaryRemote) {
	c, st, remote := newRelayDeployment()
	for _, ib := range st.inbounds {
		ib.Listen = "::"
		ib.ListenPort = 1080
		ib.Type = "mixed"
	}
	f := canaryFixture{st}
	c.st = f
	rm := &canaryRemote{orderedDeployment: remote, fixture: f}
	c.remoteMgr = rm
	return c, rm
}

func TestCanaryStopsFleetUnlessFirstLeafVerified(t *testing.T) {
	for _, mode := range []string{"ok", "failure", "tcp-only"} {
		t.Run(mode, func(t *testing.T) {
			c, rm := newCanaryFixture()
			if mode == "failure" {
				rm.fail = 2
			}
			if mode == "tcp-only" {
				rm.fixture.inbounds[2].Type = "vless"
			}
			ticket, err := c.ScheduleCanary(context.Background(), 2)
			if err != nil {
				t.Fatal(err)
			}
			waitDrained(t, c)
			state := c.status(AllTarget)
			if state.RequestRevision != ticket.Revision {
				t.Fatal("canary ticket superseded")
			}
			switch mode {
			case "ok":
				if state.State != "ok" || !slices.Equal(rm.calls, []int64{2, 3, 1, 0}) {
					t.Fatalf("order %v status %+v", rm.calls, state)
				}
			case "failure":
				if !slices.Equal(rm.calls, []int64{2}) || state.State != "failed" || !strings.Contains(c.status(1).Error, "停止全量") {
					t.Fatalf("continued after failed canary: %v %+v", rm.calls, state)
				}
			case "tcp-only":
				if len(rm.calls) != 0 || state.State != "failed" || !strings.Contains(c.status(2).Error, "仅支持监听") {
					t.Fatalf("insufficient evidence: %v %+v", rm.calls, state)
				}
			}
		})
	}
}

func TestCanaryRequiresIdleQueueAndRemoteLanding(t *testing.T) {
	c, rm := newCanaryFixture()
	for _, id := range []int64{-1, 0, 1} {
		if _, err := c.ScheduleCanary(context.Background(), id); err == nil {
			t.Fatalf("allowed %d", id)
		}
	}
	c.schedRunning = true
	if _, err := c.ScheduleCanary(context.Background(), 2); err == nil || len(rm.calls) != 0 {
		t.Fatal("accepted a concurrent rollout")
	}
}

func TestCheckRegisteredDoesNotAllowCrossServerOrDisabledTargets(t *testing.T) {
	c, rm := newCanaryFixture()
	if _, err := c.CheckRegistered(context.Background(), 2, 11); err == nil || rm.inspected != 0 {
		t.Fatal("cross-server probe")
	}
	rm.fixture.inbounds[2].Enabled = false
	if _, err := c.CheckRegistered(context.Background(), 2, 12); err == nil || rm.inspected != 0 {
		t.Fatal("disabled probe")
	}
	rm.fixture.inbounds[2].Enabled = true
	for _, id := range []int64{0, 12} {
		out, err := c.CheckRegistered(context.Background(), 2, id)
		if err != nil || len(out) != 1 || out[0].InboundID != 12 || out[0].Status != "handshake" {
			t.Fatalf("probe %v: %v", out, err)
		}
	}
	if len(rm.calls) != 0 {
		t.Fatal("self check changed a service")
	}
}

func TestSelfCheckDoesNotTrustRemoteCertificateName(t *testing.T) {
	st := listenerStore{}
	target := sshctl.ManagedListener{ID: 1, TLS: true, Name: "remote.invalid"}
	ib := &store.SbInbound{ID: 1, TlsID: 1}
	if err := pinRegisteredCertificate(st, ib, &target); err != nil || target.Name != "service.invalid" {
		t.Fatalf("registered name was not used: %s, %v", target.Name, err)
	}
	ib.TlsID = 0
	ib.Options = "{}"
	if err := pinRegisteredCertificate(st, ib, &target); err == nil {
		t.Fatal("accepted unregistered remote trust anchor")
	}
}

func TestCanaryRequiresEvidenceForEveryEnabledInbound(t *testing.T) {
	c, rm := newCanaryFixture()
	rm.fixture.inbounds = append(rm.fixture.inbounds, &store.SbInbound{ID: 19, ServerID: 2, Enabled: true, Tag: "udp-only", Type: "hysteria2", Listen: "::", ListenPort: 5000})
	if _, err := c.ScheduleCanary(context.Background(), 2); err != nil {
		t.Fatal(err)
	}
	waitDrained(t, c)
	if len(rm.calls) != 0 || c.status(AllTarget).State != "failed" {
		t.Fatal("rolled out with an unverified inbound")
	}
}
