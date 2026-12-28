package routing

import (
	"fmt"
	"net/netip"
	"strings"
)

// AdminEntry is an ordered, explicitly typed entry of an admin policy.
// An empty action inherits the parent policy action.
type AdminEntry struct {
	Type        string `json:"type"`
	Value       string `json:"value"`
	Action      string `json:"action,omitempty"`
	BeforeBlock bool   `json:"before_block,omitempty"`
}

const AdminEntryFormat = "structured"

// Assets are present in the existing SagerNet sing-geoip rule-set tree,
// c948ee42f8a031c96bda72b172dc97a9906083d5. Client databases are version-dependent.
func knownAdminRegion(code string) bool {
	switch code {
	case "cn", "us", "jp", "sg", "de", "gb", "tw":
		return true
	}
	return false
}

// AdminDocument normalizes every input or rejects the entire write. Its stored
// source entries preserve exact-vs-CIDR authoring, canonical fields and order.
func AdminDocument(entries []AdminEntry) (Document, error) {
	if len(entries) == 0 {
		return Document{}, fmt.Errorf("请至少添加一条规则")
	}
	if len(entries) > InlineEntryCap {
		return Document{}, fmt.Errorf("逐条动作策略最多 %d 条规则", InlineEntryCap)
	}
	d := Document{Version: 1, Rules: make([]Rule, 0, len(entries)), AdminEntries: make([]AdminEntry, 0, len(entries))}
	for i, e := range entries {
		e.Type = strings.ToLower(strings.TrimSpace(e.Type))
		e.Action = strings.ToLower(strings.TrimSpace(e.Action))
		e.Value = strings.TrimSpace(e.Value)
		switch e.Action {
		case "inherit":
			e.Action = ""
		case "", "direct", "proxy", "block":
		default:
			return Document{}, fmt.Errorf("第 %d 条的动作不受支持", i+1)
		}
		if e.BeforeBlock && e.Action != "direct" && e.Action != "proxy" {
			return Document{}, fmt.Errorf("第 %d 条只允许明确选择直连或代理后优先放行", i+1)
		}
		if e.Value == "" || len(e.Value) > 1024 || strings.ContainsAny(e.Value, "\r\n\x00") {
			return Document{}, fmt.Errorf("第 %d 条填写的内容无效", i+1)
		}
		kind := e.Type
		var match string
		switch kind {
		case "domain", "domain_suffix", "domain_keyword":
			if _, err := netip.ParseAddr(e.Value); err == nil && kind != "domain_keyword" {
				return Document{}, fmt.Errorf("第 %d 条请使用 IP 地址匹配", i+1)
			}
			canon, err := normalizeValue(kind, e.Value)
			if err != nil {
				return Document{}, fmt.Errorf("第 %d 条不是有效的域名或关键字", i+1)
			}
			e.Value, match = canon, canon
		case "ip":
			addr, err := netip.ParseAddr(e.Value)
			if err != nil || addr.Zone() != "" {
				return Document{}, fmt.Errorf("第 %d 条必须填写单个 IPv4 或 IPv6 地址", i+1)
			}
			addr = addr.Unmap()
			e.Value = addr.String()
			match = netip.PrefixFrom(addr, addr.BitLen()).String()
			kind = "ip_cidr"
		case "ip_cidr":
			prefix, err := netip.ParsePrefix(e.Value)
			if err != nil {
				return Document{}, fmt.Errorf("第 %d 条必须填写合法的 IP 网段（含 CIDR 前缀）", i+1)
			}
			e.Value = prefix.Masked().String()
			match = e.Value
		case "geoip":
			e.Value = strings.ToLower(e.Value)
			if !knownAdminRegion(e.Value) {
				return Document{}, fmt.Errorf("第 %d 条地区暂不支持；可选 CN、US、JP、SG、DE、GB、TW，需客户端 GeoIP 数据", i+1)
			}
			match = e.Value
		default:
			return Document{}, fmt.Errorf("第 %d 条的匹配类型不受支持", i+1)
		}
		d.AdminEntries = append(d.AdminEntries, e)
		d.Rules = append(d.Rules, ruleFor(kind, match))
	}
	return d, nil
}

// EditableAdminEntries exposes a legacy document only when reconstruction in
// the typed editor is lossless. A legacy full-length prefix stays a CIDR.
func EditableAdminEntries(d Document) []AdminEntry {
	if len(d.AdminEntries) > 0 {
		return d.AdminEntries
	}
	if len(d.Rules) == 0 || len(d.Rules) > InlineEntryCap {
		return nil
	}
	entries := make([]AdminEntry, 0, len(d.Rules))
	for _, rule := range d.Rules {
		if rule.Type != "" || rule.Mode != "" || rule.Invert || len(rule.Rules) > 0 || rule.leafCount() != 1 {
			return nil
		}
		items := Flatten(Document{Rules: []Rule{rule}})
		if len(items) != 1 {
			return nil
		}
		entry := AdminEntry{Type: items[0].Type, Value: items[0].Value}
		canon, err := AdminDocument([]AdminEntry{entry})
		if err != nil || canon.AdminEntries[0] != entry {
			return nil
		}
		entries = append(entries, entry)
	}
	return entries
}

func AdminEntrySamples(d Document) []Sample {
	if len(d.AdminEntries) == 0 {
		return Flatten(d)
	}
	out := make([]Sample, 0, len(d.AdminEntries))
	for _, entry := range d.AdminEntries {
		out = append(out, Sample{Type: entry.Type, Value: entry.Value, Action: entry.Action, BeforeBlock: entry.BeforeBlock})
	}
	return out
}
