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

func loopback(listen string) string {
	switch strings.TrimSpace(listen) {
	case "", "localhost", "0.0.0.0":
		return "127.0.0.1"
	case "::", "::0":
		return "::1"
	}
	ip, err := netip.ParseAddr(listen)
	if err != nil || ip.Zone() != "" || !ip.Unmap().IsLoopback() {
		return ""
	}
	return ip.Unmap().String()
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
	host := loopback(target.Listen)
	if host == "" || target.Port < 1 || target.Port > 65535 {
		return Unknown, "仅自检本机回环或通配监听"
	}
	ctx, cancel := context.WithTimeout(parent, 2*time.Second)
	defer cancel()
	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", net.JoinHostPort(host, strconv.Itoa(target.Port)))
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
