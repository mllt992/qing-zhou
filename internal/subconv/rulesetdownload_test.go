package subconv

import (
	"encoding/json"
	"strings"
	"testing"

	"qingzhou/internal/routing"
)

func TestRuleSetDownloadFollowsClientVersion(t *testing.T) {
	cases := []struct {
		ua, query string
		want      RuleSetDownload
	}{
		{"", "", RuleSetDownloadLegacy},
		{"Mozilla/5.0 Chrome/126.0.0.0", "", RuleSetDownloadLegacy},
		{"sing-box 1.12.0", "", RuleSetDownloadLegacy},
		{"sing-box 1.13.8", "", RuleSetDownloadLegacy},
		{"SFI/1.13.9 (io.nekohasekai.sfa)", "", RuleSetDownloadLegacy},
		{"NekoBox/Android/1.3.6 (Prefer ClashMeta Format)", "", RuleSetDownloadLegacy},
		{"sing-box 1.14.0", "", RuleSetDownloadHTTPClient},
		{"sing-box 1.14.4", "", RuleSetDownloadHTTPClient},
		{"sing-box/v1.15.0-alpha.18", "", RuleSetDownloadHTTPClient},
		{"SFA/1.16.0", "", RuleSetDownloadHTTPClient},
		{"SFI/1.14.8 (io.nekohasekai.sfa)", "", RuleSetDownloadHTTPClient},
		{"SFM/1.16.0-beta.1", "", RuleSetDownloadHTTPClient},
		{"SFT/1.14", "", RuleSetDownloadHTTPClient},
		// Explicit query wins over the User-Agent, either direction.
		{"SFA/1.16.0", "legacy", RuleSetDownloadLegacy},
		{"SFA/1.16.0", "detour", RuleSetDownloadLegacy},
		{"sing-box 1.12.0", "http", RuleSetDownloadHTTPClient},
		{"sing-box 1.12.0", "http_client", RuleSetDownloadHTTPClient},
		{"SFA/1.16.0", "nope", RuleSetDownloadHTTPClient},
		{"sing-box 1.12.0", "nope", RuleSetDownloadLegacy},
	}
	for _, tc := range cases {
		if got := ResolveRuleSetDownload(tc.query, tc.ua); got != tc.want {
			t.Errorf("Resolve(%q, %q)=%v, want %v", tc.query, tc.ua, got, tc.want)
		}
	}
}

func TestLegacyDocumentStaysOnDownloadDetour(t *testing.T) {
	links := []string{"trojan://pw@1.2.3.4:443?sni=a.com#n"}
	plain, err := Singbox(ParseLinks(links), "")
	if err != nil {
		t.Fatal(err)
	}
	withOpt, err := SingboxWithOptions(ParseLinks(links), "", ProfileLegacy, SingboxOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if plain != withOpt {
		t.Fatal("default options changed the legacy sing-box document")
	}
	rendered, _, err := RenderWithOptions(FormatSingbox, links, nil, "", "", "", RenderOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if rendered != plain {
		t.Fatal("RenderWithOptions default diverged from Singbox")
	}
	assertLegacyRuleSetDocument(t, plain)
}

func TestHTTPClientDocumentDropsFieldsRemovedIn116(t *testing.T) {
	links := []string{"trojan://pw@node.example.com:443?security=tls&sni=node.example.com#A"}
	out, err := SingboxWithOptions(ParseLinks(links), "", ProfileCNDirect, SingboxOptions{
		RuleSetDownload: RuleSetDownloadHTTPClient,
	})
	if err != nil {
		t.Fatal(err)
	}
	assertModernRuleSetDocument(t, out)
	doc := mustSingboxDoc(t, out)
	route := doc["route"].(map[string]any)
	for _, tag := range []string{"geosite-ads", "geosite-cn", "geoip-cn"} {
		set := ruleSetByTag(t, route, tag)
		client, _ := set["http_client"].(map[string]any)
		if client["detour"] != tagProxy {
			t.Fatalf("%s http_client = %#v, want detour %s", tag, set["http_client"], tagProxy)
		}
	}
}

func TestHTTPClientDocumentRewritesOverlayAndAIRuleSets(t *testing.T) {
	links := []string{"trojan://pw@1.2.3.4:443?sni=a.com#n", "trojan://pw@1.2.3.4:443?sni=b.com#ai"}
	proxies := ParseLinks(links)
	proxies[1].AI = true
	bundle := &routing.Bundle{Rules: []routing.PolicyRule{{
		ID: 7, Action: "proxy",
		Doc: routing.Document{Version: 1, Rules: []routing.Rule{{Geosite: []string{"google"}}}},
	}}}
	out, err := SingboxWithOptions(proxies, "", ProfileLegacy, SingboxOptions{
		RuleSetDownload: RuleSetDownloadHTTPClient,
		Overlay:         bundle,
	})
	if err != nil {
		t.Fatal(err)
	}
	assertModernRuleSetDocument(t, out)
	doc := mustSingboxDoc(t, out)
	route := doc["route"].(map[string]any)
	for _, tag := range []string{"geosite-ads", "qingzhou-ai", "qz-geosite-google"} {
		set := ruleSetByTag(t, route, tag)
		client, _ := set["http_client"].(map[string]any)
		if client["detour"] != tagProxy {
			t.Fatalf("%s dial = %#v", tag, set["http_client"])
		}
	}
}

func TestRuleSetDownloadPreservesExplicitDetour(t *testing.T) {
	tpl := `{
	  "route": {"rule_set": [
	    {"type":"remote","tag":"custom","format":"binary","url":"https://example.com/a.srs","download_detour":"direct"}
	  ]}
	}`
	links := []string{"trojan://pw@1.2.3.4:443?sni=a.com#n"}
	modern, err := SingboxWithOptions(ParseLinks(links), tpl, ProfileLegacy, SingboxOptions{RuleSetDownload: RuleSetDownloadHTTPClient})
	if err != nil {
		t.Fatal(err)
	}
	set := ruleSetByTag(t, mustSingboxDoc(t, modern)["route"].(map[string]any), "custom")
	client, _ := set["http_client"].(map[string]any)
	if client["detour"] != "direct" || set["download_detour"] != nil {
		t.Fatalf("modern custom set = %#v", set)
	}

	legacyTpl := `{
	  "route": {"rule_set": [
	    {"type":"remote","tag":"custom","format":"binary","url":"https://example.com/a.srs","http_client":{"detour":"direct"}}
	  ]},
	  "experimental": {"cache_file": {"enabled": true, "store_dns": true}}
	}`
	legacy, err := SingboxWithOptions(ParseLinks(links), legacyTpl, ProfileLegacy, SingboxOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(legacy, "http_client") || strings.Contains(legacy, "store_dns") {
		t.Fatalf("legacy document still has 1.14-only fields:\n%s", legacy)
	}
	set = ruleSetByTag(t, mustSingboxDoc(t, legacy)["route"].(map[string]any), "custom")
	if set["download_detour"] != "direct" {
		t.Fatalf("legacy custom set = %#v", set)
	}
	cache := mustSingboxDoc(t, legacy)["experimental"].(map[string]any)["cache_file"].(map[string]any)
	if cache["store_rdrc"] != true {
		t.Fatalf("store_dns was not folded back to store_rdrc: %#v", cache)
	}
}

func TestRenderWithOptionsHonorsRuleSetDownload(t *testing.T) {
	links := []string{"trojan://pw@1.2.3.4:443?sni=a.com#n"}
	body, _, err := RenderWithOptions(FormatSingbox, links, nil, "", "", "", RenderOptions{
		SingboxRuleSetDownload: RuleSetDownloadHTTPClient,
	})
	if err != nil {
		t.Fatal(err)
	}
	assertModernRuleSetDocument(t, body)
	legacy, _, err := RenderWithOptions(FormatSingbox, links, nil, "", "", "", RenderOptions{
		SingboxRuleSetDownload: RuleSetDownloadLegacy,
	})
	if err != nil {
		t.Fatal(err)
	}
	assertLegacyRuleSetDocument(t, legacy)
}

func assertLegacyRuleSetDocument(t *testing.T, body string) {
	t.Helper()
	if !strings.Contains(body, `"download_detour": "proxy"`) {
		t.Fatal("legacy document lost download_detour")
	}
	if strings.Contains(body, "http_client") || strings.Contains(body, "store_dns") {
		t.Fatalf("legacy document gained 1.14-only fields:\n%s", body)
	}
	if !strings.Contains(body, `"independent_cache": true`) || !strings.Contains(body, `"store_rdrc": true`) {
		t.Fatalf("legacy cache fields changed:\n%s", body)
	}
}

func assertModernRuleSetDocument(t *testing.T, body string) {
	t.Helper()
	if strings.Contains(body, "download_detour") {
		t.Fatalf("1.16-removed download_detour still present:\n%s", body)
	}
	if strings.Contains(body, "independent_cache") || strings.Contains(body, "store_rdrc") {
		t.Fatalf("1.16-removed cache fields still present:\n%s", body)
	}
	if !strings.Contains(body, `"store_dns": true`) {
		t.Fatalf("store_rdrc was not replaced with store_dns:\n%s", body)
	}
	if !strings.Contains(body, `"http_client"`) {
		t.Fatal("remote rule-set has no http_client")
	}
}

func mustSingboxDoc(t *testing.T, body string) map[string]any {
	t.Helper()
	var doc map[string]any
	if err := json.Unmarshal([]byte(body), &doc); err != nil {
		t.Fatal(err)
	}
	return doc
}

func ruleSetByTag(t *testing.T, route map[string]any, tag string) map[string]any {
	t.Helper()
	for _, set := range mapSlice(route["rule_set"]) {
		if set["tag"] == tag {
			return set
		}
	}
	t.Fatalf("rule-set %s missing: %#v", tag, route["rule_set"])
	return nil
}
