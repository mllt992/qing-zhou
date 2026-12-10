// Package routing is the subscription overlay model for 智能分流.
//
// A rule set is normalized into an intermediate document close to a sing-box
// headless rule. Policies decide the action. Compilation to Clash and sing-box
// happens at render time; an empty bundle must not be applied, so existing
// subscriptions stay byte-identical.
package routing

import "strings"

// Document is the canonical IR stored in routing_rule_sets.content_json.
type Document struct {
	Version int    `json:"version"`
	Rules   []Rule `json:"rules"`
}

// Rule is one alternative. A logical rule (type=logical) contains children.
// Simple rules carry exactly one match field. geosite and geoip keep the
// upstream code (for example "cn" or "category-ads-all"); compilers turn
// them into rule-set references because sing-box 1.12 removed those fields.
type Rule struct {
	Domain        []string `json:"domain,omitempty"`
	DomainSuffix  []string `json:"domain_suffix,omitempty"`
	DomainKeyword []string `json:"domain_keyword,omitempty"`
	DomainRegex   []string `json:"domain_regex,omitempty"`
	IPCIDR        []string `json:"ip_cidr,omitempty"`
	Geosite       []string `json:"geosite,omitempty"`
	GeoIP         []string `json:"geoip,omitempty"`
	Port          []int    `json:"port,omitempty"`
	PortRange     []string `json:"port_range,omitempty"`
	Network       []string `json:"network,omitempty"`
	Type          string   `json:"type,omitempty"`
	Mode          string   `json:"mode,omitempty"`
	Invert        bool     `json:"invert,omitempty"`
	Rules         []Rule   `json:"rules,omitempty"`
}

// PolicyRule is one enabled overlay entry ready to compile.
type PolicyRule struct {
	ID     int64
	Action string
	Doc    Document
}

// Bundle is the effective overlay for one subscription render.
// Nil or empty means "do not touch the renderer".
type Bundle struct {
	Rules []PolicyRule
}

// Empty reports whether the bundle would emit nothing.
func (b *Bundle) Empty() bool {
	if b == nil {
		return true
	}
	for _, rule := range b.Rules {
		if !rule.Doc.Empty() && normalizeAction(rule.Action) != "" {
			return false
		}
	}
	return true
}

// Empty reports whether a document has no matchers.
func (d Document) Empty() bool {
	for _, rule := range d.Rules {
		if rule.leafCount() > 0 || (rule.Type == "logical" && len(rule.Rules) > 0) {
			return false
		}
	}
	return true
}

func (r Rule) leafCount() int {
	if r.Type == "logical" {
		n := 0
		for _, child := range r.Rules {
			n += child.leafCount()
		}
		return n
	}
	return len(r.Domain) + len(r.DomainSuffix) + len(r.DomainKeyword) + len(r.DomainRegex) +
		len(r.IPCIDR) + len(r.Geosite) + len(r.GeoIP) + len(r.Port) + len(r.PortRange) + len(r.Network)
}

// EntryCount is the number of match values, used for quotas and the admin list.
func (d Document) EntryCount() int {
	n := 0
	for _, rule := range d.Rules {
		n += rule.leafCount()
	}
	return n
}

func normalizeAction(action string) string {
	switch strings.ToLower(strings.TrimSpace(action)) {
	case "proxy", "direct", "block", "ai":
		return strings.ToLower(strings.TrimSpace(action))
	default:
		return ""
	}
}
