package safehttp

import (
	"context"
	"crypto/tls"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func clearProxyEnv(t *testing.T) {
	t.Helper()
	for _, key := range []string{
		"HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY",
		"http_proxy", "https_proxy", "no_proxy",
		"ALL_PROXY", "all_proxy",
	} {
		t.Setenv(key, "")
	}
}

func TestIsInternalIPCoversSpecialUseRanges(t *testing.T) {
	cases := []struct {
		ip       string
		internal bool
	}{
		{"127.0.0.1", true},
		{"10.1.2.3", true},
		{"169.254.169.254", true},
		{"100.64.1.1", true},
		{"0.0.0.1", true},
		{"192.0.0.8", true},
		{"192.88.99.1", true},
		{"198.18.0.1", true},
		{"224.0.0.1", true},
		{"240.1.2.3", true},
		{"255.255.255.255", true},
		{"8.8.8.8", false},
		{"1.1.1.1", false},
		{"192.0.2.1", false},
		{"198.51.100.1", false},
		{"203.0.113.7", false},
		{"::1", true},
		{"100::1", true},
		{"2001:10::1", true},
		{"2001:20::1", true},
		{"2001:db8::1", false},
		{"2001:4860:4860::8888", false},
	}
	for _, tc := range cases {
		ip := net.ParseIP(tc.ip)
		if ip == nil {
			t.Fatalf("parse %s", tc.ip)
		}
		if got := IsInternalIP(ip); got != tc.internal {
			t.Errorf("%s internal=%v want %v", tc.ip, got, tc.internal)
		}
	}
}

func TestDirectPrivateDialIsBlocked(t *testing.T) {
	clearProxyEnv(t)
	client := NewClient(2 * time.Second)
	tr := client.Transport.(*http.Transport)

	_, err := tr.DialContext(context.Background(), "tcp", "169.254.169.254:80")
	if err == nil || !strings.Contains(err.Error(), "拒绝连接到内网地址") {
		t.Fatalf("direct metadata dial should be refused, got %v", err)
	}

	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("direct fetch reached %s", r.Host)
	}))
	defer srv.Close()
	if _, err := client.Get(srv.URL); err == nil || !strings.Contains(err.Error(), "拒绝连接到内网地址") {
		t.Fatalf("direct loopback fetch should be refused, got %v", err)
	}
}

func TestConfiguredProxyDialIsAllowed(t *testing.T) {
	clearProxyEnv(t)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	accepted := make(chan struct{}, 1)
	go func() {
		conn, err := ln.Accept()
		if err != nil {
			return
		}
		accepted <- struct{}{}
		conn.Close()
	}()

	proxyAddr := ln.Addr().String()
	t.Setenv("HTTPS_PROXY", "http://"+proxyAddr)
	client := NewClient(2 * time.Second)
	tr := client.Transport.(*http.Transport)

	conn, err := tr.DialContext(context.Background(), "tcp", proxyAddr)
	if err != nil {
		t.Fatalf("operator proxy on a loopback address must be dialable: %v", err)
	}
	conn.Close()
	select {
	case <-accepted:
	case <-time.After(2 * time.Second):
		t.Fatal("proxy listener did not accept the dial")
	}

	_, err = tr.DialContext(context.Background(), "tcp", "10.1.2.3:443")
	if err == nil || !strings.Contains(err.Error(), "拒绝连接到内网地址") {
		t.Fatalf("direct private dial must stay blocked while a proxy is configured, got %v", err)
	}
}

func TestNewClientFetchesThroughHTTPSProxy(t *testing.T) {
	clearProxyEnv(t)
	const marker = "catalog-via-proxy"
	target := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/themes/catalog.json" {
			http.NotFound(w, r)
			return
		}
		_, _ = io.WriteString(w, marker)
	}))
	defer target.Close()

	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodConnect {
			http.Error(w, "expected CONNECT", http.StatusMethodNotAllowed)
			return
		}
		hj, ok := w.(http.Hijacker)
		if !ok {
			http.Error(w, "no hijack", http.StatusInternalServerError)
			return
		}
		clientConn, bufrw, err := hj.Hijack()
		if err != nil {
			return
		}
		defer clientConn.Close()
		upstream, err := net.Dial("tcp", target.Listener.Addr().String())
		if err != nil {
			return
		}
		defer upstream.Close()
		if _, err := bufrw.WriteString("HTTP/1.1 200 Connection Established\r\n\r\n"); err != nil {
			return
		}
		if err := bufrw.Flush(); err != nil {
			return
		}
		go func() { _, _ = io.Copy(upstream, clientConn) }()
		_, _ = io.Copy(clientConn, upstream)
	}))
	defer proxy.Close()

	t.Setenv("HTTPS_PROXY", proxy.URL)
	client := NewClient(5 * time.Second)
	base := client.Transport.(*http.Transport).Clone()
	base.TLSClientConfig = &tls.Config{InsecureSkipVerify: true} // test server cert is not example.com
	client.Transport = base

	resp, err := client.Get("https://example.com/themes/catalog.json")
	if err != nil {
		t.Fatalf("fetch through proxy: %v", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK || string(body) != marker {
		t.Fatalf("proxy response: %d %q", resp.StatusCode, body)
	}
}
