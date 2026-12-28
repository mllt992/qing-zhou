package sshctl

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"

	"qingzhou/internal/sbproc"
)

func TestManagedListenerRejectsOffHostAndInvalidTargets(t *testing.T) {
	for _, listen := range []string{"169.254.169.254", "192.0.2.1", "example.invalid", "::1%eth0", "127.0.0.1:443"} {
		if loopbackAddr(listen, 443) != "" {
			t.Fatalf("allowed %q", listen)
		}
	}
	if loopbackAddr("::", 8443) != "[::1]:8443" || loopbackAddr("0.0.0.0", 1080) != "127.0.0.1:1080" || loopbackAddr("", 65536) != "" {
		t.Fatal("loopback conversion failed")
	}
}

func TestManagedListenerChecksPresentedTLSCertificate(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) }))
	defer server.Close()
	leaf := server.Certificate()
	host, port, err := net.SplitHostPort(server.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	target := ManagedListener{ID: 2, Port: server.Listener.Addr().(*net.TCPAddr).Port, Listen: host, Kind: "http", TLS: true, Name: host, Leaf: leaf}
	if loopbackAddr(target.Listen, target.Port) != net.JoinHostPort(host, port) {
		t.Fatal("expected local fixture address")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := target.check(ctx, (&net.Dialer{}).DialContext); err != nil {
		t.Fatal(err)
	}
	target.Name = "wrong.invalid"
	if err := target.check(ctx, (&net.Dialer{}).DialContext); err == nil {
		t.Fatal("accepted wrong TLS name")
	}
}

func TestManagedBusinessAcceptanceAndRollback(t *testing.T) {
	for _, mode := range []string{"pass", "reject", "timeout", "unconfirmed", "noop"} {
		t.Run(mode, func(t *testing.T) {
			node := newFakeNode()
			file := "/etc/sing-box/config.json"
			previous := string(remoteBytes([]byte(`{"version":1}`)))
			candidate := []byte(`{"version":2}`)
			node.files[file] = previous
			node.active = true
			if mode == "noop" {
				node.files[file] = string(remoteBytes(candidate))
			}
			var probes atomic.Int32
			host, port := startApplyTestSSHServerWithInput(t, node.handleWithInput, func(incoming ssh.NewChannel) {
				var details struct {
					Host       string
					Port       uint32
					Source     string
					SourcePort uint32
				}
				if err := ssh.Unmarshal(incoming.ExtraData(), &details); err != nil || details.Host != "127.0.0.1" || details.Port != 1080 {
					_ = incoming.Reject(ssh.Prohibited, "outside fixture")
					return
				}
				channel, requests, err := incoming.Accept()
				if err != nil {
					return
				}
				defer channel.Close()
				go ssh.DiscardRequests(requests)
				var hello [4]byte
				if _, err := io.ReadFull(channel, hello[:]); err != nil || hello != [4]byte{5, 2, 0, 2} {
					return
				}
				probes.Add(1)
				if node.file(file) == previous && mode != "unconfirmed" || mode == "pass" {
					_, _ = channel.Write([]byte{5, 2})
				} else if mode == "timeout" {
					_, _ = io.Copy(io.Discard, channel)
				} else {
					_, _ = channel.Write([]byte{5, 255})
				}
			})
			cfg := &ServerConfig{ID: 1, Host: host, Port: port, SSHUser: "root", SSHPassword: "fixture", ConfigPath: file,
				BusinessListeners: []ManagedListener{{ID: 7, Listen: "0.0.0.0", Port: 1080, Kind: "mixed"}}}
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			if mode == "timeout" {
				go func() {
					for probes.Load() == 0 && ctx.Err() == nil {
						time.Sleep(10 * time.Millisecond)
					}
					cancel()
				}()
			}
			changed, err := New(WithTimeout(3*time.Second)).ApplyConfig(ctx, cfg, candidate)
			if probes.Load() == 0 {
				t.Fatal("no independent probe")
			}
			if mode == "pass" {
				if err != nil || !changed || node.restartCount() != 1 {
					t.Fatalf("pass changed=%v error=%v", changed, err)
				}
				return
			}
			if mode == "noop" {
				if err == nil || changed || node.restartCount() != 0 {
					t.Fatalf("bad no-op restarted: %v", err)
				}
				return
			}
			if !changed || !errors.Is(err, ErrRejectedBusiness) || node.restartCount() != 2 || node.file(file) != previous {
				t.Fatalf("did not withdraw rejected config: %v", err)
			}
			var restored *sbproc.ConfigApplyError
			if mode == "unconfirmed" {
				if errors.As(err, &restored) || !strings.Contains(err.Error(), "回退复验") {
					t.Fatalf("false rollback success: %v", err)
				}
			} else if !errors.As(err, &restored) || !restored.Restored || probes.Load() < 2 {
				t.Fatalf("rollback was not verified: %v", err)
			}
		})
	}
}

func TestLoopbackFallbackAndPermanentErrors(t *testing.T) {
	addrs := loopbackAddrs("::", 443)
	if len(addrs) != 2 || addrs[0] != "[::1]:443" || addrs[1] != "127.0.0.1:443" {
		t.Fatalf("unexpected loopbackAddrs: %v", addrs)
	}
	var tried []string
	target := ManagedListener{ID: 9, Listen: "::", Port: 443, Kind: "vless"}
	err := target.check(context.Background(), func(_ context.Context, _, addr string) (net.Conn, error) {
		tried = append(tried, addr)
		if addr == "[::1]:443" {
			return nil, errors.New("network is unreachable")
		}
		a, b := net.Pipe()
		go func() { _ = b.Close() }()
		return a, nil
	})
	if err != nil || len(tried) != 2 || tried[0] != "[::1]:443" || tried[1] != "127.0.0.1:443" {
		t.Fatalf("fallback failed: tried=%v err=%v", tried, err)
	}

	var calls int
	err = verifyListeners(context.Background(), []ManagedListener{target}, func(_ context.Context, _, _ string) (net.Conn, error) {
		calls++
		return nil, &ssh.OpenChannelError{Reason: ssh.Prohibited, Message: "administratively prohibited"}
	})
	if err == nil || calls != 1 || !strings.Contains(err.Error(), "AllowTcpForwarding") {
		t.Fatalf("expected single permanent prohibited error, calls=%d err=%v", calls, err)
	}
}

func TestFilterRestoredListenersDropsNewAndUpdatesChangedCert(t *testing.T) {
	oldCfg := []byte(`{"inbounds":[{"type":"mixed","listen":"::","listen_port":1080}]}`)
	candidates := []ManagedListener{
		{ID: 1, Kind: "mixed", Listen: "::", Port: 1080},
		{ID: 2, Kind: "vless", Listen: "::", Port: 8443},
	}
	got := filterRestoredListeners(oldCfg, candidates)
	if len(got) != 1 || got[0].ID != 1 {
		t.Fatalf("expected only old listener 1, got %+v", got)
	}
	// Non-sing-box fixture keeps legacy behavior.
	fixture := filterRestoredListeners([]byte(`{"version":1}`), candidates)
	if len(fixture) != 2 {
		t.Fatalf("expected legacy fixture to keep all listeners, got %+v", fixture)
	}
}
