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
	Version      int          `json:"version"`
	Rules        []Rule       `json:"rules"`
	AdminEntries []AdminEntry `json:"admin_entries,omitempty"`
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

// InlineEntryCap and InlineByteCap are the point where a rule set stops being
// pasted into the subscription and is served from the panel instead.
const (
	InlineEntryCap = 500
	InlineByteCap  = 32 << 10
)

// Audience restricts an admin policy to a user group or an active plan.
type Audience struct {
	Kind string `json:"kind"`
	ID   int64  `json:"id,omitempty"`
	Name string `json:"name,omitempty"`
}

// PolicyRule is one enabled overlay entry ready to compile.
type PolicyRule struct {
	// Used only for human-readable rule tracing, never in generated configs.
	Tier, Name string
	Audience   *Audience
	ID         int64
	SetID      int64
	Action     string
	Doc        Document
	Opaque     bool
	RawFormat  string
	EntryCount int
	ByteSize   int
	// Mainland is set when this direct rule matches geosite/geoip cn, including
	// hosted sets whose document is not inlined into the subscription.
	Mainland bool
	// BeforeBlock is explicit on a single structured administrator entry.
	BeforeBlock bool
}

// Hosted reports whether this rule must be a remote rule set. Opaque binaries
// cannot be inlined. A missing size still inlines when the document is small,
// which keeps older callers byte-identical.
func (p PolicyRule) Hosted() bool {
	if p.Opaque {
		return true
	}
	if p.EntryCount > InlineEntryCap || p.ByteSize > InlineByteCap {
		return true
	}
	return false
}

// Bundle is the effective overlay for one subscription render.
// Nil or empty means "do not touch the renderer".
// AssetBase is the panel prefix for large rule sets, without a trailing slash.
type Bundle struct {
	Rules     []PolicyRule
	AssetBase string
}

func (p PolicyRule) beforeTemplateBlock() bool {
	return p.BeforeBlock && !p.Hosted() && (p.Action == "direct" || p.Action == "proxy")
}

// OrderedRules applies the same stable priority order to both routing and
// domain DNS without changing the saved order or copying ordinary bundles.
func (b *Bundle) OrderedRules() []PolicyRule {
	var priority []PolicyRule
	for _, rule := range b.Rules {
		if rule.beforeTemplateBlock() {
			priority = append(priority, rule)
		}
	}
	if len(priority) == 0 {
		return b.Rules
	}
	for _, rule := range b.Rules {
		if !rule.beforeTemplateBlock() {
			priority = append(priority, rule)
		}
	}
	return priority
}

// Empty reports whether the bundle would emit nothing.
func (b *Bundle) Empty() bool {
	if b == nil {
		return true
	}
	for _, rule := range b.Rules {
		if normalizeAction(rule.Action) == "" {
			continue
		}
		if rule.Opaque || rule.Hosted() || !rule.Doc.Empty() {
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
