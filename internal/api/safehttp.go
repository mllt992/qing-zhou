package api

import (
	"context"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/go-chi/chi/v5/middleware"

	"qingzhou/internal/safehttp"
)

const (
	themeUploadTimeout = 2 * time.Minute
	longOpTimeout      = 5 * time.Minute
)

func isLongRunningRequest(r *http.Request) bool {
	if r.Method != http.MethodPost {
		return false
	}
	p := r.URL.Path
	switch p {
	case "/api/admin/certs/acme",
		"/api/admin/sb/tls/acme",
		"/api/admin/setup/acme/install",
		"/mcp":
		return true
	}
	if strings.HasPrefix(p, "/api/admin/certs/") && (strings.HasSuffix(p, "/renew") || strings.HasSuffix(p, "/reissue")) {
		return true
	}
	return false
}

// isInternalIP reports whether ip is loopback, private, link-local, unspecified,
// or CGNAT — addresses an admin-supplied fetch URL must not be allowed to reach
// (SSRF: cloud metadata endpoints, localhost admin ports, LAN services).
func isInternalIP(ip net.IP) bool {
	return safehttp.IsInternalIP(ip)
}

// safeFetchClient returns an http.Client that verifies TLS and refuses to
// connect to internal addresses. The guard runs at dial time (resolving the
// host and dialing a vetted IP directly) so it also defeats DNS rebinding and
// redirects that point at internal hosts.
func safeFetchClient() *http.Client {
	dialer := &net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}
	return &http.Client{
		Timeout: 20 * time.Second,
		Transport: &http.Transport{
			MaxIdleConns:          32,
			MaxIdleConnsPerHost:   2,
			MaxConnsPerHost:       4,
			IdleConnTimeout:       90 * time.Second,
			TLSHandshakeTimeout:   5 * time.Second,
			ResponseHeaderTimeout: 10 * time.Second,
			DialContext:           safeFetchDialContext(net.DefaultResolver.LookupIPAddr, dialer.DialContext),
		},
	}
}

// Resolve exactly once, validate every answer, then dial only vetted IPs. No
// environment proxy is used: it would move DNS and SSRF enforcement elsewhere.
func safeFetchDialContext(lookup func(context.Context, string) ([]net.IPAddr, error), dial func(context.Context, string, string) (net.Conn, error)) func(context.Context, string, string) (net.Conn, error) {
	return safehttp.DialContext(lookup, dial)
}

// requestTimeoutMiddleware applies the standard API request timeout to every
// route except POST /api/admin/themes/upload (2m) and long-running ACME / setup
// / MCP routes (5m), extending the HTTP server write deadline accordingly.
func requestTimeoutMiddleware(defaultTimeout, uploadTimeout time.Duration) func(http.Handler) http.Handler {
	defaultMW := middleware.Timeout(defaultTimeout)
	uploadMW := middleware.Timeout(uploadTimeout)
	longMW := middleware.Timeout(longOpTimeout)
	return func(next http.Handler) http.Handler {
		defNext := defaultMW(next)
		upNext := uploadMW(next)
		longNext := longMW(next)
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method == http.MethodPost && r.URL.Path == "/api/admin/themes/upload" {
				upNext.ServeHTTP(w, r)
				return
			}
			if isLongRunningRequest(r) {
				_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(longOpTimeout + 15*time.Second))
				longNext.ServeHTTP(w, r)
				return
			}
			defNext.ServeHTTP(w, r)
		})
	}
}

// maxBodyMiddleware wraps every request body in an http.MaxBytesReader so a
// decode of an oversized body fails cleanly instead of buffering it all.
func maxBodyMiddleware(n int64) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Body != nil {
				limit := n
				if r.Method == http.MethodPost && r.URL.Path == "/api/admin/themes/upload" && limit < 33<<20 {
					limit = 33 << 20
				}
				r.Body = http.MaxBytesReader(w, r.Body, limit)
			}
			next.ServeHTTP(w, r)
		})
	}
}

// validFetchURL parses a user-supplied fetch URL and rejects non-HTTP schemes
// (file://, gopher://, etc.). Returns an error message, empty when acceptable.
func validFetchURL(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return "URL 格式错误"
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return "仅支持 http/https 链接"
	}
	if u.Host == "" {
		return "URL 缺少主机名"
	}
	return ""
}
