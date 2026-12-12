package routing

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
)

// CanonicalJSON is the stable document bytes used for storage and sha256.
func CanonicalJSON(doc Document) ([]byte, error) {
	if doc.Version == 0 {
		doc.Version = 1
	}
	if doc.Rules == nil {
		doc.Rules = []Rule{}
	}
	return json.Marshal(doc)
}

// Sum hashes canonical JSON.
func Sum(doc Document) (sum string, size int, err error) {
	raw, err := CanonicalJSON(doc)
	if err != nil {
		return "", 0, err
	}
	digest := sha256.Sum256(raw)
	return hex.EncodeToString(digest[:]), len(raw), nil
}

// FormatText renders a document as editable lines. Logical rules are JSON
// so a round trip through Parse keeps them.
func FormatText(doc Document) string {
	var b strings.Builder
	for _, rule := range doc.Rules {
		if rule.Type == "logical" {
			raw, err := json.Marshal(rule)
			if err != nil {
				continue
			}
			b.Write(raw)
			b.WriteByte('\n')
			continue
		}
		write := func(prefix string, values []string) {
			for _, value := range values {
				b.WriteString(prefix)
				b.WriteString(value)
				b.WriteByte('\n')
			}
		}
		write("DOMAIN,", rule.Domain)
		write("DOMAIN-SUFFIX,", rule.DomainSuffix)
		write("DOMAIN-KEYWORD,", rule.DomainKeyword)
		write("DOMAIN-REGEX,", rule.DomainRegex)
		write("IP-CIDR,", rule.IPCIDR)
		write("GEOSITE,", rule.Geosite)
		write("GEOIP,", rule.GeoIP)
		for _, port := range rule.Port {
			fmt.Fprintf(&b, "DST-PORT,%d\n", port)
		}
		for _, rang := range rule.PortRange {
			b.WriteString("DST-PORT,")
			b.WriteString(strings.ReplaceAll(rang, ":", "-"))
			b.WriteByte('\n')
		}
		for _, network := range rule.Network {
			b.WriteString("NETWORK,")
			b.WriteString(network)
			b.WriteByte('\n')
		}
	}
	return b.String()
}

// Flatten lists every leaf matcher. Logical rules contribute their children.
// Callers use it for entry browsing and for "covered by an earlier rule".
func Flatten(doc Document) []Sample {
	out := []Sample{}
	var walk func(Rule)
	walk = func(rule Rule) {
		if rule.Type == "logical" {
			for _, child := range rule.Rules {
				walk(child)
			}
			return
		}
		add := func(kind string, values []string) {
			for _, value := range values {
				out = append(out, Sample{Type: kind, Value: value})
			}
		}
		add("domain", rule.Domain)
		add("domain_suffix", rule.DomainSuffix)
		add("domain_keyword", rule.DomainKeyword)
		add("domain_regex", rule.DomainRegex)
		add("ip_cidr", rule.IPCIDR)
		add("geosite", rule.Geosite)
		add("geoip", rule.GeoIP)
		add("port_range", rule.PortRange)
		add("network", rule.Network)
		for _, port := range rule.Port {
			out = append(out, Sample{Type: "port", Value: strconv.Itoa(port)})
		}
	}
	for _, rule := range doc.Rules {
		walk(rule)
	}
	return out
}
