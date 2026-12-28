package sshctl

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"
)

// Pool is shared by the panel's controller and request-scoped SSH managers.
// Its zero value is usable. No lock is held across network I/O.
type Pool struct {
	mu      sync.Mutex
	servers map[int64]*transport
	closed  bool
	idle    time.Duration
}

type transport struct {
	id             int64
	identity       [sha256.Size]byte
	pin            string
	unpinned       bool
	client         *ssh.Client
	users          int
	timer          *time.Timer
	ctx            context.Context
	cancel         context.CancelFunc
	connect, write chan struct{}
}

func WithPool(p *Pool) Option {
	return func(m *RemoteManager) {
		if p != nil {
			m.pool = p
		}
	}
}

// Close drains a standalone manager. When managers share a Pool the owner
// closes it once, after the panel's handlers have drained.
func (m *RemoteManager) Close() { m.pool.Close() }

// fingerprint binds a transport to its connection settings without retaining
// credentials in the pool or making secrets part of loggable map keys.
func fingerprint(c *ServerConfig) [sha256.Size]byte {
	h := sha256.New()
	for _, field := range []string{netAddr(c.Host, c.Port), c.SSHUser, c.SSHKey, c.SSHKeyPass, c.SSHPassword, c.SSHKeyPath} {
		fmt.Fprintf(h, "%d:", len(field))
		io.WriteString(h, field)
	}
	var result [sha256.Size]byte
	copy(result[:], h.Sum(nil))
	return result
}

// detach is called with p.mu held. It also cancels an in-flight handshake.
func (p *Pool) detach(t *transport) *ssh.Client {
	delete(p.servers, t.id)
	if t.timer != nil {
		t.timer.Stop()
	}
	t.cancel()
	return t.client
}

// Evict immediately invalidates a deleted, edited or explicitly unpinned host.
func (p *Pool) Evict(id int64) {
	p.mu.Lock()
	var client *ssh.Client
	if t := p.servers[id]; t != nil {
		client = p.detach(t)
	}
	p.mu.Unlock()
	if client != nil {
		_ = client.Close()
	}
}

func (p *Pool) Close() {
	p.mu.Lock()
	p.closed = true
	var clients []*ssh.Client
	for _, t := range p.servers {
		if client := p.detach(t); client != nil {
			clients = append(clients, client)
		}
	}
	p.mu.Unlock()
	for _, client := range clients {
		_ = client.Close()
	}
}

func (p *Pool) reserve(c *ServerConfig) (*transport, error) {
	key := fingerprint(c)
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return nil, net.ErrClosed
	}
	if p.servers == nil {
		p.servers = make(map[int64]*transport)
	}
	t := p.servers[c.ID]
	var stale *ssh.Client
	if t != nil && (t.identity != key || t.pin != c.HostKey && !(t.unpinned && c.HostKey == "")) {
		stale = p.detach(t)
		t = nil
	}
	if t == nil {
		ctx, cancel := context.WithCancel(context.Background())
		t = &transport{id: c.ID, identity: key, pin: c.HostKey, unpinned: c.HostKey == "",
			ctx: ctx, cancel: cancel, connect: make(chan struct{}, 1), write: make(chan struct{}, 1)}
		p.servers[c.ID] = t
	}
	if t.timer != nil {
		t.timer.Stop()
		t.timer = nil
	}
	t.users++
	p.mu.Unlock()
	if stale != nil {
		_ = stale.Close()
	}
	return t, nil
}

func (p *Pool) release(t *transport) {
	p.mu.Lock()
	defer p.mu.Unlock()
	t.users--
	if t.users != 0 || p.servers[t.id] != t {
		return
	}
	if t.client == nil {
		p.detach(t)
		return
	}
	idle := p.idle
	if idle == 0 {
		idle = 45 * time.Second
	}
	var timer *time.Timer
	timer = time.AfterFunc(idle, func() {
		p.mu.Lock()
		var client *ssh.Client
		if p.servers[t.id] == t && t.users == 0 && t.timer == timer {
			client = p.detach(t)
		}
		p.mu.Unlock()
		if client != nil {
			_ = client.Close()
		}
	})
	t.timer = timer
}

func (t *transport) lock(ctx context.Context, gate chan struct{}) error {
	select {
	case gate <- struct{}{}:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	case <-t.ctx.Done():
		return net.ErrClosed
	}
}

// Check a cached connection before opening a session. A negative SSH reply
// is enough to prove liveness. Never replay an exec after it could have run.
func alive(ctx context.Context, client *ssh.Client) bool {
	done := make(chan error, 1)
	go func() {
		_, _, err := client.SendRequest("keepalive@openssh.com", true, nil)
		done <- err
	}()
	select {
	case err := <-done:
		return err == nil
	case <-ctx.Done():
		return false
	}
}

func (m *RemoteManager) connect(ctx context.Context, t *transport, c *ServerConfig) (*ssh.Client, error) {
	if err := t.lock(ctx, t.connect); err != nil {
		return nil, err
	}
	defer func() { <-t.connect }()
	p := m.pool
	p.mu.Lock()
	client := t.client
	// A stale configuration copy may predate the first successful pin.
	// Reconnect against the learned key until an explicit eviction.
	c.HostKey = t.pin
	p.mu.Unlock()
	if t.ctx.Err() != nil {
		return nil, net.ErrClosed
	}
	if client != nil {
		timeout := 8 * time.Second
		if m.timeout > 0 {
			timeout = min(timeout, m.timeout)
		}
		probe, cancel := context.WithTimeout(ctx, timeout)
		ok := alive(probe, client)
		cancel()
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if ok {
			return client, nil
		}
		// Never close a shared transport while another active session/deploy
		// holds a lease on it. A brief keepalive timeout on a busy link must
		// not tear down an in-flight ApplyConfigForce.
		p.mu.Lock()
		users := t.users
		stillCurrent := p.servers[t.id] == t
		p.mu.Unlock()
		if stillCurrent && users > 1 {
			return client, nil
		}
		_ = client.Close()
	}
	dial, cancel := context.WithCancel(ctx)
	stop := context.AfterFunc(t.ctx, cancel)
	defer stop()
	defer cancel()
	client, err := m.dial(dial, c)
	if err != nil {
		return nil, err
	}
	p.mu.Lock()
	if p.servers[t.id] != t {
		p.mu.Unlock()
		_ = client.Close()
		return nil, net.ErrClosed
	}
	t.client, t.pin = client, c.HostKey
	p.mu.Unlock()
	return client, nil
}

func (m *RemoteManager) acquire(ctx context.Context, cfg *ServerConfig, write bool) (*ssh.Client, func(), error) {
	if cfg == nil {
		return nil, nil, errors.New("ssh: missing server configuration")
	}
	if err := ctx.Err(); err != nil {
		return nil, nil, err
	}
	// Host-key pinning mutates a private copy. Re-read file keys on every
	// checkout, including permission checks, so rotation takes effect now.
	c := *cfg
	if c.ID <= 0 {
		client, err := m.dial(ctx, &c)
		if err != nil {
			return nil, nil, err
		}
		return client, func() { _ = client.Close() }, nil
	}
	if c.SSHKeyPath != "" {
		data, err := ReadKeyFile(m.keyDir, c.SSHKeyPath)
		if err != nil {
			m.pool.Evict(c.ID)
			return nil, nil, err
		}
		c.SSHKey, c.SSHKeyPath = string(data), ""
	}
	t, err := m.pool.reserve(&c)
	if err != nil {
		return nil, nil, err
	}
	if write {
		if err := t.lock(ctx, t.write); err != nil {
			m.pool.release(t)
			return nil, nil, err
		}
	}
	release := sync.OnceFunc(func() {
		if write {
			<-t.write
		}
		m.pool.release(t)
	})
	client, err := m.connect(ctx, t, &c)
	if err != nil {
		release()
		return nil, nil, err
	}
	return client, release, nil
}
