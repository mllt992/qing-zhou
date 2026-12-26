package subconv

import (
	"slices"
	"strings"

	"qingzhou/internal/routing"
)

// Keep unrelated template setup in place. In particular a sing-box sniff
// and DNS hijack must run before matching any domain allowlist.
func clashTemplateBlock(rule any) bool {
	line, ok := rule.(string)
	if !ok {
		return false
	}
	fields := strings.Split(line, ",")
	i := len(fields) - 1
	if strings.EqualFold(strings.TrimSpace(fields[i]), "no-resolve") {
		i--
	}
	if i < 1 {
		return false
	}
	switch strings.ToUpper(strings.TrimSpace(fields[i])) {
	case "REJECT", "REJECT-DROP", "REJECT-TINYGIF", "REJECT-NO-DROP":
		return true
	}
	return false
}

// applyClashOverlay inserts explicit passes before the first template
// rejection and ordinary rules after the template. An empty compilation
// does not assign doc["rules"], so the bytes stay on the historical path.
func applyClashOverlay(doc map[string]any, bundle *routing.Bundle, primary string, hasAI bool) {
	if bundle == nil || bundle.Empty() {
		return
	}
	out := bundle.Compile(routing.Target{
		ClashProxy:   primary,
		ClashAI:      grpAIClash,
		SingboxProxy: tagProxy,
		SingboxAI:    tagAI,
		HasAI:        hasAI,
		AssetBase:    bundle.AssetBase,
	})
	if len(out.Clash) == 0 && len(out.ClashProviders) == 0 {
		return
	}
	rules, _ := doc["rules"].([]any)
	if n := out.ClashBeforeBlock; n > 0 {
		at := slices.IndexFunc(rules, clashTemplateBlock)
		if at < 0 {
			at = len(rules)
		}
		pre := make([]any, n)
		for i, line := range out.Clash[:n] {
			pre[i] = line
		}
		rules = slices.Insert(rules, at, pre...)
	}
	for _, line := range out.Clash[out.ClashBeforeBlock:] {
		rules = append(rules, line)
	}
	doc["rules"] = rules
	if len(out.ClashProviders) > 0 {
		providers, _ := doc["rule-providers"].(map[string]any)
		if providers == nil {
			providers = map[string]any{}
		}
		for tag, provider := range out.ClashProviders {
			providers[tag] = provider
		}
		doc["rule-providers"] = providers
	}
}

// applySingboxOverlay appends action-based route rules and any remote rule
// sets they reference. Only explicit passes precede template rejections.
// CN profile rules are appended by the caller.
// Remote sets still carry download_detour here; applySingboxClientProfile
// rewrites that dial once every set is in the document.
func applySingboxOverlay(doc map[string]any, bundle *routing.Bundle, hasAI bool, trace func(routing.PolicyRule, []map[string]any)) {
	if bundle == nil || bundle.Empty() {
		return
	}
	out := bundle.Compile(routing.Target{
		Trace:        trace,
		ClashProxy:   grpSelectClash,
		ClashAI:      grpAIClash,
		SingboxProxy: tagProxy,
		SingboxAI:    tagAI,
		HasAI:        hasAI,
		AssetBase:    bundle.AssetBase,
	})
	if len(out.SingboxRules) == 0 {
		return
	}
	route, _ := doc["route"].(map[string]any)
	if route == nil {
		route = map[string]any{}
		doc["route"] = route
	}
	rules := mapSlice(route["rules"])
	if n := out.SingboxBeforeBlock; n > 0 {
		at := slices.IndexFunc(rules, func(r map[string]any) bool {
			return r["action"] == "reject" || r["outbound"] == "block"
		})
		if at < 0 {
			at = len(rules)
		}
		rules = slices.Insert(rules, at, out.SingboxRules[:n]...)
	}
	rules = append(rules, out.SingboxRules[out.SingboxBeforeBlock:]...)
	route["rules"] = rules
	if len(out.SingboxSets) == 0 {
		return
	}
	sets := mapSlice(route["rule_set"])
	seen := map[string]bool{}
	for _, set := range sets {
		if tag, _ := set["tag"].(string); tag != "" {
			seen[tag] = true
		}
	}
	for _, set := range out.SingboxSets {
		tag, _ := set["tag"].(string)
		if tag != "" && seen[tag] {
			continue
		}
		if tag != "" {
			seen[tag] = true
		}
		sets = append(sets, set)
	}
	route["rule_set"] = sets
}
