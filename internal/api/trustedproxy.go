package api

import (
	"fmt"
	"net"
	"net/http"
	"os"
	"strings"
)

// SettingTrustedProxies stores admin-configured trusted reverse-proxy IPs/CIDRs
// (comma or newline separated). Loopback is always trusted implicitly.
const SettingTrustedProxies = "trusted_proxies"

// trustedProxyNets are the startup peer addresses whose forwarded headers
// (X-Forwarded-For / X-Real-IP / X-Forwarded-Host / X-Forwarded-Proto) we are
// willing to trust. Loopback is always trusted because the documented
// deployment runs nginx/Caddy on the same host; add more via
// QZ_TRUSTED_PROXIES (comma-separated IPs or CIDRs) or the trusted_proxies
// panel setting when the reverse proxy is on another host.
//
// When the direct TCP peer is NOT trusted, forwarded headers are ignored — so a
// client cannot spoof its source IP to bypass the per-IP rate limiters, nor
// poison the Host used to build password-reset / verify / subscription links.
var trustedProxyNets = loadTrustedProxies()

func loopbackProxyNets() []*net.IPNet {
	return []*net.IPNet{mustCIDR("127.0.0.0/8"), mustCIDR("::1/128")}
}

func loadTrustedProxies() []*net.IPNet {
	nets := loopbackProxyNets()
	extra, _ := parseTrustedProxyList(os.Getenv("QZ_TRUSTED_PROXIES"), false)
	return append(nets, extra...)
}

// ParseTrustedProxies validates and canonicalizes a comma/newline-separated
// list of IPv4/IPv6 addresses or CIDRs. Empty input is valid (loopback only).
func ParseTrustedProxies(raw string) ([]*net.IPNet, string, error) {
	nets, canonical, err := parseTrustedProxyTokens(raw, true)
	if err != nil {
		return nil, "", err
	}
	return nets, strings.Join(canonical, ","), nil
}

func parseTrustedProxyList(raw string, strict bool) ([]*net.IPNet, error) {
	nets, _, err := parseTrustedProxyTokens(raw, strict)
	return nets, err
}

func parseTrustedProxyTokens(raw string, strict bool) ([]*net.IPNet, []string, error) {
	var nets []*net.IPNet
	var canonical []string
	seen := map[string]bool{}
	fields := strings.FieldsFunc(raw, func(r rune) bool {
		return r == ',' || r == ';' || r == '\n' || r == '\r' || r == ' ' || r == '\t'
	})
	for _, tok := range fields {
		tok = strings.TrimSpace(tok)
		if tok == "" {
			continue
		}
		orig := tok
		var n *net.IPNet
		if strings.Contains(tok, "/") {
			_, parsed, err := net.ParseCIDR(tok)
			if err != nil {
				if strict {
					return nil, nil, fmt.Errorf("可信代理包含无效的 IP 或 CIDR：%q", orig)
				}
				continue
			}
			n = parsed
			tok = parsed.String()
		} else {
			ip := net.ParseIP(tok)
			if ip == nil {
				if strict {
					return nil, nil, fmt.Errorf("可信代理包含无效的 IP 或 CIDR：%q", orig)
				}
				continue
			}
			if ip4 := ip.To4(); ip4 != nil {
				_, n, _ = net.ParseCIDR(ip4.String() + "/32")
				tok = ip4.String()
			} else {
				_, n, _ = net.ParseCIDR(ip.String() + "/128")
				tok = ip.String()
			}
		}
		if n == nil || seen[tok] {
			continue
		}
		seen[tok] = true
		nets = append(nets, n)
		canonical = append(canonical, tok)
	}
	return nets, canonical, nil
}

func mustCIDR(s string) *net.IPNet {
	_, n, _ := net.ParseCIDR(s)
	return n
}

func peerIPFromRequest(r *http.Request) net.IP {
	if r == nil {
		return nil
	}
	host := r.RemoteAddr
	if h, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		host = h
	}
	return net.ParseIP(host)
}

func ipInNets(ip net.IP, nets []*net.IPNet) bool {
	if ip == nil {
		return false
	}
	for _, n := range nets {
		if n.Contains(ip) {
			return true
		}
	}
	return false
}

// peerTrusted reports whether the request's direct TCP peer is a startup trusted proxy.
func peerTrusted(r *http.Request) bool {
	return ipInNets(peerIPFromRequest(r), trustedProxyNets)
}

// refreshTrustedProxies merges loopback + QZ_TRUSTED_PROXIES + DB trusted_proxies.
func (a *API) refreshTrustedProxies() {
	nets := loopbackProxyNets()
	if env := os.Getenv("QZ_TRUSTED_PROXIES"); strings.TrimSpace(env) != "" {
		if extra, err := parseTrustedProxyList(env, false); err == nil {
			nets = append(nets, extra...)
		}
	}
	if a.st != nil {
		if dbVal, err := a.st.GetSetting(SettingTrustedProxies); err == nil && strings.TrimSpace(dbVal) != "" {
			if extra, err := parseTrustedProxyList(dbVal, false); err == nil {
				nets = append(nets, extra...)
			}
		}
	}
	a.trustedProxyMu.Lock()
	a.trustedProxyNets = nets
	a.trustedProxyMu.Unlock()
}

// peerTrusted reports whether the request's direct TCP peer is trusted by this API
// instance (loopback, QZ_TRUSTED_PROXIES, or the trusted_proxies DB setting).
func (a *API) peerTrusted(r *http.Request) bool {
	ip := peerIPFromRequest(r)
	if ip == nil {
		return false
	}
	a.trustedProxyMu.RLock()
	nets := a.trustedProxyNets
	a.trustedProxyMu.RUnlock()
	if len(nets) == 0 {
		return ipInNets(ip, trustedProxyNets)
	}
	return ipInNets(ip, nets)
}
