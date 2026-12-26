package subconv

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/netip"
	"regexp"
	"strconv"
	"strings"

	"golang.org/x/net/idna"
	"qingzhou/internal/routing"
)

// TraceInput describes an ordinary outbound connection. No DNS request,
// socket, or remote rule-set fetch is performed when testing it.
type TraceInput struct {
	Domain  string `json:"domain"`
	IP      string `json:"ip"`
	Port    int    `json:"port"`
	Network string `json:"network"`
}

type TraceResult struct {
	Audience    *routing.Audience `json:"audience,omitempty"`
	Rule        int               `json:"rule"`
	Tier        string            `json:"tier"`
	PolicyID    int64             `json:"policy_id,omitempty"`
	Name        string            `json:"name"`
	BeforeBlock bool              `json:"before_block,omitempty"`
	Action      string            `json:"action"`
	Outbound    string            `json:"outbound,omitempty"`
	Reason      string            `json:"reason"`
	Unresolved  []string          `json:"unresolved"`
}

type traceSource struct {
	audience   *routing.Audience
	id         int64
	name, tier string
	before     bool
}

type simulator struct {
	TraceInput
	ip     netip.Addr
	sets   map[string][]map[string]any
	budget int
}

func newSimulator(in TraceInput) (*simulator, error) {
	s := &simulator{TraceInput: in, sets: map[string][]map[string]any{}, budget: 100000}
	s.Domain = strings.TrimSuffix(strings.TrimSpace(s.Domain), ".")
	s.IP = strings.TrimSpace(s.IP)
	if s.Port < 0 || s.Port > 65535 || (s.Port == 0 && s.Domain == "" && s.IP == "") {
		return nil, errors.New("请填写域名、IP 或 1 至 65535 的端口")
	}
	if s.Network == "" {
		s.Network = "tcp"
	}
	if s.Network != "tcp" && s.Network != "udp" {
		return nil, errors.New("请选择 TCP 或 UDP")
	}
	if s.Domain != "" {
		host, err := idna.Lookup.ToASCII(s.Domain)
		_, ipErr := netip.ParseAddr(host)
		if err != nil || ipErr == nil || len(host) > 253 || strings.Contains(host, "..") || strings.HasPrefix(host, ".") {
			return nil, errors.New("请填写有效域名，不含协议或路径")
		}
		s.Domain = strings.ToLower(host)
	}
	if s.IP != "" {
		ip, err := netip.ParseAddr(s.IP)
		if err != nil || ip.Zone() != "" {
			return nil, errors.New("请输入有效的 IPv4 或 IPv6 地址")
		}
		s.ip = ip.Unmap()
	}
	return s, nil
}

// TraceSingbox uses the subscription compiler and template insertion points,
// annotating only the local document. Use three-valued matching so a client-
// only set cannot silently turn an estimate into a definite result.
func TraceSingbox(template string, profile RoutingProfile, bundle *routing.Bundle, hasAI bool, input TraceInput) (*TraceResult, error) {
	s, err := newSimulator(input)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(template) == "" {
		template = DefaultSingboxTemplate
	}
	doc := map[string]any{}
	if json.Unmarshal([]byte(template), &doc) != nil || doc == nil {
		return nil, errors.New("订阅模板无法解析")
	}
	if bundle != nil && profile != ProfileProxyAll {
		applySingboxOverlay(doc, bundle, hasAI, func(policy routing.PolicyRule, rules []map[string]any) {
			for _, r := range rules {
				r["_source"] = traceSource{audience: policy.Audience, id: policy.ID, name: policy.Name, tier: policy.Tier, before: policy.BeforeBlock}
			}
		})
	}
	if profile != ProfileLegacy {
		applySingboxRoutingProfile(doc, profile)
	}
	if hasAI {
		injectSingboxAIRoute(doc)
	}
	route, _ := doc["route"].(map[string]any)
	for _, set := range mapSlice(route["rule_set"]) {
		if tag, _ := set["tag"].(string); tag != "" && (set["type"] == "inline" || set["type"] == nil) {
			s.sets[tag] = mapSlice(set["rules"])
		}
	}
	final, _ := route["final"].(string)
	if final == "" {
		final = tagProxy
	}
	out := &TraceResult{Tier: "template", Name: "模板默认出站", Action: "route", Outbound: final, Reason: "没有匹配到可判定的分流规则", Unresolved: []string{}}
	for i, rule := range mapSlice(route["rules"]) {
		action, _ := rule["action"].(string)
		if action == "sniff" || action == "hijack-dns" || action == "route-options" {
			continue
		}
		if action == "" {
			action = "route"
		}
		v := s.match(rule, 0)
		if v.state == miss {
			continue
		}
		source, ok := rule["_source"].(traceSource)
		if !ok {
			source = traceSource{name: "订阅模板", tier: "template"}
		}
		if action != "route" && action != "reject" {
			v = uncertain("客户端专用动作")
		}
		if v.state == unknown {
			if len(out.Unresolved) < 6 {
				out.Unresolved = append(out.Unresolved, fmt.Sprintf("第 %d 条 %s · %s", i+1, source.name, v.reason))
			}
			continue
		}
		out.Rule = i + 1
		out.Audience = source.audience
		out.PolicyID, out.Name, out.Tier, out.BeforeBlock = source.id, source.name, source.tier, source.before
		out.Action, out.Reason = action, v.reason
		out.Outbound, _ = rule["outbound"].(string)
		break
	}
	return out, nil
}

type traceVerdict struct {
	state  int
	reason string
}

const (
	miss = iota
	hit
	unknown
)

func uncertain(reason string) traceVerdict { return traceVerdict{unknown, reason} }

// Alternatives short-circuit a known match. Conjunctions short-circuit a
// known miss. Any other unknown remains explicitly indeterminate.
func combineTrace(all bool, values []traceVerdict) traceVerdict {
	var pending traceVerdict
	var reasons []string
	for _, v := range values {
		if v.state == unknown {
			pending = v
			continue
		}
		if (all && v.state == miss) || (!all && v.state == hit) {
			return v
		}
		if all && v.reason != "" {
			reasons = append(reasons, v.reason)
		}
	}
	if pending.state == unknown {
		return pending
	}
	if !all {
		return traceVerdict{}
	}
	if len(reasons) == 0 {
		return traceVerdict{hit, "无额外匹配条件"}
	}
	return traceVerdict{hit, strings.Join(reasons, "，")}
}

func (s *simulator) match(r map[string]any, depth int) traceVerdict {
	s.budget--
	if depth > 16 || s.budget < 0 {
		return uncertain("规则过深或计算量超出限制")
	}
	var v traceVerdict
	if r["type"] == "logical" {
		if r["mode"] != "and" && r["mode"] != "or" {
			return uncertain("无法判断逻辑组合")
		}
		v = s.matchList(mapSlice(r["rules"]), r["mode"] == "and", depth+1)
	} else {
		var conditions, domains, ports []traceVerdict
		// Domain matchers and port alternatives within their respective families
		// are ORed. Different criteria in the same rule must all match.
		for _, key := range []string{"domain", "domain_suffix", "domain_keyword", "domain_regex", "ip_cidr", "ip_is_private", "port", "port_range", "network", "rule_set"} {
			raw, exists := r[key]
			if !exists {
				continue
			}
			match := s.field(key, raw, depth)
			switch key {
			case "domain", "domain_suffix", "domain_keyword", "domain_regex":
				domains = append(domains, match)
			case "port", "port_range":
				ports = append(ports, match)
			default:
				conditions = append(conditions, match)
			}
		}
		if len(domains) > 0 {
			conditions = append(conditions, combineTrace(false, domains))
		}
		if len(ports) > 0 {
			conditions = append(conditions, combineTrace(false, ports))
		}
		for key := range r {
			switch key {
			case "_source", "type", "action", "outbound", "invert", "method", "no_drop", "domain", "domain_suffix", "domain_keyword", "domain_regex", "ip_cidr", "ip_is_private", "port", "port_range", "network", "rule_set":
			default:
				conditions = append(conditions, uncertain("需要客户端运行环境"))
			}
		}
		v = combineTrace(true, conditions)
	}
	if r["invert"] == true && v.state != unknown {
		if v.state == hit {
			return traceVerdict{}
		}
		return traceVerdict{hit, "反向条件成立"}
	}
	return v
}

func (s *simulator) matchList(rules []map[string]any, all bool, depth int) traceVerdict {
	var values []traceVerdict
	for _, rule := range rules {
		v := s.match(rule, depth)
		if (all && v.state == miss) || (!all && v.state == hit) {
			return v
		}
		values = append(values, v)
		if s.budget < 0 {
			break
		}
	}
	return combineTrace(all, values)
}

func traceValues(raw any) []string {
	switch x := raw.(type) {
	case []string:
		return x
	case []int:
		out := make([]string, len(x))
		for i, n := range x {
			out[i] = strconv.Itoa(n)
		}
		return out
	case []any:
		out := make([]string, len(x))
		for i, n := range x {
			out[i] = fmt.Sprint(n)
		}
		return out
	}
	return []string{fmt.Sprint(raw)}
}

func (s *simulator) field(key string, raw any, depth int) traceVerdict {
	var pending traceVerdict
	for _, value := range traceValues(raw) {
		match := false
		switch key {
		case "domain":
			match = s.Domain != "" && strings.EqualFold(s.Domain, value)
		case "domain_suffix":
			suffix := strings.TrimPrefix(strings.ToLower(value), ".")
			match = s.Domain != "" && ((s.Domain == suffix && !strings.HasPrefix(value, ".")) || strings.HasSuffix(s.Domain, "."+suffix))
		case "domain_keyword":
			match = s.Domain != "" && strings.Contains(s.Domain, strings.ToLower(value))
		case "domain_regex":
			if s.Domain == "" {
				continue
			}
			ok, err := regexp.MatchString(value, s.Domain)
			if err != nil {
				pending = uncertain("正则无法解析")
				continue
			}
			match = ok
		case "ip_cidr":
			if !s.ip.IsValid() {
				return uncertain("未提供目的 IP")
			}
			if subnet, err := netip.ParsePrefix(value); err == nil {
				match = subnet.Contains(s.ip)
			} else if addr, err := netip.ParseAddr(value); err == nil {
				match = addr.Unmap() == s.ip
			}
		case "ip_is_private":
			if !s.ip.IsValid() {
				return uncertain("未提供目的 IP")
			}
			match = value == "true" && (s.ip.IsPrivate() || s.ip.IsLoopback() || s.ip.IsLinkLocalUnicast() || s.ip.IsUnspecified())
		case "port", "port_range":
			if s.Port == 0 {
				return uncertain("未提供端口")
			}
			if key == "port" {
				match = strconv.Itoa(s.Port) == value
				break
			}
			lo, hi, ok := strings.Cut(value, ":")
			if !ok {
				lo, hi, ok = strings.Cut(value, "-")
			}
			if !ok {
				pending = uncertain("端口范围无法解析")
				continue
			}
			if lo == "" {
				lo = "1"
			}
			if hi == "" {
				hi = "65535"
			}
			a, e1 := strconv.Atoi(lo)
			b, e2 := strconv.Atoi(hi)
			match = e1 == nil && e2 == nil && s.Port >= a && s.Port <= b
		case "network":
			match = value == s.Network
		case "rule_set":
			if rules, ok := s.sets[value]; ok {
				v := s.matchList(rules, false, depth+1)
				if v.state == hit {
					return v
				}
				if v.state == unknown {
					pending = v
				}
			} else {
				pending = uncertain("需客户端规则集 " + value)
			}
			continue
		}
		if match {
			return traceVerdict{hit, traceFieldLabels[key] + "匹配 " + value}
		}
	}
	return pending
}

var traceFieldLabels = map[string]string{
	"domain": "完整域名", "domain_suffix": "域名后缀", "domain_keyword": "域名关键词", "domain_regex": "域名正则",
	"ip_cidr": "目的 IP", "ip_is_private": "私有地址", "port": "目的端口", "port_range": "端口范围", "network": "网络协议",
}
