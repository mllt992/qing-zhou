package routing

import (
	"strings"
	"testing"
)

func TestParsePlainClashAndSingbox(t *testing.T) {
	res := Parse("Example.COM.\n# comment\n10.0.0.0/8\n10.0.0.0/8\na.com\nb.com\nc.com\nnot a domain\n", "")
	if res.Rejected {
		t.Fatalf("rejected: %s %+v", res.RejectReason, res.Issues)
	}
	if res.Stats.Accepted != 5 || res.Stats.Duplicates != 1 || res.Stats.Skipped != 1 {
		t.Fatalf("stats %+v", res.Stats)
	}
	if res.Document.Rules[0].DomainSuffix[0] != "example.com" {
		t.Fatalf("domain %v", res.Document.Rules[0])
	}
	if res.Document.Rules[1].IPCIDR[0] != "10.0.0.0/8" {
		t.Fatalf("cidr %v", res.Document.Rules[1])
	}

	clash := Parse("DOMAIN-SUFFIX,OpenAI.com,DIRECT\nIP-CIDR,91.108.4.0/22,PROXY,no-resolve\nDOMAIN,a.com\nDOMAIN,b.com\nDOMAIN,c.com\nDOMAIN,d.com\nPROCESS-NAME,Telegram.exe\n", "clash")
	if clash.Rejected || clash.Stats.Accepted != 6 || clash.Stats.IgnoredPolicy != 2 || clash.Stats.Skipped != 1 {
		t.Fatalf("clash %+v rejected %v %s", clash.Stats, clash.Rejected, clash.RejectReason)
	}
	if clash.Document.Rules[0].DomainSuffix[0] != "openai.com" {
		t.Fatalf("clash domain %+v", clash.Document)
	}

	raw := `{"version":2,"rules":[{"domain_suffix":["Example.com"]},{"geosite":["Google"]},{"port":[25,80]}]}`
	sb := Parse(raw, "singbox-source")
	if sb.Rejected || sb.Document.EntryCount() != 4 {
		t.Fatalf("singbox rejected=%v count=%d reason=%s issues=%+v", sb.Rejected, sb.Document.EntryCount(), sb.RejectReason, sb.Issues)
	}
	if sb.Document.Rules[1].Geosite[0] != "google" {
		t.Fatalf("geosite %+v", sb.Document.Rules[1])
	}
}

func TestParseRejectsMostlyInvalidAndLongRegex(t *testing.T) {
	bad := Parse("ok.com\nnot valid\nalso bad\n@@@\n", "")
	if !bad.Rejected || !strings.Contains(bad.RejectReason, "无法识别") {
		t.Fatalf("want ratio reject, got %+v %s", bad.Stats, bad.RejectReason)
	}
	re := Parse("DOMAIN-REGEX,"+strings.Repeat("a", 257), "clash")
	if !re.Rejected {
		t.Fatal("long regex accepted")
	}
	found := false
	for _, issue := range re.Issues {
		if issue.Code == "regex_too_long" || strings.Contains(issue.Message, "256") {
			found = true
		}
	}
	if !found {
		t.Fatalf("issues %+v", re.Issues)
	}
}

func TestParseRoundTripAndIDN(t *testing.T) {
	res := Parse("中国.cn\nDST-PORT,80\nNETWORK,TCP\n", "clash")
	if res.Rejected {
		t.Fatal(res.RejectReason, res.Issues)
	}
	again := Parse(FormatText(res.Document), "clash")
	if again.Rejected || again.Document.EntryCount() != res.Document.EntryCount() {
		t.Fatalf("round trip %+v %s", again.Stats, again.RejectReason)
	}
	if !strings.HasPrefix(again.Document.Rules[0].DomainSuffix[0], "xn--") {
		t.Fatalf("idn %v", again.Document.Rules[0])
	}
}

func TestCompileUsesActionAndRuleSet(t *testing.T) {
	doc := Document{Version: 1, Rules: []Rule{
		{DomainSuffix: []string{"openai.com"}},
		{Geosite: []string{"google"}},
		{IPCIDR: []string{"91.108.4.0/22"}},
	}}
	bundle := &Bundle{Rules: []PolicyRule{{ID: 7, Action: "direct", Doc: doc}}}
	out := bundle.Compile(Target{ClashProxy: "PROXY", HasAI: false})
	joined := strings.Join(out.Clash, "\n")
	if !strings.Contains(joined, "DOMAIN-SUFFIX,openai.com,DIRECT") {
		t.Fatalf("clash %s", joined)
	}
	if !strings.Contains(joined, "GEOSITE,google,DIRECT") || !strings.Contains(joined, "IP-CIDR,91.108.4.0/22,DIRECT,no-resolve") {
		t.Fatalf("clash geo/ip %s", joined)
	}
	var sawRoute, sawGeositeField bool
	for _, rule := range out.SingboxRules {
		if rule["action"] == "route" && rule["outbound"] == SingboxDirectTag {
			sawRoute = true
		}
		if _, ok := rule["geosite"]; ok {
			sawGeositeField = true
		}
		if _, ok := rule["geoip"]; ok {
			sawGeositeField = true
		}
	}
	if !sawRoute || sawGeositeField {
		t.Fatalf("singbox rules %#v", out.SingboxRules)
	}
	found := false
	for _, set := range out.SingboxSets {
		if set["tag"] == "qz-geosite-google" && set["type"] == "remote" && set["download_detour"] == SingboxProxyTag {
			if set["url"] != RuleSetURL("geosite", "google") {
				t.Fatalf("url %v", set["url"])
			}
			found = true
		}
	}
	if !found {
		t.Fatalf("sets %#v", out.SingboxSets)
	}

	ai := (&Bundle{Rules: []PolicyRule{{ID: 1, Action: "ai", Doc: doc}}}).Compile(Target{HasAI: false, ClashProxy: "P", ClashAI: "AI"})
	if len(ai.Clash) != 0 || len(ai.SingboxRules) != 0 {
		t.Fatal("ai rule emitted without ai nodes")
	}
	blocked := (&Bundle{Rules: []PolicyRule{{ID: 3, Action: "block", Doc: Document{Version: 1, Rules: []Rule{{Domain: []string{"ads.example"}}}}}}}).Compile(Target{ClashProxy: "P"})
	if len(blocked.SingboxRules) != 1 || blocked.SingboxRules[0]["action"] != "reject" {
		t.Fatalf("block %#v", blocked.SingboxRules)
	}
	if _, ok := blocked.SingboxRules[0]["outbound"]; ok {
		t.Fatal("reject should not set outbound")
	}
}

func TestPresetsOmitCNDirect(t *testing.T) {
	if !strings.Contains(BuiltinDirectNote, "大陆直连") {
		t.Fatal(BuiltinDirectNote)
	}
	for _, preset := range Presets() {
		if preset.Key == "cn" || strings.Contains(preset.Name, "大陆直连") {
			t.Fatalf("cn direct duplicated as preset %s", preset.Key)
		}
		if _, ok := PresetByKey(preset.Key); !ok {
			t.Fatal(preset.Key)
		}
		out := (&Bundle{Rules: []PolicyRule{{ID: 1, Action: preset.DefaultAction, Doc: preset.Document}}}).Compile(Target{ClashProxy: "P", HasAI: true, ClashAI: "AI"})
		for _, rule := range out.SingboxRules {
			if _, ok := rule["geosite"]; ok {
				t.Fatalf("%s emitted geosite field", preset.Key)
			}
		}
	}
	if _, ok := PresetByKey("cn-direct"); ok {
		t.Fatal("cn-direct preset exists")
	}
}

func TestEmptyBundle(t *testing.T) {
	if !(&Bundle{}).Empty() || !((*Bundle)(nil)).Empty() {
		t.Fatal("empty")
	}
	out := (&Bundle{}).Compile(Target{ClashProxy: "P"})
	if len(out.Clash) != 0 || len(out.SingboxRules) != 0 {
		t.Fatal("empty compile")
	}
}
