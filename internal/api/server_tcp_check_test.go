package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"strconv"
	"syscall"
	"testing"
	"time"

	"qingzhou/internal/store"
)

func TestAdminServerTCPCheckRouterLimitsAndOwnership(t *testing.T) {
	a, st := newUserEditAPI(t)
	admin, err := st.CreateUser(store.NewUser{Username: "tcp-admin", PasswordHash: "h", Role: "admin"})
	if err != nil {
		t.Fatal(err)
	}
	user, err := st.CreateUser(store.NewUser{Username: "tcp-user", PasswordHash: "h"})
	if err != nil {
		t.Fatal(err)
	}
	create := func(name, host string, enabled bool) int64 {
		t.Helper()
		id, err := st.CreateServer(store.Server{Name: name, Host: host, Enabled: enabled})
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	id := create("configured", "origin.example", true)
	disabled := create("disabled", "origin.example", false)
	private := create("private", "127.0.0.1", true)
	empty := create("empty", "origin.example", true)
	route := func(id int64) string { return fmt.Sprintf("/api/admin/servers/%d/tcp-check", id) }
	const wantedPort = 1443
	add := func(owner int64, typ, options string, port, sort int, enabled bool) {
		t.Helper()
		_, err := st.SaveSbInbound(&store.SbInbound{
			ServerID: owner, Type: typ, Options: options, ListenPort: port, SortOrder: sort,
			Enabled: enabled, Tag: fmt.Sprintf("tcp-check-%d-%d", owner, sort),
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	add(id, "hysteria2", "", 443, 1, true)
	add(id, "trojan", `{"transport":{"type":"quic"}}`, 443, 2, true)
	add(id, "shadowsocks", `{"network":"udp"}`, 8443, 3, true)
	add(id, "vless", "", 9443, 4, false)
	add(id, "trojan", "", wantedPort, 5, true)
	add(id, "vless", "", 2443, 6, true)
	add(private, "trojan", "", wantedPort, 1, true)
	add(disabled, "trojan", "", wantedPort, 1, true)

	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	dials, lookups := 0, 0
	mixedAnswers := false
	a.serverTCPLookup = func(_ context.Context, host string) ([]net.IPAddr, error) {
		t.Helper()
		lookups++
		if host != "origin.example" {
			t.Fatalf("unexpected host %q", host)
		}
		ips := []net.IPAddr{{IP: net.ParseIP("192.0.2.7")}, {IP: net.ParseIP("198.51.100.8")}}
		if mixedAnswers {
			ips = append(ips, net.IPAddr{IP: net.ParseIP("127.0.0.1")})
		}
		return ips, nil
	}
	failDial := false
	a.serverTCPDial = func(ctx context.Context, network, addr string) (net.Conn, error) {
		t.Helper()
		dials++
		if network != "tcp" || addr != net.JoinHostPort("192.0.2.7", strconv.Itoa(wantedPort)) {
			t.Fatalf("unexpected destination %s %s", network, addr)
		}
		deadline, ok := ctx.Deadline()
		if !ok || time.Until(deadline) > 2500*time.Millisecond {
			t.Fatal("missing or excessive deadline")
		}
		if failDial {
			return nil, syscall.ECONNREFUSED
		}
		// The only real network operation in this test is an isolated loopback
		// connection; the production-selected origin/IP deduced above is not dialed.
		return (&net.Dialer{}).DialContext(ctx, "tcp4", listener.Addr().String())
	}
	request := func(path, body string, wantCode int) serverTCPCheckResult {
		t.Helper()
		w := pointCodeRequest(t, a, st, admin, "admin", http.MethodPost, path, body)
		if w.Code != wantCode {
			t.Fatalf("got %d want %d: %s", w.Code, wantCode, w.Body.String())
		}
		var out struct{ Data serverTCPCheckResult }
		if wantCode == 200 {
			if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
				t.Fatal(err)
			}
			if out.Data.CheckedAt == 0 {
				t.Fatal("missing check time")
			}
		}
		return out.Data
	}
	for _, tc := range []struct {
		uid    int64
		role   string
		status int
	}{{0, "", 401}, {user, "user", 403}} {
		if w := pointCodeRequest(t, a, st, tc.uid, tc.role, http.MethodPost, route(id), ""); w.Code != tc.status {
			t.Fatalf("authorization status %d: %s", w.Code, w.Body.String())
		}
	}
	request(route(id)+"?port=22", "", 400)
	request(route(id), "{}", 400)
	request(route(0), "", 400)
	request(route(99999), "", 404)
	if r := request(route(disabled), "", 200); r.State != "unavailable" || r.Reason != "server_disabled" {
		t.Fatalf("disabled: %+v", r)
	}
	if r := request(route(empty), "", 200); r.State != "unavailable" || r.Reason != "no_tcp_inbound" {
		t.Fatalf("empty: %+v", r)
	}
	if r := request(route(private), "", 200); r.State != "unavailable" || r.Reason != "target_unavailable" {
		t.Fatalf("private: %+v", r)
	}
	mixedAnswers = true
	if r := request(route(id), "", 200); r.State != "unavailable" || r.Reason != "target_unavailable" {
		t.Fatalf("mixed DNS: %+v", r)
	}
	if dials != 0 || lookups != 1 {
		t.Fatalf("unexpected DNS/connect counts: %d/%d", lookups, dials)
	}
	mixedAnswers = false
	if r := request(route(id), "", 200); r.State != "reachable" || r.Port != wantedPort || r.MS == nil {
		t.Fatalf("success: %+v", r)
	}
	if r := request(route(id), "", 200); r.State != "unavailable" || r.Reason != "busy" {
		t.Fatalf("origin cooldown: %+v", r)
	}
	a.serverTCPPerOrigin = newRateLimiter(10, time.Minute)
	failDial = true
	if r := request(route(id), "", 200); r.State != "unreachable" || r.Reason != "connection_failed" || r.MS != nil {
		t.Fatalf("failure: %+v", r)
	}
	a.serverTCPSlots <- struct{}{}
	a.serverTCPSlots <- struct{}{}
	if r := request(route(id), "", 200); r.State != "unavailable" || r.Reason != "busy" {
		t.Fatalf("concurrency guard: %+v", r)
	}
	<-a.serverTCPSlots
	<-a.serverTCPSlots
	a.serverTCPRate = newRateLimiter(1, time.Minute)
	if r := request(route(id), "", 200); r.State != "unreachable" {
		t.Fatalf("first limited attempt: %+v", r)
	}
	if r := request(route(id), "", 200); r.State != "unavailable" || r.Reason != "busy" {
		t.Fatalf("rate guard: %+v", r)
	}
	sv, err := st.GetServer(id)
	if err != nil || sv.Status == "online" || sv.Status == "error" {
		t.Fatalf("probe changed health: %+v, %v", sv, err)
	}
	if dials != 3 {
		t.Fatalf("expected exactly one dial per eligible attempt, got %d", dials)
	}
}
