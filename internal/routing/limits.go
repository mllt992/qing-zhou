package routing

// Suggested defaults from the routing design. Administrators may lower or
// raise them up to the hard caps. Manual paste stays at ManualEntryCap until
// the hosted rule-set endpoint exists; a larger list would be inlined into
// every subscription.
const (
	ManualEntryCap = 2000

	DefaultUserRuleSets     = 20
	DefaultUserEntries      = 20000
	DefaultUserImportBytes  = 1 << 20
	DefaultUserURLPerHour   = 10
	DefaultAdminRuleSets    = 500
	DefaultAdminEntries     = 200000
	DefaultAdminImportBytes = 5 << 20
	HardMaxImportBytes      = 8 << 20
	HardAdminRuleSets       = 5000
	HardAdminEntries        = 1000000
	HardUserRuleSets        = 500
	HardUserEntries         = 200000
	HardURLImportsPerHour   = 1000
)

// Limits is the quota document stored in settings.
type Limits struct {
	User  Quota `json:"user"`
	Admin Quota `json:"admin"`
}

// Quota is one side of the limit table.
type Quota struct {
	MaxRuleSets       int `json:"max_rule_sets"`
	MaxEntries        int `json:"max_entries"`
	MaxImportBytes    int `json:"max_import_bytes"`
	URLImportsPerHour int `json:"url_imports_per_hour,omitempty"`
}

// DefaultLimits returns the design's suggested quotas.
func DefaultLimits() Limits {
	return Limits{
		User: Quota{
			MaxRuleSets:       DefaultUserRuleSets,
			MaxEntries:        DefaultUserEntries,
			MaxImportBytes:    DefaultUserImportBytes,
			URLImportsPerHour: DefaultUserURLPerHour,
		},
		Admin: Quota{
			MaxRuleSets:    DefaultAdminRuleSets,
			MaxEntries:     DefaultAdminEntries,
			MaxImportBytes: DefaultAdminImportBytes,
		},
	}
}

// NormalizeLimits fills zeros with defaults, then checks hard caps.
// The returned error is a Chinese message safe to show to an administrator.
func NormalizeLimits(in Limits) (Limits, string) {
	def := DefaultLimits()
	if in.User.MaxRuleSets == 0 {
		in.User.MaxRuleSets = def.User.MaxRuleSets
	}
	if in.User.MaxEntries == 0 {
		in.User.MaxEntries = def.User.MaxEntries
	}
	if in.User.MaxImportBytes == 0 {
		in.User.MaxImportBytes = def.User.MaxImportBytes
	}
	if in.User.URLImportsPerHour == 0 {
		in.User.URLImportsPerHour = def.User.URLImportsPerHour
	}
	if in.Admin.MaxRuleSets == 0 {
		in.Admin.MaxRuleSets = def.Admin.MaxRuleSets
	}
	if in.Admin.MaxEntries == 0 {
		in.Admin.MaxEntries = def.Admin.MaxEntries
	}
	if in.Admin.MaxImportBytes == 0 {
		in.Admin.MaxImportBytes = def.Admin.MaxImportBytes
	}
	in.Admin.URLImportsPerHour = 0

	check := func(name string, v, min, max int) string {
		if v < min || v > max {
			return name
		}
		return ""
	}
	if field := check("用户规则集数量", in.User.MaxRuleSets, 1, HardUserRuleSets); field != "" {
		return in, field + "超出允许范围"
	}
	if field := check("用户条目数", in.User.MaxEntries, 1, HardUserEntries); field != "" {
		return in, field + "超出允许范围"
	}
	if field := check("用户导入大小", in.User.MaxImportBytes, 1, HardMaxImportBytes); field != "" {
		return in, "单次导入不能超过 8 MiB"
	}
	if field := check("用户 URL 导入次数", in.User.URLImportsPerHour, 1, HardURLImportsPerHour); field != "" {
		return in, field + "超出允许范围"
	}
	if field := check("管理员规则集数量", in.Admin.MaxRuleSets, 1, HardAdminRuleSets); field != "" {
		return in, field + "超出允许范围"
	}
	if field := check("管理员条目数", in.Admin.MaxEntries, 1, HardAdminEntries); field != "" {
		return in, field + "超出允许范围"
	}
	if in.Admin.MaxImportBytes < 1 || in.Admin.MaxImportBytes > HardMaxImportBytes {
		return in, "单次导入不能超过 8 MiB"
	}
	if in.User.MaxRuleSets > in.Admin.MaxRuleSets || in.User.MaxEntries > in.Admin.MaxEntries || in.User.MaxImportBytes > in.Admin.MaxImportBytes {
		return in, "用户限额不能高于管理员限额"
	}
	return in, ""
}

// ManualCap is how many entries a paste can save in this phase.
func ManualCap(adminMaxEntries int) int {
	if adminMaxEntries <= 0 || adminMaxEntries > ManualEntryCap {
		return ManualEntryCap
	}
	return adminMaxEntries
}
