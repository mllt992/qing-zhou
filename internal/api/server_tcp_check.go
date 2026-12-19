package api

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"qingzhou/internal/store"
)

type serverTCPCheckResult struct {
	State     string `json:"state"`
	MS        *int64 `json:"ms,omitempty"`
	Port      int    `json:"port,omitempty"`
	CheckedAt int64  `json:"checked_at"`
	Reason    string `json:"reason,omitempty"`
}

// serverTCPInbound intentionally permits only known TCP listeners. The
// ordered store query makes the choice stable (sort order, then ID); this
// check never probes other listeners after selecting one.
func serverTCPInbound(ib *store.SbInbound) bool {
	if !ib.Enabled || ib.ListenPort < 1 || ib.ListenPort > 65535 {
		return false
	}
	if ip := net.ParseIP(strings.Trim(ib.Listen, "[]")); ip != nil && (ip.IsLoopback() || ip.IsLinkLocalUnicast()) {
		return false
	}
	var opts struct {
		Transport *struct{ Type string } `json:"transport"`
		Network   json.RawMessage        `json:"network"`
	}
	if ib.Options != "" && json.Unmarshal([]byte(ib.Options), &opts) != nil {
		return false
	}
	switch ib.Type {
	case "vless", "vmess", "trojan":
		if opts.Transport == nil {
			return true
		}
		switch opts.Transport.Type {
		case "", "grpc", "http", "httpupgrade", "ws":
			return true
		default:
			return false // QUIC and unknown transports
		}
	case "anytls", "mixed":
		return true
	case "shadowsocks":
		if len(opts.Network) == 0 || string(opts.Network) == "null" {
			return true // TCP+UDP by default
		}
		var text string
		if json.Unmarshal(opts.Network, &text) == nil {
			return tcpOptionPresent(strings.Split(text, ","))
		}
		var list []string
		return json.Unmarshal(opts.Network, &list) == nil && tcpOptionPresent(list)
	default:
		return false // QUIC/UDP, local adapters, and unknown types
	}
}

func tcpOptionPresent(networks []string) bool {
	for _, value := range networks {
		if strings.TrimSpace(value) == "tcp" {
			return true
		}
	}
	return false
}

// Admin-owned stored origin host, resolved once; validate every answer
// before selecting one and dial the IP literal without a second DNS query.
func serverTCPAddress(ctx context.Context, host string, lookup func(context.Context, string) ([]net.IPAddr, error)) (net.IP, bool) {
	host = strings.TrimSpace(host)
	if strings.HasPrefix(host, "[") && strings.HasSuffix(host, "]") {
		host = host[1 : len(host)-1]
	}
	if ip := net.ParseIP(host); ip != nil {
		return ip, ip.IsGlobalUnicast() && !isInternalIP(ip)
	}
	if host == "" || strings.ContainsAny(host, ":/\\%[]@") {
		return nil, false
	}
	ips, err := lookup(ctx, host)
	if err != nil || len(ips) == 0 {
		return nil, false
	}
	for _, addr := range ips {
		if addr.Zone != "" || !addr.IP.IsGlobalUnicast() || isInternalIP(addr.IP) {
			return nil, false
		}
	}
	return ips[0].IP, true
}

func (a *API) handleAdminServerTCPCheck(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	id, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	if err != nil || id <= 0 || r.ContentLength != 0 || r.URL.RawQuery != "" {
		fail(w, http.StatusBadRequest, "仅接受已配置的远程服务器编号")
		return
	}
	result := serverTCPCheckResult{State: "unavailable"}
	reply := func(reason string) {
		result.Reason = reason
		result.CheckedAt = time.Now().Unix()
		ok(w, result)
	}
	// Rate limit attempts before DB reads. No queue and no background work.
	if !a.serverTCPRate.allow("admin-tcp-check") {
		reply("busy")
		return
	}
	select {
	case a.serverTCPSlots <- struct{}{}:
		defer func() { <-a.serverTCPSlots }()
	default:
		reply("busy")
		return
	}
	sv, err := a.st.GetServer(id)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取服务器失败")
		return
	}
	if sv == nil {
		fail(w, http.StatusNotFound, "服务器不存在")
		return
	}
	if !sv.Enabled {
		reply("server_disabled")
		return
	}
	inbounds, err := a.st.ListSbInboundsByServer(sv.ID)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取服务器入站失败")
		return
	}
	for _, inbound := range inbounds {
		if inbound.ServerID == sv.ID && serverTCPInbound(inbound) {
			result.Port = inbound.ListenPort
			break
		}
	}
	if result.Port == 0 {
		reply("no_tcp_inbound")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2500*time.Millisecond)
	defer cancel()
	ip, allowed := serverTCPAddress(ctx, sv.Host, a.serverTCPLookup)
	if !allowed || ctx.Err() != nil {
		reply("target_unavailable")
		return
	}
	// Key the five-second throttle on the validated origin, not caller
	// identity or admin-supplied aliases. Overall and in-flight limits remain
	// shared across all authorized admin sessions.
	a.serverTCPPerOrigin.sweep()
	if !a.serverTCPPerOrigin.allow(ip.String()) {
		reply("busy")
		return
	}
	started := time.Now()
	conn, err := a.serverTCPDial(ctx, "tcp", net.JoinHostPort(ip.String(), strconv.Itoa(result.Port)))
	if err != nil {
		if errors.Is(err, context.Canceled) {
			reply("target_unavailable")
			return
		}
		result.State = "unreachable"
		var netErr net.Error
		if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
			reply("timeout")
		} else {
			reply("connection_failed")
		}
		return
	}
	elapsed := time.Since(started).Milliseconds()
	_ = conn.Close()
	result.State, result.MS = "reachable", &elapsed
	reply("")
}
