package subconv

import "qingzhou/internal/routing"

// applyClashOverlay inserts overlay rules after the template rules and before
// the CN profile rules (which the caller appends next). An empty compilation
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
	for _, line := range out.Clash {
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
// sets they reference. Existing template rules, including geosite-ads, stay
// ahead of the overlay. CN profile rules are appended by the caller.
// Remote sets still carry download_detour here; applySingboxClientProfile
// rewrites that dial once every set is in the document.
func applySingboxOverlay(doc map[string]any, bundle *routing.Bundle, hasAI bool) {
	if bundle == nil || bundle.Empty() {
		return
	}
	out := bundle.Compile(routing.Target{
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
	rules = append(rules, out.SingboxRules...)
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
