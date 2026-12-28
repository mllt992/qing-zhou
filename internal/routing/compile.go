package routing

import (
	"fmt"
	"strings"
)

// Sing-box tags generated subscriptions already use. Clash's main selector is
// chosen per render because a template can rename it; callers pass that name.
const (
	SingboxProxyTag  = "proxy"
	SingboxDirectTag = "direct"
	SingboxAITag     = "ai"
)

// Target names the policy groups a renderer will actually emit.
type Target struct {
	// Optional source annotation for an in-memory trace only.
	Trace        func(PolicyRule, []map[string]any)
	ClashProxy   string
	ClashAI      string
	SingboxProxy string
	SingboxAI    string
	HasAI        bool
	// AssetBase is the panel prefix used for large and opaque rule sets.
	// New remote sets omit download_detour; that field is deprecated.
	AssetBase string
}

// Output is the overlay fragment for one format. Empty slices mean the
// caller must leave the document untouched.
type Output struct {
	// Counts are per renderer. Compilers can skip or expand individual rows.
	ClashBeforeBlock, SingboxBeforeBlock, SurgeBeforeBlock int

	Clash          []string
	ClashProviders map[string]any
	ClashNotes     []string
	SingboxRules   []map[string]any
	SingboxSets    []map[string]any
	Surge          []string
	SurgeNotes     []string
}

// Compile turns an effective bundle into Clash lines and sing-box route rules.
// New sing-box rules use action route / reject. geosite and geoip become remote
// rule sets; the removed rule fields are never emitted.
func (b *Bundle) Compile(to Target) Output {
	if b == nil || to.SingboxProxy == "" {
		to.SingboxProxy = SingboxProxyTag
	}
	if to.SingboxAI == "" {
		to.SingboxAI = SingboxAITag
	}
	var out Output
	seenSets := map[string]bool{}
	if b == nil {
		return out
	}
	for _, policy := range b.OrderedRules() {
		action := normalizeAction(policy.Action)
		if action == "" || (policy.Doc.Empty() && !policy.Opaque && !policy.Hosted()) {
			continue
		}
		if action == "ai" && !to.HasAI {
			continue
		}
		clashPolicy, ok := clashPolicy(action, to)
		if !ok {
			continue
		}
		if policy.Opaque || (policy.Hosted() && strings.TrimSpace(to.AssetBase) != "") {
			start := len(out.SingboxRules)
			compileHosted(&out, policy, action, clashPolicy, to)
			if to.Trace != nil {
				to.Trace(policy, out.SingboxRules[start:])
			}
			continue
		}
		lines, rules, sets := compilePolicy(policy.ID, action, policy.Doc, clashPolicy, to)
		out.Surge = append(out.Surge, surgeSimple(policy.Doc, surgePolicyName(action, to))...)
		out.SurgeNotes = append(out.SurgeNotes, surgeSkipped(policy.Doc)...)
		out.Clash = append(out.Clash, lines...)
		if to.Trace != nil {
			to.Trace(policy, rules)
		}
		out.SingboxRules = append(out.SingboxRules, rules...)
		if policy.beforeTemplateBlock() {
			out.ClashBeforeBlock, out.SingboxBeforeBlock, out.SurgeBeforeBlock = len(out.Clash), len(out.SingboxRules), len(out.Surge)
		}
		for _, set := range sets {
			tag, _ := set["tag"].(string)
			if tag == "" || seenSets[tag] {
				continue
			}
			seenSets[tag] = true
			out.SingboxSets = append(out.SingboxSets, set)
		}
	}
	return out
}

func clashPolicy(action string, to Target) (string, bool) {
	switch action {
	case "direct":
		return "DIRECT", true
	case "block":
		return "REJECT", true
	case "ai":
		if !to.HasAI || to.ClashAI == "" {
			return "", false
		}
		return to.ClashAI, true
	default:
		if to.ClashProxy == "" {
			return "", false
		}
		return to.ClashProxy, true
	}
}

func compilePolicy(id int64, action string, doc Document, clashPolicy string, to Target) ([]string, []map[string]any, []map[string]any) {
	var lines []string
	var rules []map[string]any
	var sets []map[string]any
	var plain []Rule
	inlineSeq := 0
	nextInlineTag := func() string {
		inlineSeq++
		if inlineSeq == 1 {
			return fmt.Sprintf("qz-rs-%d", id)
		}
		return fmt.Sprintf("qz-rs-%d-%d", id, inlineSeq)
	}
	flushPlain := func() {
		if len(plain) == 0 {
			return
		}
		sbRules, extra := singboxPlain(nextInlineTag, action, plain, to)
		rules = append(rules, sbRules...)
		sets = append(sets, extra...)
		plain = nil
	}
	for _, rule := range doc.Rules {
		if rule.Type == "logical" {
			flushPlain()
			if line, ok := clashLogical(rule, clashPolicy); ok {
				lines = append(lines, line)
			}
			if sb, extra := singboxRoute(nextInlineTag, action, rule, to); sb != nil {
				rules = append(rules, sb)
				sets = append(sets, extra...)
			}
			continue
		}
		plain = append(plain, rule)
		lines = append(lines, clashSimple(rule, clashPolicy)...)
	}
	flushPlain()
	return lines, rules, sets
}

func clashSimple(rule Rule, policy string) []string {
	var lines []string
	add := func(kind string, values []string, noResolve bool) {
		for _, value := range values {
			body := clashBody(kind, value)
			if body == "" {
				continue
			}
			line := body + "," + policy
			if noResolve {
				line += ",no-resolve"
			}
			lines = append(lines, line)
		}
	}
	add("domain", rule.Domain, false)
	add("domain_suffix", rule.DomainSuffix, false)
	add("domain_keyword", rule.DomainKeyword, false)
	add("domain_regex", rule.DomainRegex, false)
	add("ip_cidr", rule.IPCIDR, true)
	add("geosite", rule.Geosite, false)
	add("geoip", rule.GeoIP, true)
	for _, port := range rule.Port {
		lines = append(lines, fmt.Sprintf("DST-PORT,%d,%s", port, policy))
	}
	for _, rang := range rule.PortRange {
		lines = append(lines, "DST-PORT,"+strings.ReplaceAll(rang, ":", "-")+","+policy)
	}
	for _, network := range rule.Network {
		lines = append(lines, "NETWORK,"+strings.ToUpper(network)+","+policy)
	}
	return lines
}

func clashBody(kind, value string) string {
	switch kind {
	case "domain":
		return "DOMAIN," + value
	case "domain_suffix":
		return "DOMAIN-SUFFIX," + value
	case "domain_keyword":
		return "DOMAIN-KEYWORD," + value
	case "domain_regex":
		return "DOMAIN-REGEX," + value
	case "ip_cidr":
		if strings.Contains(value, ":") {
			return "IP-CIDR6," + value
		}
		return "IP-CIDR," + value
	case "geosite":
		return "GEOSITE," + value
	case "geoip":
		return "GEOIP," + value
	default:
		return ""
	}
}

func clashLogical(rule Rule, policy string) (string, bool) {
	body, noResolve, ok := clashExpr(rule)
	if !ok {
		return "", false
	}
	line := body + "," + policy
	if noResolve {
		line += ",no-resolve"
	}
	return line, true
}

func clashExpr(rule Rule) (string, bool, bool) {
	if rule.Type == "logical" {
		parts := make([]string, 0, len(rule.Rules))
		noResolve := false
		for _, child := range rule.Rules {
			body, childNR, ok := clashExpr(child)
			if !ok {
				return "", false, false
			}
			if childNR {
				noResolve = true
			}
			parts = append(parts, "("+body+")")
		}
		mode := strings.ToUpper(rule.Mode)
		if mode != "AND" && mode != "OR" {
			return "", false, false
		}
		body := mode + ",(" + strings.Join(parts, ",") + ")"
		if rule.Invert {
			body = "NOT,(" + body + ")"
		}
		return body, noResolve, true
	}
	lines := clashSimple(rule, "POLICY")
	if len(lines) != 1 {
		return "", false, false
	}
	body := strings.TrimSuffix(lines[0], ",POLICY")
	body = strings.TrimSuffix(body, ",no-resolve")
	noResolve := strings.HasSuffix(lines[0], ",no-resolve")
	if rule.Invert {
		body = "NOT,(" + body + ")"
	}
	return body, noResolve, body != ""
}

// singboxPlain splits independent matcher categories so sing-box evaluates them
// as OR rather than AND. Inside a single sing-box route/headless rule object,
// distinct matcher families (domain*, ip_cidr, port, port_range, network) are
// strictly ANDed together; merging e.g. domain_suffix and ip_cidr into one
// object causes neither to ever match.
func singboxPlain(nextInlineTag func() string, action string, rules []Rule, to Target) ([]map[string]any, []map[string]any) {
	var dom Rule
	var ipCIDR, geosite, geoip, portRange, network []string
	var ports []int
	var compound []Rule
	for _, rule := range rules {
		if isSingleFamilyPlain(rule) {
			dom.Domain = append(dom.Domain, rule.Domain...)
			dom.DomainSuffix = append(dom.DomainSuffix, rule.DomainSuffix...)
			dom.DomainKeyword = append(dom.DomainKeyword, rule.DomainKeyword...)
			dom.DomainRegex = append(dom.DomainRegex, rule.DomainRegex...)
			ipCIDR = append(ipCIDR, rule.IPCIDR...)
			geosite = append(geosite, rule.Geosite...)
			geoip = append(geoip, rule.GeoIP...)
			ports = append(ports, rule.Port...)
			portRange = append(portRange, rule.PortRange...)
			network = append(network, rule.Network...)
			continue
		}
		compound = append(compound, rule)
	}

	var headlessList []any
	if domObj := domainHeadlessObject(dom); domObj != nil {
		headlessList = append(headlessList, domObj)
	}
	if len(ipCIDR) > 0 {
		headlessList = append(headlessList, map[string]any{"ip_cidr": ipCIDR})
	}
	if len(ports) == 1 {
		headlessList = append(headlessList, map[string]any{"port": ports[0]})
	} else if len(ports) > 1 {
		headlessList = append(headlessList, map[string]any{"port": ports})
	}
	if len(portRange) > 0 {
		headlessList = append(headlessList, map[string]any{"port_range": portRange})
	}
	if len(network) > 0 {
		headlessList = append(headlessList, map[string]any{"network": network})
	}

	var setTags []string
	var extra []map[string]any
	seenTag := map[string]bool{}
	for _, code := range geosite {
		tag, set := remoteSet("geosite", code)
		if !seenTag[tag] {
			seenTag[tag] = true
			setTags = append(setTags, tag)
			extra = append(extra, set)
		}
	}
	for _, code := range geoip {
		tag, set := remoteSet("geoip", code)
		if !seenTag[tag] {
			seenTag[tag] = true
			setTags = append(setTags, tag)
			extra = append(extra, set)
		}
	}

	var outRules []map[string]any
	switch {
	case len(setTags) > 0:
		tags := append([]string{}, setTags...)
		if len(headlessList) > 0 {
			inlineTag := nextInlineTag()
			extra = append([]map[string]any{{
				"type": "inline", "tag": inlineTag, "rules": headlessList,
			}}, extra...)
			tags = append([]string{inlineTag}, tags...)
		}
		route := map[string]any{}
		applyAction(route, action, to)
		if len(tags) == 1 {
			route["rule_set"] = tags[0]
		} else {
			route["rule_set"] = tags
		}
		outRules = append(outRules, route)
	case len(headlessList) > 0:
		for _, item := range headlessList {
			m, _ := item.(map[string]any)
			route := map[string]any{}
			applyAction(route, action, to)
			for k, v := range m {
				route[k] = v
			}
			outRules = append(outRules, route)
		}
	}

	// Preserve intentional multi-field AND rules authored in sing-box source JSON.
	for _, r := range compound {
		if sb, more := singboxRoute(nextInlineTag, action, r, to); sb != nil {
			outRules = append(outRules, sb)
			extra = append(extra, more...)
		}
	}
	return outRules, extra
}

// isSingleFamilyPlain reports whether rule carries matchers from at most one
// sing-box matcher family (domain*, ip_cidr, geosite, geoip, port, port_range,
// or network) and is not inverted.
func isSingleFamilyPlain(r Rule) bool {
	if r.Invert {
		return false
	}
	families := 0
	if len(r.Domain)+len(r.DomainSuffix)+len(r.DomainKeyword)+len(r.DomainRegex) > 0 {
		families++
	}
	if len(r.IPCIDR) > 0 {
		families++
	}
	if len(r.Geosite) > 0 {
		families++
	}
	if len(r.GeoIP) > 0 {
		families++
	}
	if len(r.Port) > 0 {
		families++
	}
	if len(r.PortRange) > 0 {
		families++
	}
	if len(r.Network) > 0 {
		families++
	}
	return families <= 1
}

func domainHeadlessObject(r Rule) map[string]any {
	obj := map[string]any{}
	if len(r.Domain) > 0 {
		obj["domain"] = r.Domain
	}
	if len(r.DomainSuffix) > 0 {
		obj["domain_suffix"] = r.DomainSuffix
	}
	if len(r.DomainKeyword) > 0 {
		obj["domain_keyword"] = r.DomainKeyword
	}
	if len(r.DomainRegex) > 0 {
		obj["domain_regex"] = r.DomainRegex
	}
	if len(obj) == 0 {
		return nil
	}
	return obj
}

func singboxRoute(nextInlineTag func() string, action string, rule Rule, to Target) (map[string]any, []map[string]any) {
	var sets []map[string]any
	headless, setTags, extra := headlessRule(rule, &sets)
	if headless == nil && len(setTags) == 0 {
		return nil, nil
	}
	route := map[string]any{}
	applyAction(route, action, to)
	if len(setTags) == 0 {
		for k, v := range headless {
			route[k] = v
		}
		return route, extra
	}
	tags := append([]string{}, setTags...)
	if len(headless) > 0 {
		inlineTag := nextInlineTag()
		sets = append([]map[string]any{{
			"type": "inline", "tag": inlineTag, "rules": []any{headless},
		}}, sets...)
		extra = append([]map[string]any{{
			"type": "inline", "tag": inlineTag, "rules": []any{headless},
		}}, extra...)
		tags = append([]string{inlineTag}, tags...)
	}
	if len(tags) == 1 {
		route["rule_set"] = tags[0]
	} else {
		route["rule_set"] = tags
	}
	return route, extra
}

// headlessRule returns a sing-box headless object plus remote rule-set tags
// referenced by geosite/geoip. The remote set objects are appended to sets.
func headlessRule(rule Rule, sets *[]map[string]any) (map[string]any, []string, []map[string]any) {
	if rule.Type == "logical" {
		children := make([]any, 0, len(rule.Rules))
		var tags []string
		var extra []map[string]any
		for _, child := range rule.Rules {
			h, childTags, childSets := headlessRule(child, sets)
			extra = append(extra, childSets...)
			if h != nil {
				children = append(children, h)
			}
			tags = append(tags, childTags...)
		}
		if len(children) == 0 && len(tags) == 0 {
			return nil, nil, nil
		}
		for _, tag := range tags {
			children = append(children, map[string]any{"rule_set": tag})
		}
		logical := map[string]any{"type": "logical", "mode": rule.Mode, "rules": children}
		if rule.Invert {
			logical["invert"] = true
		}
		return logical, nil, extra
	}
	obj := map[string]any{}
	put := func(key string, values []string) {
		if len(values) > 0 {
			obj[key] = values
		}
	}
	put("domain", rule.Domain)
	put("domain_suffix", rule.DomainSuffix)
	put("domain_keyword", rule.DomainKeyword)
	put("domain_regex", rule.DomainRegex)
	put("ip_cidr", rule.IPCIDR)
	put("port_range", rule.PortRange)
	put("network", rule.Network)
	if len(rule.Port) == 1 {
		obj["port"] = rule.Port[0]
	} else if len(rule.Port) > 1 {
		obj["port"] = rule.Port
	}
	if rule.Invert && len(obj) > 0 {
		obj["invert"] = true
	}
	var tags []string
	var extra []map[string]any
	for _, code := range rule.Geosite {
		tag, set := remoteSet("geosite", code)
		tags = append(tags, tag)
		extra = append(extra, set)
		*sets = append(*sets, set)
	}
	for _, code := range rule.GeoIP {
		tag, set := remoteSet("geoip", code)
		tags = append(tags, tag)
		extra = append(extra, set)
		*sets = append(*sets, set)
	}
	if len(obj) == 0 {
		return nil, tags, extra
	}
	return obj, tags, extra
}

func remoteSet(kind, code string) (string, map[string]any) {
	tag := remoteTag(kind, code)
	// download_detour is the 1.12–1.15 dial. The subscription renderer replaces
	// it with http_client for sing-box 1.14+ (1.16 removes the field, and 1.14
	// rejects both fields on the same rule-set). Keeping it here lets the
	// legacy document stay byte-identical.
	return tag, map[string]any{
		"type":            "remote",
		"tag":             tag,
		"format":          "binary",
		"url":             RuleSetURL(kind, code),
		"download_detour": SingboxProxyTag,
	}
}

func remoteTag(kind, code string) string {
	var b strings.Builder
	b.WriteString("qz-")
	b.WriteString(kind)
	b.WriteByte('-')
	for _, r := range strings.ToLower(code) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		} else {
			b.WriteByte('-')
		}
	}
	return b.String()
}

// RuleSetURL is the upstream sing-box binary rule set for a geosite or geoip code.
func RuleSetURL(kind, code string) string {
	if kind == "geoip" {
		return "https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/geoip-" + code + ".srs"
	}
	return "https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-" + code + ".srs"
}

func compileHosted(out *Output, policy PolicyRule, action, clashName string, to Target) {
	assetID := policy.SetID
	if assetID == 0 {
		assetID = policy.ID
	}
	tag := fmt.Sprintf("qz-rs-%d", assetID)
	base := strings.TrimRight(strings.TrimSpace(to.AssetBase), "/")
	ext := "json"
	format := "source"
	if policy.Opaque {
		ext = "srs"
		format = "binary"
	}
	url := base + "/" + fmt.Sprintf("%d.%s", assetID, ext)
	if policy.Opaque {
		out.ClashNotes = append(out.ClashNotes, "规则「"+tag+"」是 sing-box 二进制规则集，Clash 中不可用")
		out.SurgeNotes = append(out.SurgeNotes, "规则 "+tag+" 是 sing-box 二进制规则集，Surge 中不可用")
	} else {
		out.Clash = append(out.Clash, "RULE-SET,"+tag+","+clashName)
		if out.ClashProviders == nil {
			out.ClashProviders = map[string]any{}
		}
		out.ClashProviders[tag] = map[string]any{
			"type": "http", "behavior": "classical", "format": "yaml",
			"url":  base + "/" + fmt.Sprintf("%d.yaml", assetID),
			"path": "./" + tag + ".yaml", "interval": 86400,
		}
		surgeName := surgePolicyName(action, to)
		if surgeName != "" {
			out.Surge = append(out.Surge, "RULE-SET,"+base+"/"+fmt.Sprintf("%d.list", assetID)+","+surgeName+",update-interval=86400")
		}
	}
	rule := map[string]any{"rule_set": tag}
	applyAction(rule, action, to)
	out.SingboxRules = append(out.SingboxRules, rule)
	// Panel-hosted sets do not set download_detour. sing-box 1.14 deprecates it
	// and 1.16 removes it; the panel address is fetched by the client directly.
	out.SingboxSets = append(out.SingboxSets, map[string]any{
		"type": "remote", "tag": tag, "format": format, "url": url,
	})
}

func surgePolicyName(action string, to Target) string {
	switch action {
	case "direct":
		return "DIRECT"
	case "block":
		return "REJECT"
	case "ai":
		if !to.HasAI || to.ClashAI == "" {
			return ""
		}
		return to.ClashAI
	default:
		return to.ClashProxy
	}
}

func surgeSimple(doc Document, policy string) []string {
	if policy == "" {
		return nil
	}
	var lines []string
	var walk func(Rule)
	walk = func(rule Rule) {
		if rule.Type == "logical" {
			return
		}
		add := func(kind string, values []string) {
			for _, value := range values {
				if !surgeSafe(value) {
					continue
				}
				lines = append(lines, kind+","+value+","+policy)
			}
		}
		add("DOMAIN", rule.Domain)
		add("DOMAIN-SUFFIX", rule.DomainSuffix)
		add("DOMAIN-KEYWORD", rule.DomainKeyword)
		for _, value := range rule.IPCIDR {
			if !surgeSafe(value) {
				continue
			}
			kind := "IP-CIDR"
			if strings.Contains(value, ":") {
				kind = "IP-CIDR6"
			}
			lines = append(lines, kind+","+value+","+policy+",no-resolve")
		}
		for _, code := range rule.GeoIP {
			if surgeSafe(code) {
				lines = append(lines, "GEOIP,"+code+","+policy+",no-resolve")
			}
		}
	}
	for _, rule := range doc.Rules {
		walk(rule)
	}
	return lines
}

func surgeSkipped(doc Document) []string {
	var notes []string
	geo, regex := 0, 0
	var walk func(Rule)
	walk = func(rule Rule) {
		if rule.Type == "logical" {
			for _, child := range rule.Rules {
				walk(child)
			}
			return
		}
		geo += len(rule.Geosite)
		regex += len(rule.DomainRegex)
	}
	for _, rule := range doc.Rules {
		walk(rule)
	}
	if geo > 0 {
		notes = append(notes, fmt.Sprintf("跳过 %d 条 geosite：Surge 没有对应规则，请改用域名列表", geo))
	}
	if regex > 0 {
		notes = append(notes, fmt.Sprintf("跳过 %d 条域名正则：Surge 不支持", regex))
	}
	return notes
}

func surgeSafe(value string) bool {
	if value == "" {
		return false
	}
	return !strings.ContainsAny(value, ",=\n\r#;")
}

func applyAction(rule map[string]any, action string, to Target) {
	switch action {
	case "block":
		rule["action"] = "reject"
	case "direct":
		rule["action"] = "route"
		rule["outbound"] = SingboxDirectTag
	case "ai":
		rule["action"] = "route"
		rule["outbound"] = to.SingboxAI
	default:
		rule["action"] = "route"
		rule["outbound"] = to.SingboxProxy
	}
}
