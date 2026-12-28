package sshctl

import (
	"context"
	"errors"
	"golang.org/x/crypto/ssh"
	"io"
	"net"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func pooledFixture(t *testing.T) (*RemoteManager, *ServerConfig) {
	t.Helper()
	host, port := startApplyTestSSHServer(t, func(cmd string) (string, uint32) { return cmd, 0 })
	manager := New()
	t.Cleanup(manager.Close)
	return manager, &ServerConfig{ID: 1, Host: host, Port: port, SSHUser: "fixture", SSHPassword: "test"}
}

func waitTransportClosed(t *testing.T, c *ssh.Client) {
	t.Helper()
	done := make(chan struct{})
	go func() { _ = c.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("transport still open")
	}
}

func TestPoolConcurrentCheckoutSharesOneConnectionAndRecovers(t *testing.T) {
	manager, cfg := pooledFixture(t)
	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()
	var pins atomic.Int32
	manager.SetHostKeyPersister(func(int64, string) error { pins.Add(1); return nil })
	var wg sync.WaitGroup
	clients := make(chan *ssh.Client, 8)
	for range cap(clients) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			c, release, err := manager.acquire(ctx, cfg, false)
			if err != nil {
				t.Error(err)
				return
			}
			defer release()
			clients <- c
		}()
	}
	wg.Wait()
	close(clients)
	first := <-clients
	if first == nil || pins.Load() != 1 {
		t.Fatalf("cold handshakes: %d", pins.Load())
	}
	for c := range clients {
		if c != first {
			t.Fatal("duplicate transport")
		}
	}
	if cfg.HostKey != "" {
		t.Fatal("mutated caller configuration")
	}
	_ = first.Close()
	second, release, err := manager.acquire(ctx, cfg, false)
	if err != nil {
		t.Fatal(err)
	}
	release()
	if second == first || pins.Load() != 1 {
		t.Fatal("failed to reconnect with the original pin")
	}
	if out, err := manager.RunCommand(ctx, cfg, "fixture"); err != nil || out != "fixture" {
		t.Fatalf("reconnected command: %q, %v", out, err)
	}
	rotated := *cfg
	rotated.SSHPassword = "rotated"
	third, release, err := manager.acquire(ctx, &rotated, false)
	if err != nil {
		t.Fatal(err)
	}
	release()
	if third == second {
		t.Fatal("credential rotation reused old transport")
	}
	waitTransportClosed(t, second)
	rotated.HostKey = "malformed pin"
	if _, _, err = manager.acquire(ctx, &rotated, false); err == nil {
		t.Fatal("cached transport bypassed new host pin")
	}
	waitTransportClosed(t, third)
}

func TestPoolWritesSerializeAcrossManagersWithoutBlockingReadersOrOtherServers(t *testing.T) {
	m, cfg := pooledFixture(t)
	other := New(WithPool(m.pool))
	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()
	first, release, err := m.acquire(ctx, cfg, true)
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	wait, stop := context.WithTimeout(ctx, 30*time.Millisecond)
	defer stop()
	if _, _, err = other.acquire(wait, cfg, true); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("writer gate: %v", err)
	}
	read, done, err := other.acquire(ctx, cfg, false)
	if err != nil {
		t.Fatal(err)
	}
	done()
	if read != first {
		t.Fatal("reader opened another connection")
	}
	second := *cfg
	second.ID++
	independent, done, err := other.acquire(ctx, &second, true)
	if err != nil {
		t.Fatal(err)
	}
	done()
	if independent == first {
		t.Fatal("servers shared transport")
	}
	release()
	release()
	if _, done, err = other.acquire(ctx, cfg, true); err != nil {
		t.Fatal(err)
	}
	done()
	m.pool.Evict(cfg.ID)
	waitTransportClosed(t, first)
	if out, err := other.RunCommand(ctx, &second, "still live"); err != nil || out != "still live" {
		t.Fatal(out, err)
	}
	m.Close()
	waitTransportClosed(t, independent)
	if _, _, err := other.acquire(ctx, cfg, false); !errors.Is(err, net.ErrClosed) {
		t.Fatal(err)
	}
}

func TestPoolTunnelPinsTransportUntilLastRelease(t *testing.T) {
	m, cfg := pooledFixture(t)
	m.pool.idle = 50 * time.Millisecond
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	c, release, err := m.acquire(ctx, cfg, false)
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	tunnel, err := m.DialTunnel(ctx, cfg, "127.0.0.1:18080")
	if err != nil {
		t.Fatal(err)
	}
	defer tunnel.Close()
	release()
	time.Sleep(2 * m.pool.idle)
	if _, err = tunnel.Write([]byte("stats")); err != nil {
		t.Fatal(err)
	}
	buf := make([]byte, 5)
	if _, err = io.ReadFull(tunnel, buf); err != nil || string(buf) != "stats" {
		t.Fatalf("tunnel: %q, %v", buf, err)
	}
	reader, done, err := m.acquire(ctx, cfg, false)
	if err != nil {
		t.Fatal(err)
	}
	_ = tunnel.Close()
	if reader != c {
		t.Fatal("live tunnel lost its transport")
	}
	if out, err := m.run(ctx, reader, "read"); err != nil || out != "read" {
		t.Fatalf("tunnel disrupted reader: %q, %v", out, err)
	}
	done()
	waitTransportClosed(t, c)
}

func TestPoolEvictsPendingHandshake(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	m := New()
	defer m.Close()
	cfg := &ServerConfig{ID: 7, Host: "127.0.0.1", Port: ln.Addr().(*net.TCPAddr).Port, SSHUser: "fixture", SSHPassword: "test"}
	result := make(chan error, 1)
	go func() { _, err := m.RunCommand(t.Context(), cfg, "never"); result <- err }()
	raw, err := ln.Accept()
	if err != nil {
		t.Fatal(err)
	}
	defer raw.Close()
	m.pool.Evict(cfg.ID)
	select {
	case err := <-result:
		if err == nil {
			t.Fatal("evicted handshake succeeded")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("eviction left a handshake waiting")
	}
}
