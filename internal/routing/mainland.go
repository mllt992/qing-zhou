package routing

import "strings"

// NeedsMainlandDNS reports whether a direct rule matches mainland China.
// The subscription should then use the same domestic resolvers as cn-direct,
// without adding a second copy of the profile's CN rules.
func (b *Bundle) NeedsMainlandDNS() bool {
	if b == nil {
		return false
	}
	for _, rule := range b.Rules {
		if normalizeAction(rule.Action) != "direct" {
			continue
		}
		if rule.Mainland || DocumentHasMainland(rule.Doc) {
			return true
		}
	}
	return false
}

// DocumentHasMainland reports a geosite or geoip matcher for cn.
func DocumentHasMainland(doc Document) bool {
	for _, rule := range doc.Rules {
		if ruleHasMainland(rule) {
			return true
		}
	}
	return false
}

func ruleHasMainland(rule Rule) bool {
	if rule.Type == "logical" {
		for _, child := range rule.Rules {
			if ruleHasMainland(child) {
				return true
			}
		}
		return false
	}
	for _, value := range append(append([]string{}, rule.Geosite...), rule.GeoIP...) {
		if strings.EqualFold(strings.TrimSpace(value), "cn") {
			return true
		}
	}
	return false
}
