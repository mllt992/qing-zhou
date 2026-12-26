package subconv

import (
	"strings"
	"testing"

	"qingzhou/internal/routing"
)

func TestRoutingTraceUsesActualOrderAndClientOnlyUncertainty(t *testing.T) {
	template := `{"route":{"final":"proxy","rules":[{"action":"sniff"},{"action":"hijack-dns","protocol":"dns"},{"domain_suffix":"blocked.test","action":"reject"},{"ip_is_private":true,"outbound":"direct"}]}}`
	bundle := &routing.Bundle{Rules: []routing.PolicyRule{
		{ID: 1, Name: "locked", Tier: "admin_locked", Action: "block", Doc: routing.Document{Rules: []routing.Rule{{DomainSuffix: []string{"locked.test"}}}}},
		{ID: 2, Name: "user", Tier: "user", Action: "direct", Doc: routing.Document{Rules: []routing.Rule{{Domain: []string{"docs.locked.test", "www.test"}}}}},
		{ID: 3, Name: "optional", Tier: "admin_optional", Action: "proxy", Doc: routing.Document{Rules: []routing.Rule{{IPCIDR: []string{"203.0.113.0/24"}}}}},
		{ID: 4, Name: "early", Tier: "admin_locked", Action: "proxy", BeforeBlock: true, Doc: routing.Document{Rules: []routing.Rule{{Domain: []string{"pass.blocked.test"}}}}},
	}}
	for _, tc := range []struct {
		domain, ip, tier, action, outbound string
		id                                 int64
	}{
		{"PASS.BLOCKED.TEST.", "192.0.2.1", "admin_locked", "route", "proxy", 4},
		{"ads.blocked.test", "192.0.2.1", "template", "reject", "", 0},
		{"docs.locked.test", "192.0.2.1", "admin_locked", "reject", "", 1},
		{"www.test", "203.0.113.8", "user", "route", "direct", 2},
		{"", "203.0.113.8", "admin_optional", "route", "proxy", 3},
		{"", "fd00::1", "template", "route", "direct", 0},
		{"", "192.0.2.1", "template", "route", "proxy", 0},
	} {
		got, err := TraceSingbox(template, ProfileLegacy, bundle, false, TraceInput{Domain: tc.domain, IP: tc.ip, Port: 443})
		if err != nil || got.PolicyID != tc.id || got.Tier != tc.tier || got.Action != tc.action || got.Outbound != tc.outbound || len(got.Unresolved) != 0 || got.Reason == "" {
			t.Fatalf("%+v -> %+v, %v", tc, got, err)
		}
	}
	got, err := TraceSingbox("", ProfileCNDirect, bundle, false, TraceInput{Domain: "www.test", IP: "192.0.2.1"})
	if err != nil || got.PolicyID != 2 || len(got.Unresolved) != 1 || !strings.Contains(got.Unresolved[0], "geosite-ads") {
		t.Fatal(got, err)
	}
	got, err = TraceSingbox(template, ProfileProxyAll, bundle, false, TraceInput{Domain: "pass.blocked.test"})
	if err != nil || got.Tier != "template" || got.Action != "reject" {
		t.Fatal(got, err)
	}
}

func TestRoutingTraceLogicalRangesAndValidation(t *testing.T) {
	template := `{"route":{"final":"proxy","rule_set":[{"type":"inline","tag":"ports","rules":[{"port_range":"8000:9000"}]}],"rules":[{"type":"logical","mode":"and","rules":[{"network":"udp"},{"rule_set":"ports"},{"domain_regex":"^chat[0-9]"}],"outbound":"direct"},{"domain_keyword":"news","invert":true,"action":"reject"}]}}`
	got, err := TraceSingbox(template, ProfileLegacy, nil, false, TraceInput{Domain: "chat1.test", Network: "udp", Port: 8100})
	if err != nil || got.Outbound != "direct" || !strings.Contains(got.Reason, "8000:9000") {
		t.Fatal(got, err)
	}
	got, err = TraceSingbox(template, ProfileLegacy, nil, false, TraceInput{Domain: "chat1.test", Network: "tcp", Port: 8100})
	if err != nil || got.Action != "reject" {
		t.Fatal(got, err)
	}
	for _, bad := range []TraceInput{{}, {Domain: "https://example.org"}, {IP: "invalid"}, {Port: 65536}, {Port: -2}, {Port: 1, Network: "other"}} {
		if _, err := TraceSingbox(template, ProfileLegacy, nil, false, bad); err == nil {
			t.Fatalf("accepted %+v", bad)
		}
	}
}
