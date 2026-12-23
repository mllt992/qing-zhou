package routing

import (
	"strings"
	"testing"
)

// sing-box ANDs distinct matcher families inside a single route/headless rule
// object. Plain rules combining domain + ip_cidr + port + port_range + network
// must be emitted as separate ORed objects, never collapsed into one object.
func TestCompileSingboxSplitsIncompatibleMatcherFamilies(t *testing.T) {
	doc := Document{
		Version: 1,
		Rules: []Rule{
			{Domain: []string{"exact.example.com"}},
			{DomainSuffix: []string{"openai.com"}},
			{IPCIDR: []string{"91.108.4.0/22"}},
			{Port: []int{443}},
			{PortRange: []string{"8000:8080"}},
			{Network: []string{"udp"}},
		},
	}
	bundle := &Bundle{Rules: []PolicyRule{{ID: 11, Action: "direct", Doc: doc}}}
	out := bundle.Compile(Target{ClashProxy: "PROXY"})

	if len(out.SingboxRules) != 5 {
		t.Fatalf("expected 5 separate sing-box route rules (domain*, ip_cidr, port, port_range, network), got %d: %#v",
			len(out.SingboxRules), out.SingboxRules)
	}
	for _, r := range out.SingboxRules {
		families := 0
		if r["domain"] != nil || r["domain_suffix"] != nil || r["domain_keyword"] != nil || r["domain_regex"] != nil {
			families++
		}
		if r["ip_cidr"] != nil {
			families++
		}
		if r["port"] != nil {
			families++
		}
		if r["port_range"] != nil {
			families++
		}
		if r["network"] != nil {
			families++
		}
		if families != 1 {
			t.Fatalf("sing-box rule illegally mixes %d incompatible matcher families (would AND instead of OR): %#v", families, r)
		}
	}
}

func TestCompileSingboxInlineRuleSetSplitsFamiliesWithGeosite(t *testing.T) {
	doc := Document{
		Version: 1,
		Rules: []Rule{
			{DomainSuffix: []string{"openai.com"}},
			{IPCIDR: []string{"91.108.4.0/22"}},
			{Geosite: []string{"google"}},
		},
	}
	bundle := &Bundle{Rules: []PolicyRule{{ID: 12, Action: "direct", Doc: doc}}}
	out := bundle.Compile(Target{ClashProxy: "PROXY"})

	var inline map[string]any
	for _, set := range out.SingboxSets {
		if set["type"] == "inline" && set["tag"] == "qz-rs-12" {
			inline = set
		}
	}
	if inline == nil {
		t.Fatalf("expected inline rule_set qz-rs-12, got %#v", out.SingboxSets)
	}
	rules, ok := inline["rules"].([]any)
	if !ok || len(rules) != 2 {
		t.Fatalf("expected 2 separate headless rules in inline set (domain_suffix and ip_cidr), got %#v", inline["rules"])
	}
	for _, raw := range rules {
		m, _ := raw.(map[string]any)
		if m["domain_suffix"] != nil && m["ip_cidr"] != nil {
			t.Fatalf("inline headless rule mixed domain_suffix and ip_cidr: %#v", m)
		}
	}
}

func TestCompileSurgeAddsNoResolveForIPAndGeoIP(t *testing.T) {
	doc := Document{
		Version: 1,
		Rules: []Rule{
			{DomainSuffix: []string{"example.com"}},
			{IPCIDR: []string{"91.108.4.0/22", "2001:db8::/32"}},
			{GeoIP: []string{"cn"}},
		},
	}
	bundle := &Bundle{Rules: []PolicyRule{{ID: 13, Action: "direct", Doc: doc}}}
	out := bundle.Compile(Target{ClashProxy: "PROXY"})
	joined := strings.Join(out.Surge, "\n")
	for _, want := range []string{
		"DOMAIN-SUFFIX,example.com,DIRECT",
		"IP-CIDR,91.108.4.0/22,DIRECT,no-resolve",
		"IP-CIDR6,2001:db8::/32,DIRECT,no-resolve",
		"GEOIP,cn,DIRECT,no-resolve",
	} {
		if !strings.Contains(joined, want) {
			t.Fatalf("surge output missing %q:\n%s", want, joined)
		}
	}
}
