// Package inboundhealth tests the local listeners of the managed sing-box
// process. It does not contact a public address, upstream, or test URL.
package inboundhealth

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"net"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"time"

	"qingzhou/internal/store"
)

const (
	OK      = "ok"
	Failed  = "failed"
	Unknown = "unknown"
)

type Result struct {
	InboundID int64  `json:"inbound_id"`
	Status    string `json:"status"`
	Message   string `json:"message"`
	CheckedAt int64  `json:"checked_at"`
}

func loopbackHosts(listen string) []string {
	switch strings.TrimSpace(listen) {
	case "", "localhost", "0.0.0.0":
		return []string{"127.0.0.1"}
	case "::", "::0":
		return []string{"::1", "127.0.0.1"}
	}
	ip, err := netip.ParseAddr(listen)
	if err != nil || ip.Zone() != "" || !ip.Unmap().IsLoopback() {
		return nil
	}
	return []string{ip.Unmap().String()}
}

func loopback(listen string) string {
	hosts := loopbackHosts(listen)
	if len(hosts) == 0 {
		return ""
	}
	return hosts[0]
}

// CheckLocal has no address or port parameters. A missing result or an
// unsupported listener is never proof that deployment succeeded.
func CheckLocal(ctx context.Context, st *store.Store) ([]Result, error) {
	targets, err := st.LocalInboundTargets()
	if err != nil {
		return nil, err
	}
	results := make([]Result, len(targets))
	jobs := make(chan int)
	var wg sync.WaitGroup
	for range min(4, len(targets)) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range jobs {
				status, message := check(ctx, targets[i])
				results[i] = Result{InboundID: targets[i].ID, Status: status, Message: message, CheckedAt: time.Now().Unix()}
			}
		}()
	}
dispatch:
	for i := range targets {
		select {
		case <-ctx.Done():
			break dispatch
		case jobs <- i:
		}
	}
	close(jobs)
	wg.Wait()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return results, nil
}

func check(parent context.Context, target store.LocalInboundTarget) (string, string) {
	if target.Problem != "" {
		return Failed, target.Problem
	}
	if target.Skip != "" {
		return Unknown, target.Skip
	}
	hosts := loopbackHosts(target.Listen)
	if len(hosts) == 0 || target.Port < 1 || target.Port > 65535 {
		return Unknown, "仅自检本机回环或通配监听"
	}
	ctx, cancel := context.WithTimeout(parent, 3*time.Second)
	defer cancel()
	var conn net.Conn
	var err error
	for _, host := range hosts {
		conn, err = (&net.Dialer{}).DialContext(ctx, "tcp", net.JoinHostPort(host, strconv.Itoa(target.Port)))
		if err == nil {
			break
		}
	}
	if err != nil {
		return Failed, "TCP 连接失败，请检查进程与监听端口"
	}
	defer conn.Close()
	if !target.TLS {
		return OK, "本机 TCP 连接成功"
	}
	if target.Leaf == nil || target.Name == "" {
		return Unknown, "缺少 TLS 校验信息"
	}
	roots := x509.NewCertPool()
	roots.AddCert(target.Leaf)
	secure := tls.Client(conn, &tls.Config{
		MinVersion: tls.VersionTLS12,
		ServerName: target.Name,
		RootCAs:    roots,
		VerifyConnection: func(cs tls.ConnectionState) error {
			if len(cs.PeerCertificates) == 0 || !cs.PeerCertificates[0].Equal(target.Leaf) {
				return errors.New("unexpected listener certificate")
			}
			return nil
		},
	})
	if err := secure.HandshakeContext(ctx); err != nil {
		return Failed, "TCP 已连接，TLS 握手或证书验证失败，请核对 SNI 与已部署证书"
	}
	return OK, "本机 TCP 和 TLS 证书验证成功"
}
