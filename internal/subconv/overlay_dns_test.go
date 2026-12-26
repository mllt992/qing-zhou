package subconv

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"testing"

	"gopkg.in/yaml.v3"
	"qingzhou/internal/routing"
)

func dnsOverlayFixture() *routing.Bundle {
	entry := func(action string, r routing.Rule) routing.PolicyRule {
		return routing.PolicyRule{Action: action, Doc: routing.Document{Version: 1, Rules: []routing.Rule{r}}}
	}
	return &routing.Bundle{Rules: []routing.PolicyRule{
		entry("proxy", routing.Rule{Domain: []string{"force.example.cn"}}),
		entry("direct", routing.Rule{DomainSuffix: []string{"example.cn"}}),
		entry("proxy", routing.Rule{Domain: []string{"hidden.example.cn"}}),
		entry("direct", routing.Rule{Domain: []string{"only.test"}}),
		entry("proxy", routing.Rule{DomainSuffix: []string{"outside.test"}}),
	}}
}

func TestDomainOverlayDNSAcrossClients(t *testing.T) {
	for _, profile := range []RoutingProfile{ProfileLegacy, ProfileCNDirect} {
		opts := RenderOptions{Profile: profile, Overlay: dnsOverlayFixture()}
		links := []string{"trojan://pw@node.outside.test:443?sni=node.outside.test#n"}
		out, _, err := RenderWithOptions(FormatClash, links, nil, "", "", "", opts)
		if err != nil {
			t.Fatal(err)
		}
		var clash map[string]any
		if err := yaml.Unmarshal([]byte(out), &clash); err != nil {
			t.Fatal(err)
		}
		dns := clash["dns"].(map[string]any)
		policy := dns["nameserver-policy"].(map[string]any)
		for _, k := range []string{"force.example.cn", "+.outside.test"} {
			if !reflect.DeepEqual(policy[k], dns["nameserver"]) {
				t.Fatalf("%s: %v", k, policy)
			}
		}
		for _, k := range []string{"+.example.cn", "only.test"} {
			if !reflect.DeepEqual(policy[k], clashDomesticDNS) {
				t.Fatalf("%s: %v", k, policy)
			}
		}
		if policy["hidden.example.cn"] != nil || (policy["geosite:cn"] != nil) != (profile == ProfileCNDirect) {
			t.Fatalf("wrong precedence: %v", policy)
		}
		out, _, err = RenderWithOptions(FormatSingbox, links, nil, "", "", "", opts)
		if err != nil {
			t.Fatal(err)
		}
		var sb map[string]any
		if err = json.Unmarshal([]byte(out), &sb); err != nil {
			t.Fatal(err)
		}
		rules := mapSlice(sb["dns"].(map[string]any)["rules"])
		if len(rules) != 5 || rules[0]["server"] != "local" || rules[1]["server"] != "fake" ||
			rules[2]["server"] != "remote" || !reflect.DeepEqual(anyStrings(rules[2]["domain"]), []string{"force.example.cn"}) ||
			rules[3]["server"] != "local" || anyStrings(rules[3]["domain_suffix"])[0] != "example.cn" ||
			rules[4]["server"] != "remote" || anyStrings(rules[4]["domain_suffix"])[0] != "outside.test" {
			t.Fatalf("unexpected DNS routing: %v", rules)
		}
		if bin := os.Getenv("QZ_SINGBOX_TEST_BIN"); bin != "" {
			path := filepath.Join(t.TempDir(), "client.json")
			if err = os.WriteFile(path, []byte(out), 0600); err != nil {
				t.Fatal(err)
			}
			if log, err := exec.Command(bin, "check", "-c", path).CombinedOutput(); err != nil {
				t.Fatalf("sing-box check: %v %s", err, log)
			}
		}
	}
}

func TestDomainDNSKeepsTemplateAndDoesNotFlattenConditions(t *testing.T) {
	bundle := dnsOverlayFixture()
	bundle.Rules = append(bundle.Rules, routing.PolicyRule{Action: "direct", Doc: routing.Document{Rules: []routing.Rule{
		{Type: "logical", Mode: "and", Rules: []routing.Rule{{Domain: []string{"conditional.test"}}, {Port: []int{443}}}},
		{DomainSuffix: []string{"inverse.test"}, Invert: true},
	}}})
	groups := domainPolicies(bundle, false)
	if len(groups) != 3 {
		t.Fatalf("unexpected DNS matches: %+v", groups)
	}
	dns := map[string]any{"nameserver-policy": map[string]any{"only.test": "custom"}, "direct-nameserver": "domestic", "nameserver": "upstream"}
	applyClashDomainDNS(map[string]any{"dns": dns}, groups)
	policy := dns["nameserver-policy"].(map[string]any)
	if policy["only.test"] != "custom" || policy["+.example.cn"] != "domestic" || policy["force.example.cn"] != "upstream" {
		t.Fatal(policy)
	}
	dns = map[string]any{"servers": []map[string]any{{"tag": "office", "type": "local"}}, "rules": []map[string]any{{"rule_set": "geosite-cn", "server": "office"}}}
	applySingboxDomainDNS(map[string]any{"dns": dns}, groups)
	rules := mapSlice(dns["rules"])
	if len(rules) != 2 || rules[0]["server"] != "office" || rules[1]["rule_set"] != "geosite-cn" {
		t.Fatal(rules)
	}
}
