package subconv

import (
	"encoding/json"
	"strings"
	"testing"

	"qingzhou/internal/routing"
)

func sampleOverlay() *routing.Bundle {
	return &routing.Bundle{Rules: []routing.PolicyRule{{
		ID: 7, Action: "direct",
		Doc: routing.Document{Version: 1, Rules: []routing.Rule{{DomainSuffix: []string{"openai.com"}}}},
	}}}
}

func TestOverlayAbsentIsByteIdentical(t *testing.T) {
	links := []string{"trojan://pw@1.2.3.4:443?sni=a.com#n"}
	profiles := []RoutingProfile{ProfileLegacy, ProfileCNDirect, ProfileProxyAll}
	formats := []string{FormatClash, FormatSingbox, FormatSurge, FormatBase64}
	for _, format := range formats {
		for _, profile := range profiles {
			base, _, err := RenderWithOptions(format, links, nil, "", "", "https://example/sub/t", RenderOptions{Profile: profile})
			if err != nil {
				t.Fatal(err)
			}
			empty, _, err := RenderWithOptions(format, links, nil, "", "", "https://example/sub/t", RenderOptions{Profile: profile, Overlay: &routing.Bundle{}})
			if err != nil {
				t.Fatal(err)
			}
			nilAgain, _, err := RenderWithOptions(format, links, nil, "", "", "https://example/sub/t", RenderOptions{Profile: profile, Overlay: nil})
			if err != nil {
				t.Fatal(err)
			}
			if base != empty || base != nilAgain {
				t.Fatalf("%s %q changed with an empty overlay", format, profile)
			}
		}
	}
}

func TestProxyAllIgnoresConfiguredOverlay(t *testing.T) {
	links := []string{"trojan://pw@1.2.3.4:443?sni=a.com#n"}
	for _, format := range []string{FormatClash, FormatSingbox, FormatSurge, FormatBase64} {
		without, _, err := RenderWithOptions(format, links, nil, "", "", "", RenderOptions{Profile: ProfileProxyAll})
		if err != nil {
			t.Fatal(err)
		}
		with, _, err := RenderWithOptions(format, links, nil, "", "", "", RenderOptions{Profile: ProfileProxyAll, Overlay: sampleOverlay()})
		if err != nil {
			t.Fatal(err)
		}
		if without != with {
			t.Fatalf("%s proxy-all changed because an overlay was configured", format)
		}
		if strings.Contains(with, "openai.com") {
			t.Fatalf("%s proxy-all contained an overlay rule", format)
		}
	}
}

func TestOverlaySitsBetweenTemplateAndCN(t *testing.T) {
	links := []string{"trojan://pw@1.2.3.4:443?sni=a.com#n"}
	clash, _, err := RenderWithOptions(FormatClash, links, nil, "", "", "", RenderOptions{Profile: ProfileCNDirect, Overlay: sampleOverlay()})
	if err != nil {
		t.Fatal(err)
	}
	ads := strings.Index(clash, "GEOSITE,category-ads-all,REJECT")
	custom := strings.Index(clash, "DOMAIN-SUFFIX,openai.com,DIRECT")
	cn := strings.Index(clash, "GEOSITE,CN,DIRECT")
	if ads < 0 || custom < 0 || cn < 0 || !(ads < custom && custom < cn) {
		t.Fatalf("clash order ads=%d custom=%d cn=%d\n%s", ads, custom, cn, clash)
	}
	legacy, _, err := RenderWithOptions(FormatClash, links, nil, "", "", "", RenderOptions{Profile: ProfileLegacy, Overlay: sampleOverlay()})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(legacy, "DOMAIN-SUFFIX,openai.com,DIRECT") || strings.Contains(legacy, "GEOSITE,CN,") {
		t.Fatal("legacy overlay added CN rules or dropped the custom rule")
	}
	plain, _, err := RenderWithOptions(FormatClash, links, nil, "", "", "", RenderOptions{Profile: ProfileLegacy})
	if err != nil {
		t.Fatal(err)
	}
	if plain == legacy {
		t.Fatal("legacy overlay did not change clash output")
	}

	raw, _, err := RenderWithOptions(FormatSingbox, links, nil, "", "", "", RenderOptions{Profile: ProfileCNDirect, Overlay: sampleOverlay()})
	if err != nil {
		t.Fatal(err)
	}
	var doc map[string]any
	if err := json.Unmarshal([]byte(raw), &doc); err != nil {
		t.Fatal(err)
	}
	route := doc["route"].(map[string]any)
	var kinds []string
	for _, item := range route["rules"].([]any) {
		rule := item.(map[string]any)
		switch {
		case rule["rule_set"] == "geosite-ads":
			kinds = append(kinds, "ads")
		case rule["domain_suffix"] != nil:
			kinds = append(kinds, "overlay")
			if rule["action"] != "route" || rule["outbound"] != "direct" {
				t.Fatalf("overlay rule %#v", rule)
			}
			if _, ok := rule["geosite"]; ok {
				t.Fatal("emitted removed geosite field")
			}
		case rule["rule_set"] == "geosite-cn":
			kinds = append(kinds, "cn")
		}
	}
	joined := strings.Join(kinds, ",")
	if !strings.Contains(joined, "ads,overlay") || !strings.Contains(joined, "overlay,cn") && !strings.Contains(joined, "ads,overlay,cn") {
		t.Fatalf("sing-box order %v", kinds)
	}
	if !strings.Contains(joined, "ads") || !strings.Contains(joined, "overlay") || !strings.Contains(joined, "cn") {
		t.Fatalf("sing-box missing pieces %v", kinds)
	}
	adsAt := strings.Index(joined, "ads")
	overAt := strings.Index(joined, "overlay")
	cnAt := strings.Index(joined, "cn")
	if !(adsAt < overAt && overAt < cnAt) {
		t.Fatalf("sing-box order %v", kinds)
	}
}

func TestBase64IgnoresOverlayAndSurgeAppliesIt(t *testing.T) {
	links := []string{"trojan://pw@1.2.3.4:443?sni=a.com#n"}
	for _, profile := range []RoutingProfile{ProfileLegacy, ProfileCNDirect, ProfileProxyAll} {
		without, _, err := RenderWithOptions(FormatBase64, links, nil, "", "", "https://example/sub/t", RenderOptions{Profile: profile})
		if err != nil {
			t.Fatal(err)
		}
		with, _, err := RenderWithOptions(FormatBase64, links, nil, "", "", "https://example/sub/t", RenderOptions{Profile: profile, Overlay: sampleOverlay()})
		if err != nil {
			t.Fatal(err)
		}
		if without != with {
			t.Fatalf("base64 %q changed", profile)
		}
	}
	surge, _, err := RenderWithOptions(FormatSurge, links, nil, "", "", "https://example/sub/t", RenderOptions{Profile: ProfileCNDirect, Overlay: sampleOverlay()})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(surge, "DOMAIN-SUFFIX,openai.com,DIRECT") || !strings.Contains(surge, "GEOIP,CN,DIRECT") {
		t.Fatalf("surge overlay missing:\n%s", surge)
	}
	all, _, err := RenderWithOptions(FormatSurge, links, nil, "", "", "https://example/sub/t", RenderOptions{Profile: ProfileProxyAll, Overlay: sampleOverlay()})
	if err != nil || strings.Contains(all, "openai.com") {
		t.Fatalf("proxy-all surge applied overlay:\n%s", all)
	}
}

func TestExplicitPassPrecedesTemplateBlockWithoutMovingSetup(t *testing.T) {
	entry := func(name, action string, priority bool) routing.PolicyRule {
		return routing.PolicyRule{Action: action, BeforeBlock: priority, Doc: routing.Document{Version: 1, Rules: []routing.Rule{{Domain: []string{name}}}}}
	}
	bundle := &routing.Bundle{Rules: []routing.PolicyRule{
		entry("ordinary.example", "direct", false),
		entry("pass.example", "direct", true),
		entry("proxy.example", "proxy", true),
	}}
	links := []string{"trojan://pw@1.2.3.4:443?sni=a.com#n"}
	for _, format := range []string{FormatClash, FormatSingbox, FormatSurge} {
		t.Run(format, func(t *testing.T) {
			body, _, err := RenderWithOptions(format, links, nil, "", "", "", RenderOptions{Profile: ProfileCNDirect, Overlay: bundle})
			if err != nil {
				t.Fatal(err)
			}
			ordered := []string{"DOMAIN,pass.example,", "DOMAIN,proxy.example,", "REJECT", "DOMAIN,ordinary.example,"}
			if format == FormatSingbox {
				var doc struct {
					Route struct{ Rules json.RawMessage }
				}
				if err := json.Unmarshal([]byte(body), &doc); err != nil {
					t.Fatal(err)
				}
				body = string(doc.Route.Rules)
				ordered = []string{"hijack-dns", "pass.example", "proxy.example", "geosite-ads", "ordinary.example"}
			}
			last := -1
			for _, key := range ordered {
				at := strings.Index(body, key)
				if at <= last {
					t.Fatalf("missing or misplaced %s\n%s", key, body)
				}
				last = at
			}
			all, _, err := RenderWithOptions(format, links, nil, "", "", "", RenderOptions{Profile: ProfileProxyAll, Overlay: bundle})
			if err != nil || strings.Contains(all, "pass.example") {
				t.Fatal(err, format)
			}
		})
	}
	dns := domainPolicies(&routing.Bundle{Rules: []routing.PolicyRule{
		entry("pass.example", "block", false), entry("pass.example", "direct", true),
	}}, false)
	if len(dns) != 1 || !dns[0].direct || len(dns[0].exact) != 1 || dns[0].exact[0] != "pass.example" {
		t.Fatalf("allowlist and DNS disagree: %+v", dns)
	}
	doc := map[string]any{"rules": []any{"DOMAIN,keep.example,DIRECT", "IP-CIDR,192.0.2.0/24,REJECT-DROP,no-resolve", "DOMAIN,tail.example,DIRECT"}}
	applyClashOverlay(doc, bundle, "Proxy", false)
	rules := doc["rules"].([]any)
	if len(rules) != 6 || rules[0] != "DOMAIN,keep.example,DIRECT" || rules[1] != "DOMAIN,pass.example,DIRECT" || rules[2] != "DOMAIN,proxy.example,Proxy" || rules[3] != "IP-CIDR,192.0.2.0/24,REJECT-DROP,no-resolve" || rules[5] != "DOMAIN,ordinary.example,DIRECT" {
		t.Fatal(rules)
	}
}
