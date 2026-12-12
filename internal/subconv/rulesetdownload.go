package subconv

import (
	"regexp"
	"strings"

	"qingzhou/internal/sbver"
)

// RuleSetDownload selects the sing-box subscription document for remote
// rule-set downloads and the cache fields 1.16 removes.
//
// One JSON document cannot satisfy every client still in use:
//
//   - sing-box 1.12 and 1.13 accept download_detour and reject unknown
//     http_client / store_dns fields.
//   - sing-box 1.14 deprecated download_detour, independent_cache and
//     store_rdrc, and added http_client plus store_dns. Putting download_detour
//     and http_client on the same rule-set is a hard error ("http_client is
//     conflict with deprecated download_detour field"), not a warning.
//   - sing-box 1.16 removes download_detour, the implicit default HTTP client,
//     independent_cache and store_rdrc. A document that still contains them
//     fails to load.
//
// The 1.14 replacements (per-set http_client, omitting independent_cache, and
// store_dns in place of store_rdrc) are valid from 1.14.0 through 1.16. That
// is the document emitted for a client whose version is 1.14 or newer.
//
// The legacy document is what subscriptions emit today and what 1.12 and 1.13
// still load. It stays the default when the client version is missing or below
// 1.14, so those clients keep working. Official clients advertise a version
// (SFA/1.16.0, sing-box 1.14.4, …); ?rule_set_download=http forces the 1.14–1.16
// document when a 1.16 client does not.
//
// https://sing-box.sagernet.org/deprecated/
// https://sing-box.sagernet.org/migration/#migrate-independent-dns-cache
// https://sing-box.sagernet.org/migration/#migrate-store_rdrc
type RuleSetDownload int

const (
	// RuleSetDownloadLegacy keeps download_detour, independent_cache and
	// store_rdrc. Valid on sing-box 1.12 through 1.15.
	RuleSetDownloadLegacy RuleSetDownload = iota
	// RuleSetDownloadHTTPClient writes per-set http_client and the 1.14 cache
	// replacements. Valid on sing-box 1.14.0 through 1.16.
	RuleSetDownloadHTTPClient
)

// singboxHTTPClientMinVersion is the first stable release that accepts
// http_client and store_dns. 1.13.x rejects both as unknown fields.
const singboxHTTPClientMinVersion = "1.14.0"

var (
	singboxAppVersion   = regexp.MustCompile(`(?i)(?:^|[^a-z0-9])(?:sfa|sfi|sfm|sft)/v?(\d+\.\d+(?:\.\d+)?)`)
	singboxNamedVersion = regexp.MustCompile(`(?i)(?:sing-box|singbox)[/ ]v?(\d+\.\d+(?:\.\d+)?)`)
)

// RuleSetDownloadForUA reports which document a sing-box client can load.
// An unversioned or non-sing-box User-Agent stays on the legacy document.
// Pre-release suffixes are ignored by sbver.Compare, so 1.14.0-alpha.1 is
// treated as 1.14.0; current clients are stable releases or late alphas.
func RuleSetDownloadForUA(ua string) RuleSetDownload {
	version, ok := singboxClientVersion(ua)
	if !ok {
		return RuleSetDownloadLegacy
	}
	if sbver.Compare(version, singboxHTTPClientMinVersion) >= 0 {
		return RuleSetDownloadHTTPClient
	}
	return RuleSetDownloadLegacy
}

// ResolveRuleSetDownload lets ?rule_set_download override User-Agent detection.
// http / http_client select the 1.14–1.16 document. legacy / detour keep the
// 1.12 document. Any other value, including empty, follows the User-Agent.
func ResolveRuleSetDownload(query, ua string) RuleSetDownload {
	switch strings.ToLower(strings.TrimSpace(query)) {
	case "http", "http_client":
		return RuleSetDownloadHTTPClient
	case "legacy", "detour":
		return RuleSetDownloadLegacy
	default:
		return RuleSetDownloadForUA(ua)
	}
}

func singboxClientVersion(ua string) (string, bool) {
	if m := singboxAppVersion.FindStringSubmatch(ua); len(m) == 2 {
		return m[1], true
	}
	if m := singboxNamedVersion.FindStringSubmatch(ua); len(m) == 2 {
		return m[1], true
	}
	return "", false
}

// applySingboxClientProfile rewrites every remote rule-set dial and the cache
// fields that 1.16 removes. It runs after the template, overlay, CN profile and
// AI rule-set have been assembled, so each of those emitters is covered even
// when it still writes download_detour.
func applySingboxClientProfile(doc map[string]any, mode RuleSetDownload) {
	modern := mode == RuleSetDownloadHTTPClient
	rewriteRemoteRuleSets(doc, modern)
	rewriteCacheFields(doc, modern)
	if modern {
		return
	}
	// http_clients and route.default_http_client arrived in 1.14. A 1.12 client
	// rejects the whole document if an admin template left them in.
	delete(doc, "http_clients")
	if route, ok := doc["route"].(map[string]any); ok {
		delete(route, "default_http_client")
	}
}

func rewriteRemoteRuleSets(doc map[string]any, modern bool) {
	route, _ := doc["route"].(map[string]any)
	if route == nil {
		return
	}
	for _, set := range mapSlice(route["rule_set"]) {
		if !isRemoteRuleSet(set) {
			continue
		}
		if modern {
			if !httpClientPresent(set) {
				set["http_client"] = map[string]any{"detour": remoteDetour(set)}
			}
			// 1.14 rejects the pair. 1.16 rejects download_detour on its own.
			delete(set, "download_detour")
			continue
		}
		if httpClientPresent(set) {
			if detour, _ := set["download_detour"].(string); detour == "" {
				set["download_detour"] = remoteDetour(set)
			}
			delete(set, "http_client")
		}
	}
}

func rewriteCacheFields(doc map[string]any, modern bool) {
	if modern {
		if dns, ok := doc["dns"].(map[string]any); ok {
			delete(dns, "independent_cache")
		}
	}
	exp, _ := doc["experimental"].(map[string]any)
	if exp == nil {
		return
	}
	cache, _ := exp["cache_file"].(map[string]any)
	if cache == nil {
		return
	}
	if modern {
		// store_dns persists the DNS cache and exists since 1.14.0. store_rdrc
		// is removed in 1.16, so the 1.14–1.16 document cannot keep it.
		if truthy(cache["store_rdrc"]) {
			if _, ok := cache["store_dns"]; !ok {
				cache["store_dns"] = true
			}
		}
		delete(cache, "store_rdrc")
		return
	}
	// store_dns is unknown before 1.14. Fold a true value back into store_rdrc,
	// which those clients already honor.
	if truthy(cache["store_dns"]) {
		if _, ok := cache["store_rdrc"]; !ok {
			cache["store_rdrc"] = true
		}
	}
	delete(cache, "store_dns")
}

func isRemoteRuleSet(set map[string]any) bool {
	switch typ, _ := set["type"].(string); typ {
	case "remote":
		return true
	case "inline", "local":
		return false
	default:
		url, _ := set["url"].(string)
		return url != ""
	}
}

func httpClientPresent(set map[string]any) bool {
	switch client := set["http_client"].(type) {
	case nil:
		return false
	case string:
		return client != ""
	case map[string]any:
		return len(client) > 0
	default:
		return true
	}
}

// remoteDetour preserves an explicit dial. A tag-only http_client has no
// outbound name; the panel's proxy selector is the same dial the legacy
// emitters use.
func remoteDetour(set map[string]any) string {
	if detour, ok := set["download_detour"].(string); ok && detour != "" {
		return detour
	}
	if client, ok := set["http_client"].(map[string]any); ok {
		if detour, ok := client["detour"].(string); ok && detour != "" {
			return detour
		}
	}
	return tagProxy
}

func truthy(v any) bool {
	on, ok := v.(bool)
	return ok && on
}
