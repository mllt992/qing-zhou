package routing

import (
	"encoding/json"
	"fmt"
	"strings"
)

func parseSingbox(text string, res *ParseResult) {
	var raw any
	if err := json.Unmarshal([]byte(text), &raw); err != nil {
		res.Rejected = true
		res.RejectReason = "无法识别文件格式，请手动选择"
		res.Issues = append(res.Issues, Issue{Field: "content", Code: "format", Message: res.RejectReason})
		return
	}
	list := singboxRuleList(raw)
	if list == nil {
		res.Rejected = true
		res.RejectReason = "无法识别文件格式，请手动选择"
		res.Issues = append(res.Issues, Issue{Field: "content", Code: "format", Message: res.RejectReason})
		return
	}
	c := &collector{res: res, seen: map[string]bool{}}
	clientOnly := 0
	for i, item := range list {
		rule, skipped, client := convertSingboxRule(item)
		clientOnly += client
		if rule == nil {
			rawText := ""
			if b, err := json.Marshal(item); err == nil {
				rawText = string(b)
			}
			msg := "暂不支持的规则类型"
			code := "unsupported_type"
			if skipped != "" {
				msg = skipped
			}
			c.skip(i+1, msg, code, rawText)
			continue
		}
		c.addRule(i+1, *rule, "")
	}
	if clientOnly > 0 {
		res.Warnings = append(res.Warnings, Warning{
			Code:    "client_only",
			Message: fmt.Sprintf("%d 条规则只在桌面或 Android 客户端生效，当前版本已跳过", clientOnly),
		})
	}
	res.held = c.rules
}

func singboxRuleList(raw any) []any {
	switch v := raw.(type) {
	case []any:
		return v
	case map[string]any:
		if rules, ok := v["rules"].([]any); ok {
			return rules
		}
	}
	return nil
}

// convertSingboxRule returns a normalized rule. The string is a skip reason
// when the rule is dropped. client counts process/package fields that were ignored.
func convertSingboxRule(raw any) (*Rule, string, int) {
	m, ok := raw.(map[string]any)
	if !ok {
		return nil, "暂不支持的规则类型", 0
	}
	if strings.EqualFold(fmtString(m["type"]), "logical") {
		mode := strings.ToLower(fmtString(m["mode"]))
		if mode != "and" && mode != "or" {
			return nil, "暂不支持的规则类型 logical", 0
		}
		childrenRaw, _ := m["rules"].([]any)
		if len(childrenRaw) == 0 {
			return nil, "这条规则没有可识别的匹配条件", 0
		}
		var children []Rule
		client := 0
		for _, child := range childrenRaw {
			cr, _, n := convertSingboxRule(child)
			client += n
			if cr == nil || cr.leafCount() == 0 {
				return nil, "逻辑规则里有无法识别的条件", client
			}
			children = append(children, *cr)
		}
		return &Rule{Type: "logical", Mode: mode, Invert: fmtBool(m["invert"]), Rules: children}, "", client
	}
	rule := Rule{}
	client := 0
	recognized := false
	for key, val := range m {
		switch key {
		case "domain":
			rule.Domain = append(rule.Domain, asStrings(val)...)
			recognized = true
		case "domain_suffix":
			rule.DomainSuffix = append(rule.DomainSuffix, asStrings(val)...)
			recognized = true
		case "domain_keyword":
			rule.DomainKeyword = append(rule.DomainKeyword, asStrings(val)...)
			recognized = true
		case "domain_regex":
			rule.DomainRegex = append(rule.DomainRegex, asStrings(val)...)
			recognized = true
		case "ip_cidr":
			rule.IPCIDR = append(rule.IPCIDR, asStrings(val)...)
			recognized = true
		case "geosite":
			rule.Geosite = append(rule.Geosite, asStrings(val)...)
			recognized = true
		case "geoip":
			rule.GeoIP = append(rule.GeoIP, asStrings(val)...)
			recognized = true
		case "port":
			rule.Port = append(rule.Port, asInts(val)...)
			recognized = true
		case "port_range":
			rule.PortRange = append(rule.PortRange, asStrings(val)...)
			recognized = true
		case "network":
			rule.Network = append(rule.Network, asStrings(val)...)
			recognized = true
		case "process_name", "process_path", "package_name":
			client += len(asStrings(val))
			if client == 0 {
				client++
			}
		case "outbound", "action", "invert", "method", "rule_set", "type", "mode", "rules", "source_ip_cidr":
			// Action belongs to the policy, not the rule set.
		default:
			// Unknown headless fields are ignored for this phase.
		}
	}
	if !recognized {
		if client > 0 {
			return nil, "暂不支持的规则类型 PROCESS-NAME", client
		}
		return nil, "暂不支持的规则类型", 0
	}
	normalized, ok := normalizeRule(rule)
	if !ok || normalized.leafCount() == 0 {
		return nil, "这条规则没有可识别的匹配条件", client
	}
	return &normalized, "", client
}

func normalizeRule(rule Rule) (Rule, bool) {
	out := Rule{}
	ok := true
	keep := func(kind string, values []string, apply func(string)) {
		for _, value := range values {
			norm, err := normalizeValue(kind, value)
			if err != nil {
				ok = false
				continue
			}
			apply(norm)
		}
	}
	keep("domain", rule.Domain, func(v string) { out.Domain = append(out.Domain, v) })
	keep("domain_suffix", rule.DomainSuffix, func(v string) { out.DomainSuffix = append(out.DomainSuffix, v) })
	keep("domain_keyword", rule.DomainKeyword, func(v string) { out.DomainKeyword = append(out.DomainKeyword, v) })
	keep("domain_regex", rule.DomainRegex, func(v string) { out.DomainRegex = append(out.DomainRegex, v) })
	keep("ip_cidr", rule.IPCIDR, func(v string) { out.IPCIDR = append(out.IPCIDR, v) })
	keep("geosite", rule.Geosite, func(v string) { out.Geosite = append(out.Geosite, v) })
	keep("geoip", rule.GeoIP, func(v string) { out.GeoIP = append(out.GeoIP, v) })
	keep("port_range", rule.PortRange, func(v string) { out.PortRange = append(out.PortRange, v) })
	keep("network", rule.Network, func(v string) { out.Network = append(out.Network, v) })
	for _, port := range rule.Port {
		norm, err := normalizeValue("port", fmt.Sprintf("%d", port))
		if err != nil {
			ok = false
			continue
		}
		n, _ := parsePort(norm)
		out.Port = append(out.Port, n)
	}
	if !ok && out.leafCount() == 0 {
		return Rule{}, false
	}
	return out, true
}

func asStrings(v any) []string {
	switch t := v.(type) {
	case string:
		if strings.TrimSpace(t) == "" {
			return nil
		}
		return []string{t}
	case []any:
		out := make([]string, 0, len(t))
		for _, item := range t {
			if s, ok := item.(string); ok && strings.TrimSpace(s) != "" {
				out = append(out, s)
			}
		}
		return out
	default:
		return nil
	}
}

func asInts(v any) []int {
	switch t := v.(type) {
	case float64:
		return []int{int(t)}
	case int:
		return []int{t}
	case []any:
		out := make([]int, 0, len(t))
		for _, item := range t {
			switch n := item.(type) {
			case float64:
				out = append(out, int(n))
			case string:
				if p, ok := parsePort(n); ok {
					out = append(out, p)
				}
			}
		}
		return out
	case string:
		if strings.Contains(t, ":") || strings.Contains(t, "-") {
			return nil
		}
		if p, ok := parsePort(t); ok {
			return []int{p}
		}
	}
	return nil
}

func fmtString(v any) string {
	s, _ := v.(string)
	return s
}

func fmtBool(v any) bool {
	b, _ := v.(bool)
	return b
}
