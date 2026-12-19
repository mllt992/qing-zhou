package subconv

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"qingzhou/internal/routing"
)

func TestOrderedSystemStrategyRender(t *testing.T) {
	links := []string{"trojan://fixture@198.51.100.42:443?sni=node.example.test#fixture"}
	entry := func(id int64, action string, match routing.Rule) routing.PolicyRule {
		return routing.PolicyRule{ID: id, Action: action, Doc: routing.Document{Version: 1, Rules: []routing.Rule{match}}}
	}
	suffix := routing.Rule{DomainSuffix: []string{"strategy.example.test"}}
	exact := routing.Rule{Domain: []string{"x.strategy.example.test"}}
	bundle := &routing.Bundle{Rules: []routing.PolicyRule{
		entry(101, "direct", suffix),
		entry(101, "proxy", exact),
		entry(101, "block", exact),
		entry(101, "block", routing.Rule{GeoIP: []string{"cn"}}),
	}}
	render := func(format string, profile RoutingProfile, overlay *routing.Bundle) string {
		t.Helper()
		body, _, err := RenderWithOptions(format, links, nil, "", "", "", RenderOptions{Profile: profile, Overlay: overlay})
		if err != nil {
			t.Fatal(err)
		}
		return body
	}
	reverse := &routing.Bundle{Rules: []routing.PolicyRule{bundle.Rules[2], bundle.Rules[1], bundle.Rules[0], bundle.Rules[3]}}
	for _, format := range []string{FormatClash, FormatSurge, FormatSingbox, FormatBase64} {
		t.Run(format, func(t *testing.T) {
			if render(format, ProfileProxyAll, nil) != render(format, ProfileProxyAll, bundle) {
				t.Fatal("proxy-all must ignore every strategy action")
			}
			body := render(format, ProfileLegacy, bundle)
			reversed := render(format, ProfileLegacy, reverse)
			switch format {
			case FormatBase64:
				if body != render(format, ProfileLegacy, nil) {
					t.Fatal("node-only format must not encode the strategy")
				}
			case FormatClash, FormatSurge:
				proxy := "DOMAIN,x.strategy.example.test," + grpSelectClash
				actions := []string{"DOMAIN-SUFFIX,strategy.example.test,DIRECT", proxy, "DOMAIN,x.strategy.example.test,REJECT", "GEOIP,cn,REJECT"}
				assertStrategyOrder(t, body, actions)
				assertStrategyOrder(t, reversed, []string{actions[2], actions[1], actions[0], actions[3]})
			case FormatSingbox:
				read := func(raw string) []string {
					t.Helper()
					var doc struct {
						Route struct {
							Rules []struct {
								Domain   []string `json:"domain"`
								Suffix   []string `json:"domain_suffix"`
								Set      any      `json:"rule_set"`
								Action   string   `json:"action"`
								Outbound string   `json:"outbound"`
							} `json:"rules"`
							Sets []struct{ Tag, URL string } `json:"rule_set"`
						} `json:"route"`
					}
					if err := json.Unmarshal([]byte(raw), &doc); err != nil {
						t.Fatal(err)
					}
					foundProvider := false
					for _, item := range doc.Route.Sets {
						if item.Tag == "qz-geoip-cn" && item.URL == routing.RuleSetURL("geoip", "cn") {
							foundProvider = true
						}
					}
					if !foundProvider {
						t.Fatal("geoip must use the already-supported GeoIP rule-set resource")
					}
					var got []string
					for _, item := range doc.Route.Rules {
						switch {
						case len(item.Suffix) == 1 && item.Suffix[0] == "strategy.example.test":
							got = append(got, "suffix:"+item.Action+":"+item.Outbound)
						case len(item.Domain) == 1 && item.Domain[0] == "x.strategy.example.test":
							got = append(got, "domain:"+item.Action+":"+item.Outbound)
						case item.Set == "qz-geoip-cn":
							got = append(got, "geoip:"+item.Action+":"+item.Outbound)
						}
					}
					return got
				}
				want := []string{"suffix:route:direct", "domain:route:proxy", "domain:reject:", "geoip:reject:"}
				if got := read(body); !reflect.DeepEqual(got, want) {
					t.Fatalf("emitted ordered rows = %v; want %v", got, want)
				}
				if got := read(reversed); !reflect.DeepEqual(got, []string{want[2], want[1], want[0], want[3]}) {
					t.Fatalf("reordered rows = %v", got)
				}
			}
		})
	}
}

func assertStrategyOrder(t *testing.T, body string, lines []string) {
	t.Helper()
	prev := -1
	for _, line := range lines {
		at := strings.Index(body, line)
		if at <= prev {
			t.Fatalf("missing or reordered %q among %v\n%s", line, lines, body)
		}
		prev = at
	}
}
