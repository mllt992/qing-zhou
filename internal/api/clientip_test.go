package api

import (
	"net/http/httptest"
	"testing"
)

func TestClientIPTrustedProxyXFFRightmost(t *testing.T) {
	req := httptest.NewRequest("POST", "/api/auth/login", nil)
	req.RemoteAddr = "127.0.0.1:41234"
	req.Header.Set("X-Forwarded-For", "1.2.3.4, 198.51.100.7, 127.0.0.1")
	req.Header.Set("X-Real-IP", "1.2.3.4")

	if got := clientIP(req); got != "198.51.100.7" {
		t.Fatalf("clientIP = %q, want rightmost untrusted 198.51.100.7", got)
	}
}

func TestClientIPUntrustedPeerIgnoresHeaders(t *testing.T) {
	req := httptest.NewRequest("POST", "/api/auth/login", nil)
	req.RemoteAddr = "203.0.113.9:5555"
	req.Header.Set("X-Forwarded-For", "198.51.100.7")
	req.Header.Set("X-Real-IP", "198.51.100.8")

	if got := clientIP(req); got != "203.0.113.9" {
		t.Fatalf("clientIP = %q, want direct peer 203.0.113.9", got)
	}
}

func TestClientIPTrustedProxyFallsBackToValidXRealIP(t *testing.T) {
	req := httptest.NewRequest("POST", "/api/auth/login", nil)
	req.RemoteAddr = "127.0.0.1:41234"
	req.Header.Set("X-Forwarded-For", "not-an-ip, 127.0.0.1")
	req.Header.Set("X-Real-IP", "198.51.100.22")

	if got := clientIP(req); got != "198.51.100.22" {
		t.Fatalf("clientIP = %q, want 198.51.100.22", got)
	}
}
