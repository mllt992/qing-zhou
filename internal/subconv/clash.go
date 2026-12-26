package subconv

import (
	"fmt"
	"net"
	"sort"
	"strings"

	"gopkg.in/yaml.v3"

	"qingzhou/internal/routing"
	"qingzhou/internal/singbox"
)

// Clash renders a mihomo/Clash YAML config, merging the anti-leak template
// (dns/tun/sniffer/rules) with the generated proxies and a "Proxy" selector.
func Clash(proxies []*Proxy, template string) (string, error) {
	return ClashWithOptions(proxies, template, ProfileLegacy, ClashOptions{})
}

// ClashWithProfile renders an explicitly selected routing profile. Clash keeps
// the old entry point separate so no-profile subscriptions remain byte-for-byte
// on the legacy path.
func ClashWithProfile(proxies []*Proxy, template string, profile RoutingProfile) (string, error) {
	return ClashWithOptions(proxies, template, profile, ClashOptions{})
}

// ClashOptions tunes Clash subscription rendering.
type ClashOptions struct {
	// DisableUDP omits udp:true (and related packet-encoding keys) on proxies
	// that would otherwise advertise UDP. Egress-blocked nodes still force
	// udp:false when the key is already present. Default false = historical.
	DisableUDP bool
	// Overlay is nil unless a cn-direct or legacy subscription has rules.
	// proxy-all must pass nil; applyClashOverlay also refuses that profile.
	Overlay *routing.Bundle
}

// ClashWithOptions is ClashWithProfile plus render toggles.
func ClashWithOptions(proxies []*Proxy, template string, profile RoutingProfile, opt ClashOptions) (string, error) {
	return clashWithProfile(proxies, template, profile, opt)
}

func clashWithProfile(proxies []*Proxy, template string, profile RoutingProfile, opt ClashOptions) (string, error) {
	if strings.TrimSpace(template) == "" {
		template = DefaultClashTemplate
	}
	doc := map[string]any{}
	if err := yaml.Unmarshal([]byte(template), &doc); err != nil {
		doc = map[string]any{}
	}
	templateGroupsOnly, _ := doc["x-qingzhou-template-groups"].(bool)
	delete(doc, "x-qingzhou-template-groups")
	customNames := map[string]bool{}
	if templateGroupsOnly {
		for _, group := range mapSlice(doc["proxy-groups"]) {
			name, _ := group["name"].(string)
			if strings.TrimSpace(name) == "" || customNames[name] {
				return "", fmt.Errorf("template proxy groups require unique nonempty names")
			}
			customNames[name] = true
		}
		if len(customNames) == 0 {
			return "", fmt.Errorf("template-only groups require proxy-groups")
		}
	}

	// Convert first, then dedupe the kept set so policy groups reference
	// unique, real node names (clashProxy drops unsupported protocols).
	type conv struct {
		m map[string]any
		p *Proxy
	}
	var cs []conv
	unsupportedWS, normalizedWS := 0, 0
	for _, p := range proxies {
		if p.Protocol == "trojan" && p.param("security") == "none" {
			unsupportedWS++
			continue
		}
		if p.transportNetwork() == "ws" {
			if w, err := p.websocket(); err != nil {
				unsupportedWS++
				continue
			} else if _, ok := w.singleHeaders(); !ok {
				unsupportedWS++
				continue
			} else if w.mihomoNormalizesPath() {
				normalizedWS++
			}
		}
		if m := clashProxy(p, opt); m != nil {
			cs = append(cs, conv{m: m, p: p})
		}
	}
	kept := make([]*Proxy, len(cs))
	for i, c := range cs {
		kept[i] = c.p
	}
	dedupeNamesWithReserved(kept, customNames)
	list := make([]map[string]any, len(cs))
	for i, c := range cs {
		c.m["name"] = c.p.Name // sync after dedupe
		list[i] = c.m
	}
	doc["proxies"] = list
	sg := buildStrategyGroups(kept)
	primary := grpSelectClash
	if templateGroupsOnly {
		groups := mapSlice(doc["proxy-groups"])
		primary = groups[0]["name"].(string)
		for _, group := range groups {
			expandAllPlaceholder(group, sg.all, "")
			if proxies, ok := group["proxies"].([]any); ok && len(proxies) == 0 {
				group["proxies"] = []any{"DIRECT"}
			}
		}
		doc["proxy-groups"] = groups
	} else {
		doc["proxy-groups"] = mergeClashGroups(doc["proxy-groups"], clashGroups(sg), kept)
	}
	// Mihomo trims each rule and compares the type case-insensitively, so
	// "match,Group" and " MATCH,Group" are both final rules. A MATCH left in
	// the middle makes every later rule unreachable, including the CN profile
	// rules and the overlay. Pull every template MATCH out and put those exact
	// strings back at the end. When the template has none, the slice is left
	// untouched and the renderer still appends MATCH,<primary> as before.
	// templateGroupsOnly keeps that same target string; it is not rewritten.
	var catchAll []any
	if rules, ok := doc["rules"].([]any); ok {
		keptRules := make([]any, 0, len(rules))
		for _, raw := range rules {
			rule, isString := raw.(string)
			if isString && isClashTemplateMatch(rule) {
				catchAll = append(catchAll, raw)
				continue
			}
			keptRules = append(keptRules, raw)
		}
		if len(catchAll) > 0 {
			doc["rules"] = keptRules
		}
	}
	if opt.Overlay != nil && profile != ProfileProxyAll {
		applyClashOverlay(doc, opt.Overlay, primary, len(sg.ai) > 0)
	}
	if profile != ProfileLegacy {
		applyClashRoutingProfile(doc, profile, primary)
	} else if opt.Overlay != nil && opt.Overlay.NeedsMainlandDNS() {
		applyClashMainlandDNS(doc)
	}
	if profile != ProfileProxyAll {
		applyClashDomainDNS(doc, domainPolicies(opt.Overlay, len(sg.ai) > 0))
	}
	if len(sg.ai) > 0 && !templateGroupsOnly {
		injectClashAIRoute(doc)
	}
	rules, _ := doc["rules"].([]interface{})
	if len(catchAll) > 0 {
		rules = append(rules, catchAll...)
	} else {
		rules = append(rules, "MATCH,"+primary)
	}
	doc["rules"] = rules

	// Inject proxy server IPs into tun.route-exclude-address to prevent TUN
	// routing loop. These IPs are server-side data (the nodes we define), not
	// client-side config — the server knows its own node addresses.
	injectRouteExclude(doc, proxies)
	// Domain-based nodes can't be excluded by IP (route-exclude is CIDR-only, and
	// we don't know the resolved IP here). Instead pin their hostnames into
	// dns.fake-ip-filter so they always resolve to a real IP and stay outside the
	// tunnel via proxy-server-nameserver + auto-detect-interface.
	injectNodeDomains(doc, proxies)

	b, err := yaml.Marshal(doc)
	notes := ""
	if unsupportedWS > 0 {
		notes += fmt.Sprintf("# Qingzhou: omitted %d nodes with plaintext Trojan or multi-value WS headers unsupported by this mihomo exporter; use sing-box format.\n", unsupportedWS)
	}
	if normalizedWS > 0 {
		notes += fmt.Sprintf("# Qingzhou: %d WS paths are preserved in YAML, but mihomo itself interprets numeric ed query parameters and normalizes escaped path bytes; exact wire-path fidelity is not guaranteed.\n", normalizedWS)
	}
	return notes + string(b), err
}

var clashDomesticDNS = []any{
	"https://doh.pub/dns-query",
	"https://dns.alidns.com/dns-query",
}

// applyClashRoutingProfile replaces only the two managed CN rules. Admin rules
// such as ad rejection and private-network access keep their order and therefore
// still run first; the AI guard is injected afterwards and takes top priority.
//
// CN-direct also configures both query selection and direct-outbound resolution:
// nameserver-policy chooses a domestic DoH for CN queries, while
// direct-nameserver is what mihomo uses when a fake-IP domain is ultimately sent
// through DIRECT. The GEOIP rule is no-resolve so a foreign fake-IP domain is
// never resolved locally merely to test whether it is Chinese.
func applyClashRoutingProfile(doc map[string]any, profile RoutingProfile, primary string) {
	rules, _ := doc["rules"].([]any)
	kept := make([]any, 0, len(rules)+2)
	for _, raw := range rules {
		rule, ok := raw.(string)
		if ok && isManagedClashCNRule(rule) {
			continue
		}
		kept = append(kept, raw)
	}

	target := primary
	if profile == ProfileCNDirect {
		target = "DIRECT"
	}
	kept = append(kept,
		"GEOSITE,CN,"+target,
		"GEOIP,CN,"+target+",no-resolve",
	)
	doc["rules"] = kept

	dns, _ := doc["dns"].(map[string]any)
	if dns == nil {
		dns = map[string]any{}
		doc["dns"] = dns
	}
	policy, _ := dns["nameserver-policy"].(map[string]any)
	if policy == nil {
		policy = map[string]any{}
		dns["nameserver-policy"] = policy
	}
	for key := range policy {
		if strings.EqualFold(strings.TrimSpace(key), "geosite:cn") {
			delete(policy, key)
		}
	}
	if profile == ProfileCNDirect {
		applyClashMainlandDNS(doc)
		return
	}
	// proxy-all must not inherit the CN resolver policy previously generated by
	// cn-direct if an administrator copied a rendered block into their template.
}

// applyClashMainlandDNS sets the domestic resolvers used when a direct rule
// matches mainland China. It does not add GEOSITE,CN / GEOIP,CN; those belong
// to the cn-direct profile. Calling it twice replaces the same keys.
func applyClashMainlandDNS(doc map[string]any) {
	dns, _ := doc["dns"].(map[string]any)
	if dns == nil {
		dns = map[string]any{}
		doc["dns"] = dns
	}
	policy, _ := dns["nameserver-policy"].(map[string]any)
	if policy == nil {
		policy = map[string]any{}
		dns["nameserver-policy"] = policy
	}
	policy["geosite:cn"] = append([]any(nil), clashDomesticDNS...)
	dns["direct-nameserver"] = append([]any(nil), clashDomesticDNS...)
	dns["direct-nameserver-follow-policy"] = true
}

// isClashTemplateMatch reports a rule mihomo will treat as its final MATCH.
// The type token is everything before the first comma, trimmed; mihomo then
// uppercases it (config rule parsing). The original string is kept, so the
// admin's target is not rewritten.
func isClashTemplateMatch(rule string) bool {
	rule = strings.TrimSpace(rule)
	if rule == "" || strings.HasPrefix(rule, "#") {
		return false
	}
	head, _, ok := strings.Cut(rule, ",")
	if !ok {
		return false
	}
	return strings.EqualFold(strings.TrimSpace(head), "MATCH")
}

func isManagedClashCNRule(rule string) bool {
	parts := strings.Split(rule, ",")
	if len(parts) < 3 {
		return false
	}
	kind := strings.ToUpper(strings.TrimSpace(parts[0]))
	code := strings.ToUpper(strings.TrimSpace(parts[1]))
	return (kind == "GEOSITE" || kind == "GEOIP") && code == "CN"
}

// allPlaceholder is the token an admin writes inside a hand-written group's
// `proxies:` list to mean "every node in the subscription". A template cannot
// enumerate node names — they are generated per user, per render — so without
// it a custom group can only ever reference the built-in groups.
const allPlaceholder = "all"

// mergeClashGroups combines the admin's own proxy-groups (if the template
// declares any) with the generated ones.
//
// The generated groups used to be assigned straight over the top, so a template
// carrying `proxy-groups:` silently lost every group in it — the admin saw their
// config accepted, saved, and then simply not applied. Templates are the
// documented way to customise the output, so overwriting the one key that
// expresses that customisation is a bug rather than a policy.
//
// The built-in primary selector always comes first because it is the overall
// control point referenced by MATCH. Admin groups follow it, then the generated
// fixed/fallback/AI groups. Generated names are reserved: a colliding custom group
// is ignored rather than producing two groups with one name or replacing an
// internal group that other generated entries reference.
//
// The `all` placeholder inside an admin group's `proxies` list expands to every
// node name. It expands in place so the surrounding entries keep their order.
func mergeClashGroups(tpl any, generated []map[string]any, nodes []*Proxy) []map[string]any {
	custom := mapSlice(tpl)
	if len(custom) == 0 || len(generated) == 0 {
		return generated
	}
	names := make([]string, 0, len(nodes))
	for _, p := range nodes {
		names = append(names, p.Name)
	}
	taken := map[string]bool{}
	for _, g := range generated {
		if n, _ := g["name"].(string); n != "" {
			taken[n] = true
		}
	}
	out := make([]map[string]any, 0, len(custom)+len(generated))
	// The primary selector is the stable top-level entry, regardless of how many
	// platform selectors the template defines.
	out = append(out, generated[0])
	for _, g := range custom {
		n, _ := g["name"].(string)
		if n == "" || taken[n] {
			continue
		}
		taken[n] = true
		expandAllPlaceholder(g, names, grpFallbackClash)
		out = append(out, g)
	}
	for _, g := range generated[1:] {
		out = append(out, g)
	}
	return out
}

// expandAllPlaceholder replaces the "all" entry of a group's proxies list with
// every node name. A group left with no proxies at all is given the full set:
// mihomo rejects an empty proxy-group, which would take down the whole config.
func expandAllPlaceholder(g map[string]any, names []string, legacyFallback string) {
	raw, ok := g["proxies"].([]any)
	if !ok {
		return
	}
	out := make([]any, 0, len(raw)+len(names))
	for _, e := range raw {
		if s, ok := e.(string); ok && s == allPlaceholder {
			for _, n := range names {
				out = append(out, n)
			}
			continue
		} else if ok && s == legacyAutoClash && legacyFallback != "" {
			// Stored templates from before the strategy simplification commonly
			// referenced the generated auto group. Carry them forward without
			// leaving a dangling proxy name that makes mihomo reject the config.
			out = append(out, legacyFallback)
			continue
		}
		out = append(out, e)
	}
	if len(out) == 0 {
		for _, n := range names {
			out = append(out, n)
		}
	}
	g["proxies"] = out
}

// clashGroups deliberately exposes policies rather than panel organisation.
// The fixed selector persists an exact manual node choice. Fallback respects
// node order and moves only when the active node fails its health check.
func clashGroups(sg strategyGroups) []map[string]any {
	if len(sg.all) == 0 {
		return []map[string]any{{
			"name": grpSelectClash, "type": "select", "proxies": []string{"DIRECT"},
		}}
	}
	sel := []string{grpFixedClash}
	if len(sg.all) > 1 {
		sel = append(sel, grpFallbackClash)
	}
	sel = append(sel, "DIRECT")

	groups := []map[string]any{
		{"name": grpSelectClash, "type": "select", "proxies": sel},
		{"name": grpFixedClash, "type": "select", "proxies": sg.all},
	}
	if len(sg.all) > 1 {
		groups = append(groups, clashFallback(grpFallbackClash, sg.all))
	}
	if len(sg.ai) > 0 {
		groups = append(groups, clashFallback(grpAIClash, sg.aiFallbackOrder()))
	}
	return groups
}

func injectClashAIRoute(doc map[string]any) {
	providers, _ := doc["rule-providers"].(map[string]any)
	if providers == nil {
		providers = map[string]any{}
	}
	providers["qingzhou-ai"] = map[string]any{
		"type": "http", "behavior": "domain", "format": "mrs",
		"path": "./ruleset/qingzhou-ai.mrs", "url": clashAIRuleURL,
		"interval": 86400, "proxy": grpFixedClash,
	}
	doc["rule-providers"] = providers

	rules, _ := doc["rules"].([]any)
	doc["rules"] = append([]any{"RULE-SET,qingzhou-ai," + grpAIClash}, rules...)
}

func clashFallback(name string, proxies []string) map[string]any {
	return map[string]any{
		"name": name, "type": "fallback", "url": urltestURL,
		"interval": 300, "proxies": proxies,
	}
}

func clashProxy(p *Proxy, opt ClashOptions) map[string]any {
	if p.Protocol == "trojan" && p.param("security") == "none" {
		return nil
	}
	if p.transportNetwork() == "ws" {
		if w, err := p.websocket(); err != nil {
			return nil
		} else if _, ok := w.singleHeaders(); !ok {
			return nil
		}
	}
	m := map[string]any{"name": p.Name, "server": p.Server, "port": p.Port}
	switch p.Protocol {
	case "vless":
		m["type"] = "vless"
		m["uuid"] = p.UUID
		m["udp"] = true
		// udp: true alone only opts into UDP relay; VLESS still needs the packet
		// encoding pinned or UDP silently fails while TCP works. xudp mirrors
		// packet_encoding on the sing-box side.
		// Whitelisted the same way as the sing-box side, so an unrecognised value
		// lands on the same encoding in both outputs instead of one client
		// getting xudp and the other nothing.
		switch p.param("packetEncoding", "packet_encoding") {
		case "packetaddr":
			m["packet-addr"] = true
		default:
			m["xudp"] = true
		}
		network := p.param("type")
		if network == "" {
			network = "tcp"
		}
		m["network"] = network
		sec := p.param("security")
		if sec == "tls" || sec == "reality" {
			m["tls"] = true
		}
		if v := p.param("sni"); v != "" {
			m["servername"] = v
		}
		if v := p.tlsParam("alpn"); v != "" {
			m["alpn"] = strings.Split(v, ",")
		}
		if v := p.param("flow"); v != "" {
			m["flow"] = v
		}
		if v := p.param("fp"); v != "" {
			m["client-fingerprint"] = v
		}
		if sec == "reality" {
			ro := map[string]any{}
			if v := p.param("pbk"); v != "" {
				ro["public-key"] = v
			}
			if v := p.param("sid"); v != "" {
				ro["short-id"] = v
			}
			m["reality-opts"] = ro
		}
		clashWS(m, p, network)
		if p.tlsInsecure() {
			m["skip-cert-verify"] = true
		}
	case "vmess":
		m["type"] = "vmess"
		m["uuid"] = p.UUID
		m["alterId"] = p.AlterID
		m["cipher"] = "auto"
		m["udp"] = true
		network := str(p.VMess["net"])
		if network == "" {
			network = "tcp"
		}
		m["network"] = network
		if str(p.VMess["tls"]) == "tls" {
			m["tls"] = true
			if sni := singbox.SNILiteral(str(p.VMess["sni"])); sni != "" {
				m["servername"] = sni
			}
			// vmess used to stop at servername, so a self-signed inbound failed
			// certificate verification here with no way to express the exemption
			// the other protocols already had. tlsParam reaches into the vmess
			// JSON map, where a vmess:// link keeps these instead of a query.
			if v := p.tlsParam("fp"); v != "" {
				m["client-fingerprint"] = v
			}
			if v := p.tlsParam("alpn"); v != "" {
				m["alpn"] = strings.Split(v, ",")
			}
			if p.tlsInsecure() {
				m["skip-cert-verify"] = true
			}
		}
		clashWS(m, p, network)
	case "ss":
		m["type"] = "ss"
		m["cipher"] = p.Method
		m["password"] = p.Password
		m["udp"] = true
	case "trojan":
		m["type"] = "trojan"
		m["password"] = p.Password
		m["udp"] = true
		if v := p.tlsParam("alpn"); v != "" {
			m["alpn"] = strings.Split(v, ",")
		}
		if v := p.tlsParam("fp"); v != "" {
			m["client-fingerprint"] = v
		}
		if network := p.transportNetwork(); network == "ws" {
			m["network"] = network
			clashWS(m, p, network)
		}
		if v := p.param("sni", "peer"); v != "" {
			m["sni"] = v
		}
		if p.tlsInsecure() {
			m["skip-cert-verify"] = true
		}
	case "hysteria2":
		// Clash has no hysteria realm, and without a direct address there is
		// nothing for a Clash client to dial. Drop the node.
		if p.viaRealm() {
			return nil
		}
		m["type"] = "hysteria2"
		m["password"] = p.Password
		if v := p.param("sni"); v != "" {
			m["sni"] = v
		}
		if p.tlsInsecure() {
			m["skip-cert-verify"] = true
		}
		// Share-link carries obfs (+ password). mihomo uses obfs / obfs-password.
		if v := p.param("obfs"); v != "" {
			m["obfs"] = v
		}
		if v := p.param("obfs-password"); v != "" {
			m["obfs-password"] = v
		}
	case "anytls":
		// Requires mihomo >= v1.19.3. An older core does not skip an unknown
		// proxy type — ParseProxy returns "unsupport proxy type" and parseProxies
		// fails the whole config — so this node's presence is all-or-nothing for
		// the subscriber. Same story for sing-box < 1.12.0.
		m["type"] = "anytls"
		m["password"] = p.Password
		m["udp"] = true
		if v := p.param("sni"); v != "" {
			m["sni"] = v
		}
		if v := p.tlsParam("fp"); v != "" {
			m["client-fingerprint"] = v
		}
		if v := p.tlsParam("alpn"); v != "" {
			m["alpn"] = strings.Split(v, ",")
		}
		if p.tlsInsecure() {
			m["skip-cert-verify"] = true
		}
	case "hysteria":
		m["type"] = "hysteria"
		if v := p.param("auth"); v != "" {
			m["auth-str"] = v // v1 credential; hysteria2's `password` does not apply
		}
		// Always emitted — see hysteriaBandwidth for why omitting is fatal.
		m["up"] = hysteriaBandwidth(p.param("upmbps"))
		m["down"] = hysteriaBandwidth(p.param("downmbps"))
		if v := p.param("sni"); v != "" { // normalised from `peer` at parse time
			m["sni"] = v
		}
		if v := p.param("protocol"); v != "" {
			m["protocol"] = v // udp | wechat-video | faketcp
		}
		// The obfs naming is inverted between the two schemas, and swapping them
		// yields a node that handshakes and then silently fails: in the URI
		// `obfs` is the MODE (empty or "xplus") and `obfsParam` is the password,
		// while mihomo's `obfs` is the PASSWORD and `obfs-protocol` is the mode.
		if v := p.param("obfsParam"); v != "" {
			m["obfs"] = v
		}
		if v := p.param("obfs"); v != "" {
			m["obfs-protocol"] = v
		}
		if v := p.tlsParam("alpn"); v != "" {
			m["alpn"] = strings.Split(v, ",")
		}
		if p.tlsInsecure() {
			m["skip-cert-verify"] = true
		}
	case "tuic":
		m["type"] = "tuic"
		m["uuid"] = p.UUID
		m["password"] = p.Password
		if v := p.param("sni"); v != "" {
			m["sni"] = v
		}
		if v := p.param("alpn"); v != "" {
			m["alpn"] = strings.Split(v, ",")
		}
		if v := p.param("congestion_control", "congestion-controller"); v != "" {
			m["congestion-controller"] = v
		}
		if p.param("zero_rtt", "reduce_rtt") == "1" {
			m["reduce-rtt"] = true
		}
		// See the sing-box renderer: a UDP-relay-mode mismatch breaks UDP while
		// TCP keeps working, so the value travels with the node rather than being
		// left to each end's default.
		if v := p.param("udp_relay_mode", "udp-relay-mode"); v != "" {
			m["udp-relay-mode"] = v
		}
		if p.tlsInsecure() {
			m["skip-cert-verify"] = true
		}
	default:
		return nil
	}
	applyClashCertPin(p, m)
	applyClashECH(p, m)
	// TCP/multiplex dial tuning (vless/vmess/trojan). smux is incompatible with
	// vless xtls-rprx-vision, so drop it when a flow is set.
	switch p.Protocol {
	case "vless", "vmess", "trojan":
		t := p.tuning()
		_, hasFlow := m["flow"]
		clashApplyTuning(m, t, hasFlow)
	}
	// A node that drops UDP at the server (egress udp_mode=block) must not
	// advertise `udp: true`: mihomo would relay UDP into a black hole and every
	// QUIC/STUN attempt would wait out its own timeout. Setting it false makes
	// mihomo refuse the UDP session locally, so applications fall back to TCP
	// at once. The packet-encoding keys go with it — they only describe how UDP
	// would be encoded, and a node claiming "no UDP, xudp" invites the reader to
	// trust the wrong half.
	//
	// Flipped only where the renderer already emitted `udp`, never introduced:
	// mihomo's hysteria/hysteria2/tuic options have no such field (their
	// transport is UDP by construction), and this file's discipline for a key a
	// core might not know is to keep it out — one unparseable proxy fails the
	// whole config for every subscriber holding that node, which is a far worse
	// outcome than the black hole this avoids. Those three keep the node-side
	// reject alone in Clash; the sing-box output covers them via `network`.
	if p.udpBlocked() {
		if _, emitted := m["udp"]; emitted {
			m["udp"] = false
		}
		delete(m, "xudp")
		delete(m, "packet-addr")
	} else if opt.DisableUDP {
		// Global admin switch: do not advertise UDP. Omit the key rather than
		// writing false, matching protocols that never had udp (hy2/tuic).
		delete(m, "udp")
		delete(m, "xudp")
		delete(m, "packet-addr")
	}
	return m
}

// clashApplyTuning sets mihomo's tfo/mptcp/smux proxy options from t. mux is
// suppressed when suppressMux (a vless vision flow is present).
func clashApplyTuning(m map[string]any, t tuning, suppressMux bool) {
	if t.tfo {
		m["tfo"] = true
	}
	if t.mptcp {
		m["mptcp"] = true
	}
	if t.mux && !suppressMux {
		smux := map[string]any{"enabled": true}
		if t.brutalUp > 0 && t.brutalDown > 0 {
			smux["brutal-opts"] = map[string]any{"enabled": true, "up": t.brutalUp, "down": t.brutalDown}
		}
		m["smux"] = smux
	}
}

func clashWS(m map[string]any, p *Proxy, network string) {
	if network != "ws" {
		return
	}
	w, err := p.websocket()
	if err != nil {
		return
	}
	headers, ok := w.singleHeaders()
	if !ok {
		return
	}
	wo := map[string]any{}
	if w.path != "" {
		wo["path"] = w.path
	}
	if len(headers) > 0 {
		wo["headers"] = headers
	}
	if w.maxEarlyData > 0 {
		wo["max-early-data"] = w.maxEarlyData
		if w.earlyDataHeader != "" {
			wo["early-data-header-name"] = w.earlyDataHeader
		}
	}
	m["ws-opts"] = wo
}

// injectRouteExclude collects unique server IPs from all proxies and merges
// them into tun.route-exclude-address with CIDR format. This prevents TUN
// routing loops where the client's connection to the proxy server gets
// captured by TUN. The IPs come from the server's own node definitions.
func injectRouteExclude(doc map[string]any, proxies []*Proxy) {
	seen := map[string]bool{}
	for _, p := range proxies {
		// Only real, public IPs belong in route-exclude-address: mihomo parses
		// every entry as a CIDR, so a bare domain (net.ParseIP == nil) would be
		// an invalid entry that breaks config loading and kills TUN entirely.
		// Domain nodes are handled by injectNodeDomains instead.
		if isPublicIP(p.Server) {
			seen[p.Server] = true
		}
	}
	if len(seen) == 0 {
		return
	}
	tun, ok := doc["tun"].(map[string]any)
	if !ok {
		return
	}
	existing, present := stringList(tun["route-exclude-address"])
	for _, ip := range sortedKeys(seen) {
		cidr := ensureCIDR(ip)
		if !present[cidr] {
			existing = append(existing, cidr)
			present[cidr] = true
		}
	}
	tun["route-exclude-address"] = existing
}

// injectNodeDomains pins domain-based node hostnames into dns.fake-ip-filter so
// the client always resolves the proxy server's own domain to a real IP (never a
// 198.18.x fake-ip). A fake-ip'd server address would make mihomo dial the proxy
// through the tunnel it is trying to establish — the routing loop that surfaces
// as "TUN on → no network".
func injectNodeDomains(doc map[string]any, proxies []*Proxy) {
	seen := map[string]bool{}
	for _, p := range proxies {
		if p.Server != "" && net.ParseIP(p.Server) == nil {
			seen[p.Server] = true
		}
	}
	if len(seen) == 0 {
		return
	}
	dns, ok := doc["dns"].(map[string]any)
	if !ok {
		return
	}
	filter, present := stringList(dns["fake-ip-filter"])
	for _, host := range sortedKeys(seen) {
		if !present[host] {
			filter = append(filter, host)
			present[host] = true
		}
	}
	dns["fake-ip-filter"] = filter
}

// stringList extracts the []string form of a YAML list value plus a membership
// set of what it already contains, so callers can append without duplicating.
func stringList(v any) ([]string, map[string]bool) {
	out := []string{}
	present := map[string]bool{}
	add := func(s string) {
		out = append(out, s)
		present[s] = true
	}
	// Both shapes must be handled, exactly as in mapSlice: an admin template
	// arrives through json.Unmarshal and yields []any, while the Go-built
	// default inbounds carry a literal []string. Handling only []any silently
	// drops the built-in exclusions (fe80::/10, ff00::/8) the moment anything
	// appends to the list, since the caller writes `existing` back wholesale.
	switch list := v.(type) {
	case []any:
		for _, item := range list {
			if s, ok := item.(string); ok {
				add(s)
			}
		}
	case []string:
		for _, s := range list {
			add(s)
		}
	}
	return out, present
}

// sortedKeys returns a set's keys in a stable order so the rendered subscription
// is deterministic across requests (important for client-side caching/diffing).
func sortedKeys(set map[string]bool) []string {
	keys := make([]string, 0, len(set))
	for k := range set {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

// isPublicIP reports whether s is an IP literal that can sensibly appear in a
// route-exclude list — i.e. a routable unicast address.
//
// net.IP.IsPrivate alone is not that test. For IPv6 it only covers ULA
// (fc00::/7), so a link-local node address (fe80::/10) passes it and gets
// injected as an exclusion; the same goes for loopback and IPv4 link-local
// (169.254.0.0/16). Those are never valid node addresses, and excluding them
// from the tunnel is at best meaningless.
func isPublicIP(s string) bool {
	ip := net.ParseIP(s)
	if ip == nil {
		return false
	}
	return ip.IsGlobalUnicast() && !ip.IsPrivate() && !ip.IsLinkLocalUnicast()
}

// ensureCIDR appends "/32" (IPv4) or "/128" (IPv6) to bare IP addresses.
// mihomo's route-exclude-address requires CIDR format.
func ensureCIDR(ip string) string {
	if strings.Contains(ip, "/") {
		return ip
	}
	if net.ParseIP(ip) == nil {
		return ip
	}
	if strings.Contains(ip, ":") {
		return ip + "/128"
	}
	return ip + "/32"
}
