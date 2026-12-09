// Package safehttp blocks outbound fetches from dialing loopback, private,
// link-local, or CGNAT addresses. Catalog and download clients use it so a
// theme URL cannot be pointed at cloud metadata or another local service.
package safehttp

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"

	"golang.org/x/net/http/httpproxy"
)

// specialUse lists IANA ranges that are not globally routable destinations and
// are not already covered by IsPrivate / IsLoopback / IsLinkLocal. Documentation
// ranges (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24, 2001:db8::/32) stay
// out: this helper also decides whether an address is a usable public node
// host, and the panel uses those ranges as ordinary public stand-ins.
var specialUse = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.88.99.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("255.255.255.255/32"),
	netip.MustParsePrefix("100::/64"),
	netip.MustParsePrefix("2001:10::/28"),
	netip.MustParsePrefix("2001:20::/28"),
}

// IsInternalIP reports whether ip is loopback, private, link-local, multicast,
// unspecified, or another non-routable special-purpose address an admin-supplied
// fetch URL must not be allowed to reach. Documentation ranges are not included.
func IsInternalIP(ip net.IP) bool {
	if ip == nil {
		return true
	}
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsUnspecified() || ip.IsMulticast() ||
		ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() {
		return true
	}
	addr, ok := netip.AddrFromSlice(ip)
	if !ok {
		return true
	}
	addr = addr.Unmap()
	for _, prefix := range specialUse {
		if prefix.Contains(addr) {
			return true
		}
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
