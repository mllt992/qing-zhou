package themes

import (
	"fmt"
	"strconv"
	"strings"

	"qingzhou/internal/version"
)

// PanelCapabilities is the single list of optional panel features themes can
// probe. apiContract stays at SupportedAPIContract; this map is additive.
// routing_rules 1 is the admin rule library, the subscription overlay, and
// the logged-in user API under /api/user/routing. Themes that see 1 can call
// that API. Import preview, hosted rule-set files, and the panel-hosted
// pages are later phases of the same capability; a 404 on one of those
// paths means that phase is not in this build.
var PanelCapabilities = map[string]int{
	"routing_rules": 1,
}

// ErrCapability is returned when a theme requires a panel capability this
// build does not provide. Install, activation, and trial all refuse it.
var ErrCapability = fmt.Errorf("主题需要的面板能力当前版本不提供")

// Compat is the precomputed theme/panel fit shown on the appearance page.
type Compat struct {
	RoutingRules string   `json:"routing_rules"`
	Blocked      bool     `json:"blocked"`
	Warnings     []string `json:"warnings"`
}

// EvaluateCompat compares a theme's declared UI support and hard requirements
// with this panel. Unknown required capabilities block. A missing routing UI
// is a warning, not a block. minQingzhou only warns, and only for a parseable
// release newer than a non-dev panel.
func EvaluateCompat(capabilities, requires map[string]int, minQingzhou string) Compat {
	out := Compat{RoutingRules: "missing", Warnings: []string{}}
	implemented := capabilities["routing_rules"]
	panel := PanelCapabilities["routing_rules"]
	switch {
	case implemented <= 0:
		out.RoutingRules = "missing"
		out.Warnings = append(out.Warnings, "未适配分流规则界面")
	case implemented > panel:
		out.RoutingRules = "newer"
		out.Warnings = append(out.Warnings, "主题适配的分流接口比当前面板新，部分功能将自动隐藏")
	default:
		out.RoutingRules = "ok"
	}
	for name := range capabilities {
		if _, known := PanelCapabilities[name]; !known && capabilities[name] > 0 {
			out.Warnings = append(out.Warnings, "主题声明了当前面板不认识的能力："+name)
		}
	}
	if err := CheckRequired(requires); err != nil {
		out.Blocked = true
		out.Warnings = append(out.Warnings, err.Error())
	}
	if warning := minQingzhouWarning(minQingzhou); warning != "" {
		out.Warnings = append(out.Warnings, warning)
	}
	return out
}

// CheckRequired rejects a theme that declares a hard dependency this panel
// cannot satisfy. The error text is safe to show to an administrator.
func CheckRequired(requires map[string]int) error {
	for name, need := range requires {
		if need <= 0 {
			continue
		}
		have, ok := PanelCapabilities[name]
		if !ok {
			return fmt.Errorf("%w: 主题需要面板能力 %s ≥ %d，当前面板不提供，请先升级轻舟（当前 %s）", ErrCapability, name, need, version.Current())
		}
		if need > have {
			return fmt.Errorf("%w: 主题需要面板能力 %s ≥ %d，当前面板提供 %d，请先升级轻舟（当前 %s）", ErrCapability, name, need, have, version.Current())
		}
	}
	return nil
}

func minQingzhouWarning(min string) string {
	min = strings.TrimSpace(min)
	if min == "" || version.IsDev() || !semverLike(min) || !semverLike(version.Current()) {
		return ""
	}
	if version.Compare(version.Current(), min) < 0 {
		return fmt.Sprintf("主题标注适配轻舟 ≥ %s，当前为 %s", min, version.Current())
	}
	return ""
}

func semverLike(v string) bool {
	v = strings.TrimPrefix(strings.TrimSpace(v), "v")
	if v == "" {
		return false
	}
	parts := strings.FieldsFunc(v, func(r rune) bool { return r == '.' })
	if len(parts) == 0 || len(parts) > 4 {
		return false
	}
	for _, part := range parts {
		if part == "" {
			return false
		}
		if _, err := strconv.Atoi(part); err != nil {
			return false
		}
	}
	return true
}

// Annotate sets Compat on an installed theme from its manifest fields.
func (it *InstalledTheme) Annotate() {
	if it == nil {
		return
	}
	c := EvaluateCompat(it.Capabilities, it.RequiresCapabilities, it.MinQingzhou)
	it.Compat = &c
}

// WithCompat returns a shallow copy of the catalog whose releases carry Compat.
// The cached catalog is not mutated.
func WithCompat(cat Catalog) Catalog {
	themes := make([]CatalogTheme, len(cat.Themes))
	for i, theme := range cat.Themes {
		rels := make([]CatalogRelease, len(theme.Releases))
		copy(rels, theme.Releases)
		for j := range rels {
			c := EvaluateCompat(rels[j].Capabilities, rels[j].RequiresCapabilities, rels[j].MinQingzhou)
			rels[j].Compat = &c
		}
		theme.Releases = rels
		themes[i] = theme
	}
	cat.Themes = themes
	return cat
}
