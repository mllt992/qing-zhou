package routing

import (
	"strings"
	"testing"
)

func TestHostedRuleSetOmitsDownloadDetour(t *testing.T) {
	b := &Bundle{Rules: []PolicyRule{{
		ID: 4, SetID: 9, Action: "direct", EntryCount: 600, ByteSize: 8000,
	}}}
	out := b.Compile(Target{ClashProxy: "PROXY", AssetBase: "https://panel.example/sub/tok/rules"})
	if len(out.SingboxSets) != 1 {
		t.Fatalf("sets %+v", out.SingboxSets)
	}
	set := out.SingboxSets[0]
	if _, ok := set["download_detour"]; ok {
		t.Fatal("panel-hosted rule set emitted download_detour")
	}
	if set["url"] != "https://panel.example/sub/tok/rules/9.json" || set["format"] != "source" {
		t.Fatalf("set %+v", set)
	}
	if len(out.Clash) != 1 || !strings.HasPrefix(out.Clash[0], "RULE-SET,qz-rs-9,") {
		t.Fatalf("clash %+v", out.Clash)
	}
	if len(out.Surge) != 1 || !strings.Contains(out.Surge[0], "/9.list") {
		t.Fatalf("surge %+v", out.Surge)
	}
}

func TestOpaqueSRSIsSingboxOnly(t *testing.T) {
	b := &Bundle{Rules: []PolicyRule{{
		ID: 1, SetID: 2, Action: "block", Opaque: true, RawFormat: "singbox-srs",
	}}}
	out := b.Compile(Target{ClashProxy: "PROXY", AssetBase: "https://panel.example/sub/tok/rules"})
	if out.SingboxSets[0]["format"] != "binary" || out.SingboxSets[0]["url"] != "https://panel.example/sub/tok/rules/2.srs" {
		t.Fatalf("set %+v", out.SingboxSets)
	}
	if _, ok := out.SingboxSets[0]["download_detour"]; ok {
		t.Fatal("opaque set emitted download_detour")
	}
	if len(out.Clash) != 0 || len(out.ClashNotes) == 0 || len(out.Surge) != 0 || len(out.SurgeNotes) == 0 {
		t.Fatalf("clash/surge %+v %+v %+v %+v", out.Clash, out.ClashNotes, out.Surge, out.SurgeNotes)
	}
}

func TestSurgeSkipsGeosite(t *testing.T) {
	b := &Bundle{Rules: []PolicyRule{{
		ID: 1, Action: "proxy",
		Doc: Document{Version: 1, Rules: []Rule{{Geosite: []string{"netflix"}, DomainSuffix: []string{"ok.example"}}}},
	}}}
	out := b.Compile(Target{ClashProxy: "PROXY"})
	if len(out.Surge) != 1 || out.Surge[0] != "DOMAIN-SUFFIX,ok.example,PROXY" {
		t.Fatalf("surge %+v", out.Surge)
	}
	if len(out.SurgeNotes) != 1 || !strings.Contains(out.SurgeNotes[0], "geosite") {
		t.Fatalf("notes %+v", out.SurgeNotes)
	}
}
