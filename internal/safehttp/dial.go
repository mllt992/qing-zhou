// Package safehttp blocks outbound fetches from dialing loopback, private,
// link-local, or CGNAT addresses. Catalog and download clients use it so a
// theme URL cannot be pointed at cloud metadata or another local service.
package safehttp

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"golang.org/x/net/http/httpproxy"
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

// NewClient is an HTTP client for theme catalog and download fetches.
// Direct connections refuse internal addresses. HTTP_PROXY / HTTPS_PROXY /
// NO_PROXY are honored: when a proxy is configured for the target, the dial
// goes to that proxy (including a proxy on localhost or a LAN address the
// operator set) and the private-address block stays on direct dials.
// timeout covers the whole request, including the body.
func NewClient(timeout time.Duration) *http.Client {
	if timeout <= 0 {
		timeout = 20 * time.Second
	}
	dialer := &net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}
	safeDial := DialContext(net.DefaultResolver.LookupIPAddr, dialer.DialContext)
	return &http.Client{
		Timeout: timeout,
		Transport: &http.Transport{
			Proxy:                 proxyFromEnvironment,
			MaxIdleConns:          32,
			MaxIdleConnsPerHost:   2,
			MaxConnsPerHost:       4,
			IdleConnTimeout:       90 * time.Second,
			TLSHandshakeTimeout:   5 * time.Second,
			ResponseHeaderTimeout: 10 * time.Second,
			DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
				if isConfiguredProxyAddr(addr) {
					return dialer.DialContext(ctx, network, addr)
				}
				return safeDial(ctx, network, addr)
			},
		},
	}
}

// proxyFromEnvironment matches net/http.ProxyFromEnvironment but reads the
// environment on every call. The standard helper caches the first lookup for
// the life of the process, which would ignore a proxy configured before start
// only if tests (or a supervisor) change the variables later; production still
// sees the variables that were set when the process started.
func proxyFromEnvironment(req *http.Request) (*url.URL, error) {
	if req == nil || req.URL == nil {
		return nil, nil
	}
	return httpproxy.FromEnvironment().ProxyFunc()(req.URL)
}

// isConfiguredProxyAddr reports whether addr is the HTTP or HTTPS proxy from
// the environment. Those dials are the operator's proxy, not the catalog host,
// so a loopback or LAN proxy is allowed. Direct dials keep the private-address block.
func isConfiguredProxyAddr(addr string) bool {
	cfg := httpproxy.FromEnvironment()
	for _, raw := range []string{cfg.HTTPProxy, cfg.HTTPSProxy} {
		u, err := parseProxyURL(raw)
		if err != nil || u == nil {
			continue
		}
		if sameHostPort(addr, proxyCanonicalAddr(u)) {
			return true
		}
	}
	return false
}

func parseProxyURL(raw string) (*url.URL, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, nil
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" || u.Host == "" {
		u, err = url.Parse("http://" + raw)
		if err != nil || u.Host == "" {
			return nil, err
		}
	}
	return u, nil
}

func proxyCanonicalAddr(u *url.URL) string {
	host := u.Hostname()
	port := u.Port()
	if port == "" {
		switch strings.ToLower(u.Scheme) {
		case "https":
			port = "443"
		case "socks5", "socks5h":
			port = "1080"
		default:
			port = "80"
		}
	}
	return net.JoinHostPort(host, port)
}

func sameHostPort(a, b string) bool {
	ah, ap, errA := net.SplitHostPort(a)
	bh, bp, errB := net.SplitHostPort(b)
	if errA != nil || errB != nil {
		return strings.EqualFold(a, b)
	}
	return strings.EqualFold(ah, bh) && ap == bp
}
