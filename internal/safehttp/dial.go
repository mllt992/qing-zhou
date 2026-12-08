// Package safehttp blocks outbound fetches from dialing loopback, private,
// link-local, or CGNAT addresses. Catalog and download clients use it so a
// theme URL cannot be pointed at cloud metadata or another local service.
package safehttp

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"time"
)

// IsInternalIP reports whether ip is loopback, private, link-local, unspecified,
// or CGNAT — addresses an admin-supplied fetch URL must not be allowed to reach.
func IsInternalIP(ip net.IP) bool {
	if ip == nil {
		return true
	}
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsUnspecified() ||
		ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() {
		return true
	}
	// 100.64.0.0/10 (CGNAT) — not covered by IsPrivate.
	if v4 := ip.To4(); v4 != nil && v4[0] == 100 && v4[1] >= 64 && v4[1] <= 127 {
		return true
	}
	return false
}

// DialContext resolves exactly once, rejects every internal answer, then dials
// only vetted IPs. No second lookup runs, so a DNS rebinding between resolve
// and connect cannot steer the dial onto a private address.
func DialContext(lookup func(context.Context, string) ([]net.IPAddr, error), dial func(context.Context, string, string) (net.Conn, error)) func(context.Context, string, string) (net.Conn, error) {
	return func(ctx context.Context, network, addr string) (net.Conn, error) {
		// Transport may keep a dial alive for reuse after a request is canceled.
		// Bound DNS and all fallback addresses together, not just each TCP dial.
		ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		host, port, err := net.SplitHostPort(addr)
		if err != nil {
			return nil, err
		}
		ips, err := lookup(ctx, host)
		if err != nil {
			return nil, err
		}
		if len(ips) == 0 {
			return nil, fmt.Errorf("主机没有可用地址")
		}
		for _, ip := range ips {
			if IsInternalIP(ip.IP) {
				return nil, fmt.Errorf("拒绝连接到内网地址 %s", ip.IP)
			}
		}
		var lastErr error
		for _, ip := range ips {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			conn, err := dial(ctx, network, net.JoinHostPort(ip.IP.String(), port))
			if err == nil {
				return conn, nil
			}
			lastErr = err
		}
		return nil, lastErr
	}
}

// NewClient is an HTTP client that refuses internal addresses and does not
// honor HTTP_PROXY. timeout covers the whole request, including the body.
func NewClient(timeout time.Duration) *http.Client {
	if timeout <= 0 {
		timeout = 20 * time.Second
	}
	dialer := &net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}
	return &http.Client{
		Timeout: timeout,
		Transport: &http.Transport{
			Proxy:                 nil,
			MaxIdleConns:          32,
			MaxIdleConnsPerHost:   2,
			MaxConnsPerHost:       4,
			IdleConnTimeout:       90 * time.Second,
			TLSHandshakeTimeout:   5 * time.Second,
			ResponseHeaderTimeout: 10 * time.Second,
			DialContext:           DialContext(net.DefaultResolver.LookupIPAddr, dialer.DialContext),
		},
	}
}
