package subconv

import (
	"fmt"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"

	"qingzhou/internal/routing"
)

func TestClashTemplateMatchHoistedAroundOverlayAndCN(t *testing.T) {
	const template = `
rules:
  - DOMAIN,example.com,DIRECT
  - " match,MyGroup"
  - DOMAIN,after.example,REJECT
`
	links := []string{"trojan://pw@1.2.3.4:443?sni=a.com#n"}
	overlay := &routing.Bundle{Rules: []routing.PolicyRule{{
		ID: 4, Action: "direct",
		Doc: routing.Document{Version: 1, Rules: []routing.Rule{{DomainSuffix: []string{"openai.com"}}}},
	}}}
	out, err := ClashWithOptions(ParseLinks(links), template, ProfileCNDirect, ClashOptions{Overlay: overlay})
	if err != nil {
		t.Fatal(err)
	}
	var doc map[string]any
	if err := yaml.Unmarshal([]byte(out), &doc); err != nil {
		t.Fatal(err)
	}
	rules, _ := doc["rules"].([]any)
	var text []string
	matchCount := 0
	for _, raw := range rules {
		line, _ := raw.(string)
		text = append(text, line)
		if isClashTemplateMatch(line) {
			matchCount++
		}
	}
	if matchCount != 1 || text[len(text)-1] != " match,MyGroup" {
		t.Fatalf("template MATCH target not preserved at the end: %v", text)
	}
	pos := map[string]int{}
	for i, line := range text {
		pos[line] = i
	}
	domain := pos["DOMAIN,example.com,DIRECT"]
	after := pos["DOMAIN,after.example,REJECT"]
	custom := pos["DOMAIN-SUFFIX,openai.com,DIRECT"]
	cn := pos["GEOSITE,CN,DIRECT"]
	final := pos[" match,MyGroup"]
	if domain < 0 || after < 0 || custom < 0 || cn < 0 {
		t.Fatalf("missing rules: %v", text)
	}
	if !(domain < custom && custom < cn && cn < final && after < final) {
		t.Fatalf("order domain=%d after=%d overlay=%d cn=%d match=%d\n%v", domain, after, custom, cn, final, text)
	}
	if strings.Contains(out, "MATCH,"+grpSelectClash) {
		t.Fatalf("generated MATCH appended beside the template MATCH:\n%s", out)
	}
}

func TestClashTemplateMatchCaseIsFinal(t *testing.T) {
	for _, line := range []string{"match,MyGroup", "MATCH,MyGroup", " Match ,MyGroup"} {
		out, err := Clash(ParseLinks([]string{"trojan://pw@1.2.3.4:443?sni=a.com#n"}), fmt.Sprintf("rules:\n  - DOMAIN,example.com,DIRECT\n  - %q\n", line))
		if err != nil {
			t.Fatal(err)
		}
		var doc map[string]any
		if err := yaml.Unmarshal([]byte(out), &doc); err != nil {
			t.Fatal(err)
		}
		rules, _ := doc["rules"].([]any)
		last, _ := rules[len(rules)-1].(string)
		if last != line {
			t.Fatalf("last rule = %q, want preserved %q; rules %v", last, line, rules)
		}
	}
}

func TestClashWithoutTemplateMatchStaysByteIdentical(t *testing.T) {
	links := []string{"trojan://pw@1.2.3.4:443?sni=a.com#n"}
	const template = "rules:\n  - DOMAIN,example.com,DIRECT\n"
	legacy, err := ClashWithOptions(ParseLinks(links), template, ProfileLegacy, ClashOptions{})
	if err != nil {
		t.Fatal(err)
	}
	again, err := ClashWithOptions(ParseLinks(links), template, ProfileLegacy, ClashOptions{Overlay: &routing.Bundle{}})
	if err != nil {
		t.Fatal(err)
	}
	if legacy != again {
		t.Fatal("empty overlay changed a template that has no MATCH")
	}
	var doc map[string]any
	if err := yaml.Unmarshal([]byte(legacy), &doc); err != nil {
		t.Fatal(err)
	}
	rules, _ := doc["rules"].([]any)
	if rules[0] != "DOMAIN,example.com,DIRECT" {
		t.Fatalf("template rule moved: %v", rules)
	}
	last, _ := rules[len(rules)-1].(string)
	if last != "MATCH,"+grpSelectClash {
		t.Fatalf("generated catch-all = %q", last)
	}
	matchCount := 0
	for _, raw := range rules {
		line, _ := raw.(string)
		if isClashTemplateMatch(line) {
			matchCount++
		}
	}
	if matchCount != 1 {
		t.Fatalf("match rules = %d in %v", matchCount, rules)
	}

	// Default templates have no MATCH of their own. Hoisting must not touch them.
	for _, profile := range []RoutingProfile{ProfileLegacy, ProfileCNDirect, ProfileProxyAll} {
		base, _, err := RenderWithOptions(FormatClash, links, nil, "", "", "", RenderOptions{Profile: profile})
		if err != nil {
			t.Fatal(err)
		}
		empty, _, err := RenderWithOptions(FormatClash, links, nil, "", "", "", RenderOptions{Profile: profile, Overlay: &routing.Bundle{}})
		if err != nil {
			t.Fatal(err)
		}
		if base != empty {
			t.Fatalf("profile %q default clash output changed", profile)
		}
	}
}
