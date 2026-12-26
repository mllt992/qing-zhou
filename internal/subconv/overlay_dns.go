package subconv

import (
	"strings"

	"qingzhou/internal/routing"
)

// Only unconditional, inline domain matches have an equivalent DNS match.
// A query has no connection port or destination address. Extracting a leaf
// from a logical rule would silently broaden it. Hosted sets stay hosted.
type domainDNS struct {
	direct        bool
	exact, suffix []string
}

func domainPolicies(bundle *routing.Bundle, hasAI bool) []domainDNS {
	if bundle == nil {
		return nil
	}
	// Clash picks the most specific key, whereas routes are first-match.
	// Suppress a later subdomain exception hidden by an earlier suffix.
	exact, suffix := map[string]bool{}, map[string]bool{}
	var groups []domainDNS
	for _, policy := range bundle.OrderedRules() {
		if policy.Opaque || (policy.Hosted() && bundle.AssetBase != "") {
			continue
		}
		action := strings.ToLower(strings.TrimSpace(policy.Action))
		if action != "direct" && action != "proxy" && action != "block" && !(action == "ai" && hasAI) {
			continue
		}
		add := func(name string, isSuffix bool) {
			if name == "" || (!isSuffix && exact[name]) {
				return
			}
			for parent := name; parent != ""; {
				if suffix[parent] {
					return
				}
				_, parent, _ = strings.Cut(parent, ".")
			}
			if isSuffix {
				suffix[name] = true
			} else {
				exact[name] = true
			}
			if action == "block" {
				return
			}
			direct := action == "direct"
			if len(groups) == 0 || groups[len(groups)-1].direct != direct {
				groups = append(groups, domainDNS{direct: direct})
			}
			g := &groups[len(groups)-1]
			if isSuffix {
				g.suffix = append(g.suffix, name)
			} else {
				g.exact = append(g.exact, name)
			}
		}
		for _, rule := range policy.Doc.Rules {
			if rule.Type != "" || rule.Invert || len(rule.Port)+len(rule.PortRange)+len(rule.Network)+len(rule.IPCIDR)+len(rule.GeoIP) > 0 {
				continue
			}
			for _, name := range rule.Domain {
				add(name, false)
			}
			for _, name := range rule.DomainSuffix {
				add(name, true)
			}
		}
	}
	return groups
}

func applyClashDomainDNS(doc map[string]any, groups []domainDNS) {
	dns, _ := doc["dns"].(map[string]any)
	if len(groups) == 0 || dns == nil || dns["enable"] == false {
		return
	}
	policy, _ := dns["nameserver-policy"].(map[string]any)
	if policy == nil {
		policy = map[string]any{}
	}
	for _, g := range groups {
		servers := dns["nameserver"]
		if g.direct {
			servers = dns["direct-nameserver"]
			if servers == nil {
				servers = clashDomesticDNS
			}
		}
		if servers == nil {
			continue
		}
		for _, name := range g.exact {
			if _, exists := policy[name]; !exists {
				policy[name] = servers
			}
		}
		for _, name := range g.suffix {
			key := "+." + name
			if _, exists := policy[key]; !exists {
				policy[key] = servers
			}
		}
	}
	if len(policy) > 0 {
		dns["nameserver-policy"] = policy
	}
}

func applySingboxDomainDNS(doc map[string]any, groups []domainDNS) {
	dns, _ := doc["dns"].(map[string]any)
	if len(groups) == 0 || dns == nil {
		return
	}
	// Use the template's real resolvers. Never refer to an absent server
	// tag or send forced-proxy requests to a direct fallback.
	var local, remote string
	fake := make(map[string]bool)
	for _, s := range mapSlice(dns["servers"]) {
		tag, _ := s["tag"].(string)
		if tag == "" {
			continue
		}
		detour, _ := s["detour"].(string)
		switch {
		case s["type"] == "fakeip":
			fake[tag] = true
		case detour == "" || detour == "direct":
			if tag == "local" || local == "" {
				local = tag
			}
		case detour == tagProxy:
			if tag == "remote" || remote == "" {
				remote = tag
			}
		}
	}
	var custom []map[string]any
	for _, g := range groups {
		tag := remote
		if g.direct {
			tag = local
		}
		if tag == "" {
			continue
		}
		r := map[string]any{"server": tag}
		if len(g.exact) > 0 {
			r["domain"] = g.exact
		}
		if len(g.suffix) > 0 {
			r["domain_suffix"] = g.suffix
		}
		custom = append(custom, r)
	}
	if len(custom) == 0 {
		return
	}
	// Keep fake-IP A/AAAA responses so the client retains the domain for
	// routing. More general CN/final resolution must follow explicit domains.
	rules := mapSlice(dns["rules"])
	at := 0
	for at < len(rules) {
		r := rules[at]
		server, _ := r["server"].(string)
		if !fake[server] && r["action"] != "reject" && r["domain"] == nil && r["domain_suffix"] == nil {
			break
		}
		at++
	}
	dns["rules"] = append(append(rules[:at:at], custom...), rules[at:]...)
}
