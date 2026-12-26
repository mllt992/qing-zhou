package routing

import (
	"fmt"
	"net/netip"
	"regexp"
	"strings"
	"unicode/utf8"

	"golang.org/x/net/idna"
	"gopkg.in/yaml.v3"
)

const (
	maxRegexRunes = 256
	maxIssues     = 200
	maxSample     = 100
	invalidRatio  = 0.20
)

// Issue is one rejected line. Line is 1-based; 0 means the file as a whole.
type Issue struct {
	Line    int    `json:"line,omitempty"`
	Field   string `json:"field,omitempty"`
	Code    string `json:"code"`
	Message string `json:"message"`
	Text    string `json:"text,omitempty"`
}

// Warning is a non-fatal note shown in the editor.
type Warning struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

// Sample is one accepted matcher for the preview.
type Sample struct {
	Type        string `json:"type"`
	Value       string `json:"value"`
	Action      string `json:"action,omitempty"`
	BeforeBlock bool   `json:"before_block,omitempty"`
}

// Stats counts a parse.
type Stats struct {
	Total         int `json:"total"`
	Accepted      int `json:"accepted"`
	Skipped       int `json:"skipped"`
	Duplicates    int `json:"duplicates"`
	IgnoredPolicy int `json:"ignored_policy"`
}

// ParseResult is the live-preview payload. Rejected parses still return the
// issues so the editor can show them; saving a rejected parse fails.
type ParseResult struct {
	Format           string         `json:"format"`
	FormatConfidence string         `json:"format_confidence"`
	Stats            Stats          `json:"stats"`
	ByType           map[string]int `json:"by_type"`
	Sample           []Sample       `json:"sample"`
	Issues           []Issue        `json:"issues"`
	Warnings         []Warning      `json:"warnings"`
	Document         Document       `json:"-"`
	Rejected         bool           `json:"rejected"`
	RejectReason     string         `json:"reject_reason,omitempty"`
	Truncated        bool           `json:"truncated"`
	Opaque           bool           `json:"opaque,omitempty"`
	SHA256           string         `json:"sha256,omitempty"`
	ByteSize         int            `json:"byte_size"`
	held             []Rule
}

// Parse normalizes pasted text into the IR. format is autodetect, plain,
// clash, singbox-source, or hosts. An empty document is rejected.
func Parse(text, format string) *ParseResult {
	format = strings.ToLower(strings.TrimSpace(format))
	if format == "" || format == "autodetect" {
		format = detectFormat(text)
	}
	res := &ParseResult{
		Format:           format,
		FormatConfidence: "high",
		ByType:           map[string]int{},
		Sample:           []Sample{},
		Issues:           []Issue{},
		Warnings:         []Warning{},
		Document:         Document{Version: 1},
	}
	switch format {
	case "singbox", "singbox-source", "json":
		res.Format = "singbox-source"
		parseSingbox(text, res)
	case "clash":
		parseClashText(text, res)
	case "hosts":
		parseLines(text, res, "hosts")
	case "plain":
		parseLines(text, res, "plain")
	default:
		res.Format = "plain"
		res.FormatConfidence = "low"
		parseLines(text, res, "mixed")
	}
	res.finish()
	return res
}

func detectFormat(text string) string {
	trim := strings.TrimSpace(text)
	if strings.HasPrefix(trim, "{") || strings.HasPrefix(trim, "[") {
		return "singbox-source"
	}
	if looksLikePayload(text) {
		return "clash"
	}
	return "mixed"
}

func looksLikePayload(text string) bool {
	for _, line := range strings.Split(text, "\n") {
		if strings.HasPrefix(strings.TrimSpace(line), "payload:") {
			return true
		}
	}
	return false
}

type collector struct {
	res   *ParseResult
	seen  map[string]bool
	rules []Rule
}

func (c *collector) add(line int, kind, value, raw string, ignoredPolicy bool) {
	c.res.Stats.Total++
	if ignoredPolicy {
		c.res.Stats.IgnoredPolicy++
	}
	norm, err := normalizeValue(kind, value)
	if err != nil {
		c.res.Stats.Skipped++
		c.issue(line, err.Error(), err.code, raw)
		return
	}
	key := kind + "\x00" + norm
	if c.seen[key] {
		c.res.Stats.Duplicates++
		return
	}
	c.seen[key] = true
	c.res.Stats.Accepted++
	c.res.ByType[kind]++
	if len(c.res.Sample) < maxSample {
		c.res.Sample = append(c.res.Sample, Sample{Type: kind, Value: norm})
	}
	c.rules = append(c.rules, ruleFor(kind, norm))
}

func (c *collector) addRule(line int, rule Rule, raw string) bool {
	n := rule.leafCount()
	if n == 0 {
		c.skip(line, "这条规则没有可识别的匹配条件", "empty", raw)
		return false
	}
	c.res.Stats.Total += n
	c.res.Stats.Accepted += n
	countRule(c.res.ByType, rule)
	if len(c.res.Sample) < maxSample {
		appendSamples(&c.res.Sample, rule)
	}
	c.rules = append(c.rules, rule)
	return true
}

func (c *collector) skip(line int, message, code, raw string) {
	c.res.Stats.Total++
	c.res.Stats.Skipped++
	c.issue(line, message, code, raw)
}

func (c *collector) issue(line int, message, code, raw string) {
	if len(c.res.Issues) < maxIssues {
		text := strings.TrimSpace(raw)
		if utf8.RuneCountInString(text) > 120 {
			text = string([]rune(text)[:120])
		}
		c.res.Issues = append(c.res.Issues, Issue{
			Line: line, Field: "content", Code: code, Message: message, Text: text,
		})
	} else {
		c.res.Truncated = true
	}
}

func (res *ParseResult) finish() {
	if res.Stats.IgnoredPolicy > 0 {
		res.Warnings = append(res.Warnings, Warning{
			Code:    "ignored_policy",
			Message: fmt.Sprintf("忽略了 %d 行自带的策略，保存后统一使用本规则的动作", res.Stats.IgnoredPolicy),
		})
	}
	if res.Stats.Total > 0 && float64(res.Stats.Skipped)/float64(res.Stats.Total) > invalidRatio {
		res.Rejected = true
		pct := int(float64(res.Stats.Skipped) * 100 / float64(res.Stats.Total))
		res.RejectReason = fmt.Sprintf("无法导入：%d%% 的行无法识别", pct)
	}
	if !res.Rejected && res.Stats.Accepted == 0 {
		res.Rejected = true
		res.RejectReason = "请至少添加一条规则"
	}
	if res.Rejected {
		res.Document = Document{Version: 1}
		return
	}
	res.Document = Document{Version: 1, Rules: res.held}
}

func parseLines(text string, res *ParseResult, mode string) {
	c := &collector{res: res, seen: map[string]bool{}}
	for i, line := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
		raw := strings.TrimSpace(line)
		if raw == "" || strings.HasPrefix(raw, "#") || strings.HasPrefix(raw, "//") || strings.HasPrefix(raw, ";") {
			continue
		}
		parseOneLine(c, i+1, raw, mode)
	}
	res.held = c.rules
}

func parseClashText(text string, res *ParseResult) {
	if looksLikePayload(text) {
		parsePayload(text, res)
		return
	}
	parseLines(text, res, "clash")
}

func parsePayload(text string, res *ParseResult) {
	var root yaml.Node
	if err := yaml.Unmarshal([]byte(text), &root); err != nil {
		res.Issues = append(res.Issues, Issue{Code: "format", Message: "无法识别文件格式，请手动选择", Field: "content"})
		res.Rejected = true
		res.RejectReason = "无法识别文件格式，请手动选择"
		return
	}
	payload := findPayload(&root)
	if payload == nil {
		parseLines(text, res, "clash")
		return
	}
	c := &collector{res: res, seen: map[string]bool{}}
	for _, item := range payload.Content {
		if item.Kind != yaml.ScalarNode {
			c.skip(item.Line, "暂不支持的规则类型", "unsupported_type", item.Value)
			continue
		}
		parseOneLine(c, item.Line, strings.TrimSpace(item.Value), "clash")
	}
	res.held = c.rules
}

func findPayload(n *yaml.Node) *yaml.Node {
	if n == nil {
		return nil
	}
	if n.Kind == yaml.DocumentNode {
		for _, c := range n.Content {
			if found := findPayload(c); found != nil {
				return found
			}
		}
		return nil
	}
	if n.Kind != yaml.MappingNode {
		return nil
	}
	for i := 0; i+1 < len(n.Content); i += 2 {
		if n.Content[i].Value == "payload" && n.Content[i+1].Kind == yaml.SequenceNode {
			return n.Content[i+1]
		}
	}
	return nil
}

func parseOneLine(c *collector, line int, raw, mode string) {
	if mode != "plain" && strings.Contains(raw, ",") {
		head, _, _ := strings.Cut(raw, ",")
		if _, ok := clashKind(strings.ToUpper(strings.TrimSpace(head))); ok || knownClashSkip(strings.ToUpper(strings.TrimSpace(head))) {
			parseClashLine(c, line, raw)
			return
		}
	}
	if mode == "clash" && !strings.Contains(raw, ",") {
		// Rule-provider domain rows and bare domains share the paste box.
		parsePlain(c, line, raw)
		return
	}
	if mode == "hosts" || (mode != "plain" && looksLikeHosts(raw)) {
		if host, ok := hostsDomain(raw); ok {
			c.add(line, "domain_suffix", host, raw, false)
			return
		}
		if mode == "hosts" {
			c.skip(line, "不是有效域名「"+raw+"」", "invalid_domain", raw)
			return
		}
	}
	parsePlain(c, line, raw)
}

func parsePlain(c *collector, line int, raw string) {
	if ip, err := netip.ParseAddr(raw); err == nil {
		bits := 32
		if ip.Is6() {
			bits = 128
		}
		c.add(line, "ip_cidr", fmt.Sprintf("%s/%d", ip.String(), bits), raw, false)
		return
	}
	if _, err := netip.ParsePrefix(raw); err == nil {
		c.add(line, "ip_cidr", raw, raw, false)
		return
	}
	value := raw
	if strings.HasPrefix(value, "+.") || strings.HasPrefix(value, "*.") {
		value = value[2:]
	} else if strings.HasPrefix(value, ".") {
		value = strings.TrimPrefix(value, ".")
	}
	c.add(line, "domain_suffix", value, raw, false)
}

func looksLikeHosts(raw string) bool {
	fields := strings.Fields(raw)
	if len(fields) < 2 {
		return false
	}
	_, err := netip.ParseAddr(fields[0])
	return err == nil
}

func hostsDomain(raw string) (string, bool) {
	fields := strings.Fields(raw)
	if len(fields) < 2 {
		return "", false
	}
	if _, err := netip.ParseAddr(fields[0]); err != nil {
		return "", false
	}
	return fields[1], true
}

func parseClashLine(c *collector, line int, raw string) {
	parts := splitClash(raw)
	if len(parts) < 2 {
		c.skip(line, "暂不支持的规则类型 "+strings.ToUpper(parts[0]), "unsupported_type", raw)
		return
	}
	head := strings.ToUpper(parts[0])
	if knownClashSkip(head) {
		msg := "暂不支持的规则类型 " + head
		code := "unsupported_type"
		if head == "PROCESS-NAME" || head == "PROCESS-PATH" || head == "PACKAGE-NAME" {
			code = "client_only"
			msg = "暂不支持的规则类型 " + head
		}
		c.skip(line, msg, code, raw)
		return
	}
	kind, ok := clashKind(head)
	if !ok {
		c.skip(line, "暂不支持的规则类型 "+head, "unsupported_type", raw)
		return
	}
	value := parts[1]
	ignored := false
	if len(parts) >= 3 && !strings.EqualFold(parts[2], "no-resolve") {
		ignored = true
	}
	if kind == "port" && strings.Contains(value, "-") {
		c.add(line, "port_range", value, raw, ignored)
		return
	}
	if kind == "port" && strings.Contains(value, ":") {
		c.add(line, "port_range", value, raw, ignored)
		return
	}
	c.add(line, kind, value, raw, ignored)
}

func splitClash(raw string) []string {
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		out = append(out, strings.TrimSpace(p))
	}
	return out
}

func clashKind(head string) (string, bool) {
	switch head {
	case "DOMAIN":
		return "domain", true
	case "DOMAIN-SUFFIX":
		return "domain_suffix", true
	case "DOMAIN-KEYWORD":
		return "domain_keyword", true
	case "DOMAIN-REGEX":
		return "domain_regex", true
	case "IP-CIDR", "IP-CIDR6":
		return "ip_cidr", true
	case "GEOSITE":
		return "geosite", true
	case "GEOIP":
		return "geoip", true
	case "DST-PORT", "PORT":
		return "port", true
	case "NETWORK":
		return "network", true
	default:
		return "", false
	}
}

func knownClashSkip(head string) bool {
	switch head {
	case "PROCESS-NAME", "PROCESS-PATH", "PACKAGE-NAME", "DOMAIN-WILDCARD",
		"SRC-PORT", "SRC-IP-CIDR", "SRC-GEOIP", "RULE-SET", "MATCH", "AND", "OR", "NOT",
		"USER-AGENT", "URL-REGEX", "IN-PORT", "IN-TYPE", "SUB-RULE", "SCRIPT":
		return true
	default:
		return false
	}
}

type valueError struct {
	code string
	msg  string
}

func (e *valueError) Error() string { return e.msg }

func normalizeValue(kind, value string) (string, *valueError) {
	value = strings.TrimSpace(value)
	if value == "" {
		return "", &valueError{"empty", "请至少添加一条规则"}
	}
	if strings.ContainsAny(value, "\r\n") {
		return "", &valueError{"invalid_domain", "不是有效域名「" + value + "」"}
	}
	switch kind {
	case "domain", "domain_suffix", "domain_keyword":
		return normalizeDomain(kind, value)
	case "domain_regex":
		return normalizeRegex(value)
	case "ip_cidr":
		return normalizeCIDR(value)
	case "geosite", "geoip":
		return normalizeCode(value)
	case "port":
		return normalizePort(value)
	case "port_range":
		return normalizePortRange(value)
	case "network":
		return normalizeNetwork(value)
	default:
		return "", &valueError{"unsupported_type", "暂不支持的规则类型 " + kind}
	}
}

func normalizeDomain(kind, value string) (string, *valueError) {
	value = strings.TrimSuffix(strings.ToLower(value), ".")
	if strings.Contains(value, "://") || strings.Contains(value, "/") || strings.Contains(value, " ") || strings.Contains(value, ",") {
		label := "不是有效域名「" + value + "」"
		if kind == "domain_keyword" {
			label = "不是有效的关键字「" + value + "」"
		}
		return "", &valueError{"invalid_domain", label}
	}
	if kind == "domain_keyword" {
		if value == "" || utf8.RuneCountInString(value) > 128 {
			return "", &valueError{"invalid_domain", "不是有效的关键字「" + value + "」"}
		}
		return value, nil
	}
	ascii, err := idna.Lookup.ToASCII(value)
	if err != nil || ascii == "" || len(ascii) > 253 || strings.Contains(ascii, "..") {
		return "", &valueError{"invalid_domain", "不是有效域名「" + value + "」"}
	}
	ascii = strings.ToLower(ascii)
	for _, label := range strings.Split(ascii, ".") {
		if label == "" || len(label) > 63 {
			return "", &valueError{"invalid_domain", "不是有效域名「" + value + "」"}
		}
	}
	if !domainRe.MatchString(ascii) {
		return "", &valueError{"invalid_domain", "不是有效域名「" + value + "」"}
	}
	return ascii, nil
}

var domainRe = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$|^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`)

func normalizeRegex(value string) (string, *valueError) {
	if utf8.RuneCountInString(value) > maxRegexRunes {
		return "", &valueError{"regex_too_long", "正则超过 256 个字符"}
	}
	if strings.ContainsAny(value, ",#;\n") {
		return "", &valueError{"invalid_regex", "正则不能包含逗号"}
	}
	if _, err := regexp.Compile(value); err != nil {
		return "", &valueError{"invalid_regex", "正则无法编译"}
	}
	return value, nil
}

func normalizeCIDR(value string) (string, *valueError) {
	if addr, err := netip.ParseAddr(value); err == nil {
		bits := 32
		if addr.Is6() {
			bits = 128
		}
		return fmt.Sprintf("%s/%d", addr.String(), bits), nil
	}
	prefix, err := netip.ParsePrefix(value)
	if err != nil {
		return "", &valueError{"invalid_cidr", "无效的 IP 段 " + value}
	}
	return prefix.Masked().String(), nil
}

var codeRe = regexp.MustCompile(`^[a-z0-9][a-z0-9._@!-]{0,63}$`)

func normalizeCode(value string) (string, *valueError) {
	value = strings.ToLower(strings.TrimSpace(value))
	value = strings.TrimPrefix(value, "geosite:")
	value = strings.TrimPrefix(value, "geoip:")
	if !codeRe.MatchString(value) {
		return "", &valueError{"invalid_code", "不是有效的 geosite / geoip 名称「" + value + "」"}
	}
	return value, nil
}

func normalizePort(value string) (string, *valueError) {
	n, ok := parsePort(value)
	if !ok {
		return "", &valueError{"invalid_port", "端口应为 1–65535"}
	}
	return fmt.Sprintf("%d", n), nil
}

func normalizePortRange(value string) (string, *valueError) {
	value = strings.TrimSpace(value)
	sep := ":"
	if strings.Contains(value, "-") {
		sep = "-"
	}
	a, b, ok := strings.Cut(value, sep)
	if !ok {
		return "", &valueError{"invalid_port", "端口应为 1–65535"}
	}
	from, ok1 := parsePort(a)
	to, ok2 := parsePort(b)
	if !ok1 || !ok2 || from > to {
		return "", &valueError{"invalid_port", "端口应为 1–65535"}
	}
	return fmt.Sprintf("%d:%d", from, to), nil
}

func parsePort(s string) (int, bool) {
	s = strings.TrimSpace(s)
	if s == "" || len(s) > 5 {
		return 0, false
	}
	n := 0
	for _, r := range s {
		if r < '0' || r > '9' {
			return 0, false
		}
		n = n*10 + int(r-'0')
	}
	if n < 1 || n > 65535 {
		return 0, false
	}
	return n, true
}

func normalizeNetwork(value string) (string, *valueError) {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "tcp", "udp":
		return strings.ToLower(strings.TrimSpace(value)), nil
	default:
		return "", &valueError{"invalid_network", "网络类型只支持 tcp 或 udp"}
	}
}

func ruleFor(kind, value string) Rule {
	switch kind {
	case "domain":
		return Rule{Domain: []string{value}}
	case "domain_suffix":
		return Rule{DomainSuffix: []string{value}}
	case "domain_keyword":
		return Rule{DomainKeyword: []string{value}}
	case "domain_regex":
		return Rule{DomainRegex: []string{value}}
	case "ip_cidr":
		return Rule{IPCIDR: []string{value}}
	case "geosite":
		return Rule{Geosite: []string{value}}
	case "geoip":
		return Rule{GeoIP: []string{value}}
	case "port":
		n, _ := parsePort(value)
		return Rule{Port: []int{n}}
	case "port_range":
		return Rule{PortRange: []string{value}}
	case "network":
		return Rule{Network: []string{value}}
	default:
		return Rule{}
	}
}

func countRule(dst map[string]int, rule Rule) {
	if rule.Type == "logical" {
		for _, child := range rule.Rules {
			countRule(dst, child)
		}
		return
	}
	dst["domain"] += len(rule.Domain)
	dst["domain_suffix"] += len(rule.DomainSuffix)
	dst["domain_keyword"] += len(rule.DomainKeyword)
	dst["domain_regex"] += len(rule.DomainRegex)
	dst["ip_cidr"] += len(rule.IPCIDR)
	dst["geosite"] += len(rule.Geosite)
	dst["geoip"] += len(rule.GeoIP)
	dst["port"] += len(rule.Port)
	dst["port_range"] += len(rule.PortRange)
	dst["network"] += len(rule.Network)
}

func appendSamples(sample *[]Sample, rule Rule) {
	add := func(kind string, values []string) {
		for _, v := range values {
			if len(*sample) >= maxSample {
				return
			}
			*sample = append(*sample, Sample{Type: kind, Value: v})
		}
	}
	if rule.Type == "logical" {
		for _, child := range rule.Rules {
			appendSamples(sample, child)
		}
		return
	}
	add("domain", rule.Domain)
	add("domain_suffix", rule.DomainSuffix)
	add("domain_keyword", rule.DomainKeyword)
	add("domain_regex", rule.DomainRegex)
	add("ip_cidr", rule.IPCIDR)
	add("geosite", rule.Geosite)
	add("geoip", rule.GeoIP)
	for _, p := range rule.Port {
		if len(*sample) >= maxSample {
			return
		}
		*sample = append(*sample, Sample{Type: "port", Value: fmt.Sprintf("%d", p)})
	}
	add("port_range", rule.PortRange)
	add("network", rule.Network)
}
