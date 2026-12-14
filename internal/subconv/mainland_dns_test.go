package subconv

import (
	"strings"
	"testing"

	"qingzhou/internal/routing"
)

func TestLegacyOverlayMainlandDNS(t *testing.T) {
	links := []string{"trojan://pw@1.2.3.4:443?sni=a.com#n"}
	overlay := &routing.Bundle{Rules: []routing.PolicyRule{{
		ID: 1, Action: "direct", Mainland: true,
		Doc: routing.Document{Version: 1, Rules: []routing.Rule{{Geosite: []string{"cn"}}}},
	}}}
	legacy, _, err := RenderWithOptions(FormatClash, links, nil, "", "", "", RenderOptions{Profile: ProfileLegacy, Overlay: overlay})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(legacy, "geosite:cn") || !strings.Contains(legacy, "https://doh.pub/dns-query") {
		t.Fatal("legacy overlay did not apply mainland DNS")
	}
	if strings.Contains(legacy, "GEOSITE,CN,DIRECT") {
		t.Fatal("legacy profile grew the cn-direct rule")
	}
	cn, _, err := RenderWithOptions(FormatClash, links, nil, "", "", "", RenderOptions{Profile: ProfileCNDirect, Overlay: overlay})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Count(cn, "geosite:cn:") > 1 && strings.Count(cn, "https://doh.pub/dns-query") > 4 {
		t.Fatalf("cn-direct DNS duplicated:\n%s", cn)
	}
	all, _, err := RenderWithOptions(FormatClash, links, nil, "", "", "", RenderOptions{Profile: ProfileProxyAll, Overlay: overlay})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(all, "doh.pub") || strings.Contains(all, "GEOSITE,cn") {
		t.Fatal("proxy-all picked up mainland DNS from the overlay")
	}
	sb, _, err := RenderWithOptions(FormatSingbox, links, nil, "", "", "", RenderOptions{Profile: ProfileLegacy, Overlay: overlay})
	if err != nil || !strings.Contains(sb, `"default_domain_resolver": "local"`) {
		t.Fatalf("sing-box local resolver missing: %v\n%s", err, sb)
	}
}
