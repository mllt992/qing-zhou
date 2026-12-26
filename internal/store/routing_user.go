package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"qingzhou/internal/routing"
)

// userVersionScale packs the shared library version and a per-user revision
// into the single integer the user API returns. Two users toggling their own
// rules do not collide; an admin edit changes the library half, so a stale
// user tab gets 409 and reloads.
const userVersionScale int64 = 1_000_000_000

func routingUserRevKey(userID int64) string {
	return "routing_user_rev:" + strconv.FormatInt(userID, 10)
}

func composeUserVersion(library, rev int64) int64 {
	if library < 0 {
		library = 0
	}
	if rev < 0 {
		rev = 0
	}
	return library*userVersionScale + rev
}

func userRevOf(q interface {
	QueryRow(string, ...any) *sql.Row
}, userID int64) int64 {
	var raw string
	err := q.QueryRow(`SELECT value FROM settings WHERE key=?`, routingUserRevKey(userID)).Scan(&raw)
	if err != nil {
		return 0
	}
	n, err := strconv.ParseInt(strings.TrimSpace(raw), 10, 64)
	if err != nil || n < 0 {
		return 0
	}
	return n
}

func userVersionOf(q interface {
	QueryRow(string, ...any) *sql.Row
}, userID int64) (int64, error) {
	lib, err := routingVersionOf(q)
	if err != nil {
		return 0, err
	}
	return composeUserVersion(lib, userRevOf(q, userID)), nil
}

func expectUserVersion(tx *sql.Tx, userID, expected int64) error {
	cur, err := userVersionOf(tx, userID)
	if err != nil {
		return err
	}
	if cur != expected {
		return routingErr(409, "规则已被修改，请刷新后重试")
	}
	return nil
}

func bumpUserRev(tx *sql.Tx, userID int64) (int64, error) {
	lib, err := routingVersionOf(tx)
	if err != nil {
		return 0, err
	}
	rev := userRevOf(tx, userID) + 1
	if rev >= userVersionScale {
		return 0, routingErr(500, "版本号已用尽，请联系管理员")
	}
	_, err = tx.Exec(`INSERT INTO settings(key,value) VALUES(?,?)
		ON CONFLICT(key) DO UPDATE SET value=excluded.value`, routingUserRevKey(userID), strconv.FormatInt(rev, 10))
	if err != nil {
		return 0, err
	}
	return composeUserVersion(lib, rev), nil
}

// UserRoutingPermissions is what the signed-in user is allowed to change.
type UserRoutingPermissions struct {
	UserRules     bool `json:"user_rules"`
	UserImport    bool `json:"user_import"`
	UserURLImport bool `json:"user_url_import"`
}

// UserRoutingLimits is the user side of the quota document.
type UserRoutingLimits struct {
	MaxRuleSets       int `json:"max_rule_sets"`
	MaxEntries        int `json:"max_entries"`
	MaxImportBytes    int `json:"max_import_bytes"`
	URLImportsPerHour int `json:"url_imports_per_hour"`
}

// UserAdminRule is one administrator rule as a user sees it.
type UserAdminRule struct {
	Audience    routing.Audience `json:"audience"`
	ID          int64            `json:"id"`
	RuleSetID   int64            `json:"rule_set_id"`
	Name        string           `json:"name"`
	Description string           `json:"description"`
	Action      string           `json:"action"`
	Control     string           `json:"control"`
	Enabled     bool             `json:"enabled"`
	EntryCount  int              `json:"entry_count"`
	Source      string           `json:"source"`
	PresetKey   string           `json:"preset_key,omitempty"`
	Opaque      bool             `json:"opaque"`
}

// UserOwnRule is one rule the user created.
type UserOwnRule struct {
	ID          int64  `json:"id"`
	RuleSetID   int64  `json:"rule_set_id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Action      string `json:"action"`
	Enabled     bool   `json:"enabled"`
	SortOrder   int    `json:"sort_order"`
	EntryCount  int    `json:"entry_count"`
	SourceKind  string `json:"source_kind"`
	FetchError  string `json:"fetch_error"`
	Opaque      bool   `json:"opaque"`
	Text        string `json:"text,omitempty"`
}

// UserRoutingView is GET /api/user/routing. HasAINodes is filled by the API,
// which knows which nodes this account can actually use.
type UserRoutingView struct {
	Version     int64                  `json:"version"`
	Enabled     bool                   `json:"enabled"`
	Permissions UserRoutingPermissions `json:"permissions"`
	Limits      UserRoutingLimits      `json:"limits"`
	Usage       struct {
		RuleSets int `json:"rule_sets"`
	} `json:"usage"`
	HasAINodes bool            `json:"has_ai_nodes"`
	AppliesTo  []string        `json:"applies_to"`
	AdminRules []UserAdminRule `json:"admin_rules"`
	MyRules    []UserOwnRule   `json:"my_rules"`
}

// UserRuleWrite creates or updates one of the caller's own rules.
type UserRuleWrite struct {
	Version        int64   `json:"version"`
	Name           string  `json:"name"`
	Description    *string `json:"description"`
	Text           *string `json:"text"`
	Format         string  `json:"format"`
	Action         string  `json:"action"`
	Enabled        *bool   `json:"enabled"`
	AllowDuplicate bool    `json:"allow_duplicate"`
}

// UserEntries is one page of matchers.
type UserEntries struct {
	Total  int              `json:"total"`
	Items  []routing.Sample `json:"items"`
	Opaque bool             `json:"opaque"`
}

// UserEffectiveItem is one row of the effective list. It carries no config.
type UserEffectiveItem struct {
	Audience *routing.Audience `json:"audience,omitempty"`
	PolicyID int64             `json:"policy_id"`
	Name     string            `json:"name"`
	Action   string            `json:"action"`
	Tier     string            `json:"tier"`
	Status   string            `json:"status"`
	Reason   string            `json:"reason"`

	// Priority entries identify their exact match, even in mixed policies.
	BeforeBlock bool   `json:"before_block,omitempty"`
	Match       string `json:"match,omitempty"`
}

// UserEffective is the ordered result for one subscription profile.
type UserEffective struct {
	Profile string              `json:"profile"`
	Applies bool                `json:"applies"`
	Note    string              `json:"note,omitempty"`
	Items   []UserEffectiveItem `json:"items"`
}

// UserRouting returns the page payload for one user. Disabled admin rules are
// omitted; the caller's own rules stay visible even when self-built rules are
// paused.
func (s *Store) UserRouting(userID int64) (UserRoutingView, error) {
	var view UserRoutingView
	view.AdminRules = []UserAdminRule{}
	view.MyRules = []UserOwnRule{}
	view.AppliesTo = []string{"cn-direct", "legacy"}
	version, err := userVersionOf(s.db, userID)
	if err != nil {
		return view, err
	}
	view.Version = version
	settings, err := s.LoadRoutingSettings()
	if err != nil {
		return view, err
	}
	view.Enabled = settings.OverlayEnabled
	view.Permissions = UserRoutingPermissions{
		UserRules:     settings.UserRulesEnabled,
		UserImport:    settings.UserImportEnabled,
		UserURLImport: settings.UserURLImportEnabled,
	}
	view.Limits = UserRoutingLimits{
		MaxRuleSets:       settings.Limits.User.MaxRuleSets,
		MaxEntries:        settings.Limits.User.MaxEntries,
		MaxImportBytes:    settings.Limits.User.MaxImportBytes,
		URLImportsPerHour: settings.Limits.User.URLImportsPerHour,
	}
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM routing_rule_sets WHERE owner_type='user' AND owner_user_id=?`, userID).Scan(&view.Usage.RuleSets); err != nil {
		return view, err
	}
	prefs, err := s.userPrefs(userID)
	if err != nil {
		return view, err
	}
	rows, err := s.db.Query(`SELECT p.id, p.rule_set_id, rs.name, rs.description, p.action, p.user_control,
		rs.entry_count, rs.source_kind, rs.preset_key, rs.opaque, `+routingAudienceCols+`
		FROM routing_policies p
		JOIN routing_rule_sets rs ON rs.id=p.rule_set_id
		WHERE p.owner_type='admin' AND p.enabled=1 AND `+routingEligible+`
		ORDER BY CASE p.tier WHEN 'admin_locked' THEN 0 ELSE 1 END, p.sort_order, p.id`, userID, userID)
	if err != nil {
		return view, err
	}
	defer rows.Close()
	for rows.Next() {
		var item UserAdminRule
		var control, sourceKind string
		var opaque int
		if err := rows.Scan(&item.ID, &item.RuleSetID, &item.Name, &item.Description, &item.Action, &control,
			&item.EntryCount, &sourceKind, &item.PresetKey, &opaque, &item.Audience.Kind, &item.Audience.ID, &item.Audience.Name); err != nil {
			return view, err
		}
		item.Opaque = opaque != 0
		item.Control, item.Enabled = userControlView(control, item.ID, prefs)
		if sourceKind == "preset" || item.PresetKey != "" {
			item.Source = "preset"
		} else {
			item.Source = "admin"
		}
		view.AdminRules = append(view.AdminRules, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return view, err
	}
	if err := rows.Close(); err != nil {
		return view, err
	}
	mine, err := s.db.Query(`SELECT p.id, p.rule_set_id, rs.name, rs.description, p.action, p.enabled, p.sort_order,
		rs.entry_count, rs.source_kind, rs.fetch_error, rs.opaque
		FROM routing_policies p
		JOIN routing_rule_sets rs ON rs.id=p.rule_set_id
		WHERE p.owner_type='user' AND p.owner_user_id=?
		ORDER BY p.sort_order, p.id`, userID)
	if err != nil {
		return view, err
	}
	defer mine.Close()
	for mine.Next() {
		item, err := scanOwnRule(mine, false)
		if err != nil {
			return view, err
		}
		view.MyRules = append(view.MyRules, item)
	}
	return view, mine.Err()
}

func userControlView(control string, policyID int64, prefs map[int64]bool) (string, bool) {
	switch control {
	case "optional_on":
		if on, ok := prefs[policyID]; ok {
			return "optional", on
		}
		return "optional", true
	case "optional_off":
		if on, ok := prefs[policyID]; ok {
			return "optional", on
		}
		return "optional", false
	case "locked_off":
		return "locked", false
	default:
		return "locked", true
	}
}

func (s *Store) userPrefs(userID int64) (map[int64]bool, error) {
	prefs := map[int64]bool{}
	rows, err := s.db.Query(`SELECT policy_id, enabled FROM routing_user_prefs WHERE user_id=?`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var on int
		if err := rows.Scan(&id, &on); err != nil {
			return nil, err
		}
		prefs[id] = on != 0
	}
	return prefs, rows.Err()
}

func scanOwnRule(rows *sql.Rows, withText bool) (UserOwnRule, error) {
	var item UserOwnRule
	var enabled, opaque int
	var content string
	dest := []any{&item.ID, &item.RuleSetID, &item.Name, &item.Description, &item.Action, &enabled, &item.SortOrder,
		&item.EntryCount, &item.SourceKind, &item.FetchError, &opaque}
	if withText {
		dest = append(dest, &content)
	}
	if err := rows.Scan(dest...); err != nil {
		return item, err
	}
	item.Enabled = enabled != 0
	item.Opaque = opaque != 0
	if withText && !item.Opaque && item.EntryCount <= routing.ManualEntryCap && content != "" {
		var doc routing.Document
		if json.Unmarshal([]byte(content), &doc) == nil {
			item.Text = routing.FormatText(doc)
		}
	}
	return item, nil
}

// SetUserRoutingPref stores an optional-rule switch. Locked rules are rejected
// even if a preference row already exists; the renderer ignores those rows.
func (s *Store) SetUserRoutingPref(userID, policyID int64, enabled bool, version int64) (int64, error) {
	var next int64
	err := s.routingTx(func(tx *sql.Tx) error {
		if err := expectUserVersion(tx, userID, version); err != nil {
			return err
		}
		var owner, control string
		var on int
		err := tx.QueryRow(`SELECT owner_type, user_control, enabled FROM routing_policies p WHERE id=? AND `+routingEligible, policyID, userID, userID).Scan(&owner, &control, &on)
		if errors.Is(err, sql.ErrNoRows) || owner != "admin" {
			return routingErr(404, "规则不存在")
		}
		if err != nil {
			return err
		}
		if on == 0 {
			return routingErr(400, "这条规则已不可用")
		}
		if control != "optional_on" && control != "optional_off" {
			return routingErr(400, "管理员设定，不能修改")
		}
		val := 0
		if enabled {
			val = 1
		}
		if _, err := tx.Exec(`INSERT INTO routing_user_prefs(user_id, policy_id, enabled, updated_at) VALUES(?,?,?,?)
			ON CONFLICT(user_id, policy_id) DO UPDATE SET enabled=excluded.enabled, updated_at=excluded.updated_at`,
			userID, policyID, val, time.Now().Unix()); err != nil {
			return err
		}
		next, err = bumpUserRev(tx, userID)
		return err
	})
	return next, err
}

// CreateUserRoutingRule adds a rule owned by the user. It does nothing when
// self-built rules are switched off.
func (s *Store) CreateUserRoutingRule(userID int64, in UserRuleWrite) (int64, int64, error) {
	var id, version int64
	err := s.routingTx(func(tx *sql.Tx) error {
		if err := requireUserRules(tx); err != nil {
			return err
		}
		if err := expectUserVersion(tx, userID, in.Version); err != nil {
			return err
		}
		setID, err := s.insertUserRuleSet(tx, userID, in)
		if err != nil {
			return err
		}
		policyID, err := insertUserPolicy(tx, userID, setID, in)
		if err != nil {
			return err
		}
		id = policyID
		version, err = bumpUserRev(tx, userID)
		return err
	})
	return id, version, err
}

// UpdateUserRoutingRule changes one of the caller's rules.
func (s *Store) UpdateUserRoutingRule(userID, policyID int64, in UserRuleWrite) (int64, error) {
	var version int64
	err := s.routingTx(func(tx *sql.Tx) error {
		if err := requireUserRules(tx); err != nil {
			return err
		}
		if err := expectUserVersion(tx, userID, in.Version); err != nil {
			return err
		}
		setID, err := loadOwnPolicy(tx, userID, policyID)
		if err != nil {
			return err
		}
		if in.Text != nil {
			if _, err := s.replaceUserContent(tx, userID, setID, in); err != nil {
				return err
			}
		} else if strings.TrimSpace(in.Name) != "" || in.Description != nil {
			if _, err := s.renameUserSet(tx, userID, setID, in); err != nil {
				return err
			}
		}
		action, enabled, err := nextUserPolicy(tx, policyID, in)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(`UPDATE routing_policies SET action=?, enabled=?, updated_at=? WHERE id=? AND owner_user_id=?`,
			action, enabled, time.Now().Unix(), policyID, userID); err != nil {
			return err
		}
		version, err = bumpUserRev(tx, userID)
		return err
	})
	return version, err
}

// DeleteUserRoutingRule removes one of the caller's rules and its rule set.
func (s *Store) DeleteUserRoutingRule(userID, policyID, version int64) (int64, error) {
	var next int64
	err := s.routingTx(func(tx *sql.Tx) error {
		if err := requireUserRules(tx); err != nil {
			return err
		}
		if err := expectUserVersion(tx, userID, version); err != nil {
			return err
		}
		setID, err := loadOwnPolicy(tx, userID, policyID)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(`DELETE FROM routing_user_prefs WHERE policy_id=?`, policyID); err != nil {
			return err
		}
		if _, err := tx.Exec(`DELETE FROM routing_policies WHERE id=? AND owner_user_id=?`, policyID, userID); err != nil {
			return err
		}
		if _, err := tx.Exec(`DELETE FROM routing_rule_sets WHERE id=? AND owner_type='user' AND owner_user_id=?`, setID, userID); err != nil {
			return err
		}
		next, err = bumpUserRev(tx, userID)
		return err
	})
	return next, err
}

// ReorderUserRoutingRules sets the caller's own order. ids must be exactly
// their current rules.
func (s *Store) ReorderUserRoutingRules(userID, version int64, ids []int64) (int64, error) {
	var next int64
	err := s.routingTx(func(tx *sql.Tx) error {
		if err := requireUserRules(tx); err != nil {
			return err
		}
		if err := expectUserVersion(tx, userID, version); err != nil {
			return err
		}
		rows, err := tx.Query(`SELECT id FROM routing_policies WHERE owner_type='user' AND owner_user_id=?`, userID)
		if err != nil {
			return err
		}
		defer rows.Close()
		have := map[int64]bool{}
		for rows.Next() {
			var id int64
			if err := rows.Scan(&id); err != nil {
				return err
			}
			have[id] = true
		}
		if err := rows.Err(); err != nil {
			return err
		}
		if len(have) != len(ids) {
			return routingErr(400, "排序列表与当前规则不一致")
		}
		now := time.Now().Unix()
		for i, id := range ids {
			if !have[id] {
				return routingErr(400, "排序列表与当前规则不一致")
			}
			if _, err := tx.Exec(`UPDATE routing_policies SET sort_order=?, updated_at=? WHERE id=? AND owner_user_id=?`,
				(i+1)*10, now, id, userID); err != nil {
				return err
			}
		}
		next, err = bumpUserRev(tx, userID)
		return err
	})
	return next, err
}

// GetUserRoutingRule returns one owned rule, including text when it is small
// enough to edit.
func (s *Store) GetUserRoutingRule(userID, policyID int64) (UserOwnRule, error) {
	row := s.db.QueryRow(`SELECT p.id, p.rule_set_id, rs.name, rs.description, p.action, p.enabled, p.sort_order,
		rs.entry_count, rs.source_kind, rs.fetch_error, rs.opaque, rs.content_json
		FROM routing_policies p
		JOIN routing_rule_sets rs ON rs.id=p.rule_set_id
		WHERE p.id=? AND p.owner_type='user' AND p.owner_user_id=?`, policyID, userID)
	var item UserOwnRule
	var enabled, opaque int
	var content string
	err := row.Scan(&item.ID, &item.RuleSetID, &item.Name, &item.Description, &item.Action, &enabled, &item.SortOrder,
		&item.EntryCount, &item.SourceKind, &item.FetchError, &opaque, &content)
	if errors.Is(err, sql.ErrNoRows) {
		return UserOwnRule{}, routingErr(404, "规则不存在")
	}
	if err != nil {
		return UserOwnRule{}, err
	}
	item.Enabled = enabled != 0
	item.Opaque = opaque != 0
	if !item.Opaque && item.EntryCount <= routing.ManualEntryCap && content != "" {
		var doc routing.Document
		if json.Unmarshal([]byte(content), &doc) == nil {
			item.Text = routing.FormatText(doc)
		}
	}
	return item, nil
}

// UserRoutingEntries pages matchers the caller is allowed to read: their own
// sets, and sets used by an administrator rule.
func (s *Store) UserRoutingEntries(userID, setID int64, offset, limit int, q string) (UserEntries, error) {
	out := UserEntries{Items: []routing.Sample{}}
	if offset < 0 {
		offset = 0
	}
	if limit <= 0 {
		limit = 20
	}
	if limit > 500 {
		limit = 500
	}
	var ownerType, content string
	var ownerUser sql.NullInt64
	var opaque int
	err := s.db.QueryRow(`SELECT owner_type, owner_user_id, content_json, opaque FROM routing_rule_sets WHERE id=?`, setID).
		Scan(&ownerType, &ownerUser, &content, &opaque)
	if errors.Is(err, sql.ErrNoRows) {
		return out, routingErr(404, "规则集不存在")
	}
	if err != nil {
		return out, err
	}
	allowed := ownerType == "user" && ownerUser.Valid && ownerUser.Int64 == userID
	if !allowed {
		var n int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM routing_policies p WHERE rule_set_id=? AND owner_type='admin' AND p.enabled=1 AND `+routingEligible, setID, userID, userID).Scan(&n); err != nil {
			return out, err
		}
		allowed = n > 0
	}
	if !allowed {
		return out, routingErr(404, "规则集不存在")
	}
	out.Opaque = opaque != 0
	if out.Opaque || content == "" {
		return out, nil
	}
	var doc routing.Document
	if err := json.Unmarshal([]byte(content), &doc); err != nil {
		return out, nil
	}
	q = strings.ToLower(strings.TrimSpace(q))
	all := routing.AdminEntrySamples(doc)
	filtered := make([]routing.Sample, 0, len(all))
	for _, item := range all {
		if q == "" || strings.Contains(strings.ToLower(item.Value), q) || strings.Contains(item.Type, q) {
			filtered = append(filtered, item)
		}
	}
	out.Total = len(filtered)
	if offset >= len(filtered) {
		return out, nil
	}
	end := offset + limit
	if end > len(filtered) {
		end = len(filtered)
	}
	out.Items = filtered[offset:end]
	return out, nil
}

// UserRoutingEffective lists what a profile will do, without emitting config.
// proxy-all applies nothing. A locked rule stays ahead of the caller's rules.
func (s *Store) UserRoutingEffective(userID int64, profile string, hasAI bool) (UserEffective, error) {
	profile = normalizeUserProfile(profile)
	out := UserEffective{Profile: profile, Items: []UserEffectiveItem{}}
	if profile == "proxy-all" {
		out.Note = "全部代理模式不应用任何规则"
		return out, nil
	}
	settings, err := s.LoadRoutingSettings()
	if err != nil {
		return out, err
	}
	prefs, err := s.userPrefs(userID)
	if err != nil {
		return out, err
	}
	rows, err := s.db.Query(`SELECT p.id, p.owner_type, p.owner_user_id, p.action, p.tier, p.user_control,
		p.sort_order, p.enabled, rs.name, rs.content_json, rs.opaque, `+routingAudienceCols+`
		FROM routing_policies p
		JOIN routing_rule_sets rs ON rs.id=p.rule_set_id
		WHERE (p.owner_type='admin' AND p.enabled=1 AND `+routingEligible+`) OR (p.owner_type='user' AND p.owner_user_id=?)`, userID, userID, userID)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	type row struct {
		item   UserEffectiveItem
		tier   string
		sort   int
		keys   []string
		apply  bool
		reason string
	}
	var picked []row
	for rows.Next() {
		var id int64
		var ownerUser sql.NullInt64
		var owner, action, tier, control, name, content string
		var sortOrder, enabled, opaque int
		var audience routing.Audience
		if err := rows.Scan(&id, &owner, &ownerUser, &action, &tier, &control, &sortOrder, &enabled, &name, &content, &opaque, &audience.Kind, &audience.ID, &audience.Name); err != nil {
			return out, err
		}
		item := row{item: UserEffectiveItem{PolicyID: id, Name: name, Action: action, Tier: tier, Status: "applied"}, tier: tier, sort: sortOrder}
		if owner == "admin" {
			item.item.Audience = &audience
		}
		switch {
		case !settings.OverlayEnabled:
			item.reason = "叠加规则已停用"
		case opaque != 0:
			item.reason = "二进制规则集暂不能叠加"
		case owner == "user" && !settings.UserRulesEnabled:
			item.reason = "管理员已关闭自建规则"
		case owner == "user" && enabled == 0:
			item.reason = "用户关闭"
		case owner == "admin" && control == "locked_off":
			item.reason = "管理员设定为不生效"
		case owner == "admin" && (control == "optional_on" || control == "optional_off"):
			on, ok := prefs[id]
			if !ok {
				on = control == "optional_on"
			}
			if !on {
				item.reason = "用户关闭"
			}
		case owner == "admin" && control != "locked_on":
			item.reason = "管理员设定为不生效"
		}
		var doc routing.Document
		if item.reason == "" {
			noAI := strings.EqualFold(action, "ai") && !hasAI
			if err := json.Unmarshal([]byte(content), &doc); err != nil || doc.Empty() {
				item.reason = "没有可匹配的条目"
			} else if noAI && len(doc.AdminEntries) == 0 {
				item.reason = "用户无 AI 节点"
			} else {
				skippedAI, hasPriority := false, false
				if len(doc.AdminEntries) == len(doc.Rules) && len(doc.AdminEntries) != 0 {
					for i, entry := range doc.AdminEntries {
						if noAI && entry.Action == "" {
							skippedAI = true
							continue
						}
						if tier == "admin_locked" && entry.BeforeBlock && (entry.Action == "direct" || entry.Action == "proxy") {
							hasPriority = true
							early := item
							early.item.Action, early.item.BeforeBlock = entry.Action, true
							early.item.Match = entry.Type + " " + entry.Value
							early.apply, early.keys = true, nil
							for _, sample := range routing.Flatten(routing.Document{Rules: []routing.Rule{doc.Rules[i]}}) {
								early.keys = append(early.keys, sample.Type+"\x00"+strings.ToLower(sample.Value))
							}
							picked = append(picked, early)
							continue
						}
						for _, sample := range routing.Flatten(routing.Document{Rules: []routing.Rule{doc.Rules[i]}}) {
							item.keys = append(item.keys, sample.Type+"\x00"+strings.ToLower(sample.Value))
						}
					}
				} else {
					for _, sample := range routing.Flatten(doc) {
						item.keys = append(item.keys, sample.Type+"\x00"+strings.ToLower(sample.Value))
					}
				}
				if len(item.keys) == 0 {
					if hasPriority {
						continue
					}
					if skippedAI {
						item.reason = "用户无 AI 节点"
					} else {
						item.reason = "没有可匹配的条目"
					}
				} else if skippedAI {
					item.item.Reason = "没有 AI 节点，仅适用显式设置为其他动作的条目"
				}
			}
		}
		item.apply = item.reason == ""
		picked = append(picked, item)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	sort.SliceStable(picked, func(i, j int) bool {
		if picked[i].item.BeforeBlock != picked[j].item.BeforeBlock {
			return picked[i].item.BeforeBlock
		}
		if tierRank(picked[i].tier) != tierRank(picked[j].tier) {
			return tierRank(picked[i].tier) < tierRank(picked[j].tier)
		}
		if picked[i].sort != picked[j].sort {
			return picked[i].sort < picked[j].sort
		}
		return picked[i].item.PolicyID < picked[j].item.PolicyID
	})
	seen := map[string]bool{}
	anyApplied := false
	for _, item := range picked {
		if item.apply {
			covered := len(item.keys) > 0
			for _, key := range item.keys {
				if !seen[key] {
					covered = false
					break
				}
			}
			if covered {
				item.item.Status = "skipped"
				item.item.Reason = "被前面的规则覆盖"
			} else {
				anyApplied = true
				for _, key := range item.keys {
					seen[key] = true
				}
			}
		} else {
			item.item.Status = "skipped"
			item.item.Reason = item.reason
		}
		out.Items = append(out.Items, item.item)
	}
	out.Applies = settings.OverlayEnabled && anyApplied
	if !settings.OverlayEnabled {
		out.Note = "叠加规则已停用"
	}
	return out, nil
}

func tierRank(tier string) int {
	switch tier {
	case "admin_locked":
		return 0
	case "user":
		return 1
	case "admin_optional":
		return 2
	default:
		return 3
	}
}

func normalizeUserProfile(profile string) string {
	switch strings.ToLower(strings.TrimSpace(profile)) {
	case "cn-direct":
		return "cn-direct"
	case "proxy-all":
		return "proxy-all"
	default:
		return "legacy"
	}
}

func requireUserRules(tx *sql.Tx) error {
	if !flagTx(tx, routingUserRulesKey, true) {
		return routingErr(400, "管理员已关闭自建规则")
	}
	return nil
}

func (s *Store) insertUserRuleSet(tx *sql.Tx, userID int64, in UserRuleWrite) (int64, error) {
	doc, format, err := parseUserManual(tx, in)
	if err != nil {
		return 0, err
	}
	name, err := cleanRoutingName(in.Name)
	if err != nil {
		return 0, err
	}
	desc := ""
	if in.Description != nil {
		desc, err = cleanRoutingDescription(*in.Description)
		if err != nil {
			return 0, err
		}
	}
	if err := ensureUserName(tx, userID, name, 0); err != nil {
		return 0, err
	}
	if err := ensureUserSetQuota(tx, userID, 1); err != nil {
		return 0, err
	}
	raw, sum, size, err := encodeDoc(doc)
	if err != nil {
		return 0, err
	}
	if !in.AllowDuplicate {
		if dupID, dupName, ok := findUserDuplicate(tx, userID, sum, 0); ok {
			return 0, &RoutingError{Status: 409, Msg: "与已有规则集「" + dupName + "」内容相同，仍要创建吗？", Data: map[string]any{"duplicate_of": map[string]any{"id": dupID, "name": dupName}}}
		}
	}
	if strings.TrimSpace(format) == "" {
		format = "plain"
	}
	now := time.Now().Unix()
	res, err := tx.Exec(`INSERT INTO routing_rule_sets(
		owner_type, owner_user_id, name, description, source_kind, source_format,
		content_json, entry_count, byte_size, sha256, created_at, updated_at)
		VALUES('user',?,?,?,'manual',?,?,?,?,?,?,?)`,
		userID, name, desc, format, string(raw), doc.EntryCount(), size, sum, now, now)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func (s *Store) replaceUserContent(tx *sql.Tx, userID, setID int64, in UserRuleWrite) (routing.Document, error) {
	name, desc, err := loadUserSet(tx, userID, setID)
	if err != nil {
		return routing.Document{}, err
	}
	if strings.TrimSpace(in.Name) != "" {
		name = in.Name
	}
	in.Name = name
	if in.Description == nil {
		in.Description = &desc
	}
	doc, format, err := parseUserManual(tx, in)
	if err != nil {
		return routing.Document{}, err
	}
	clean, err := cleanRoutingName(in.Name)
	if err != nil {
		return routing.Document{}, err
	}
	nextDesc, err := cleanRoutingDescription(*in.Description)
	if err != nil {
		return routing.Document{}, err
	}
	if err := ensureUserName(tx, userID, clean, setID); err != nil {
		return routing.Document{}, err
	}
	raw, sum, size, err := encodeDoc(doc)
	if err != nil {
		return routing.Document{}, err
	}
	if !in.AllowDuplicate {
		if dupID, dupName, ok := findUserDuplicate(tx, userID, sum, setID); ok {
			return routing.Document{}, &RoutingError{Status: 409, Msg: "与已有规则集「" + dupName + "」内容相同，仍要创建吗？", Data: map[string]any{"duplicate_of": map[string]any{"id": dupID, "name": dupName}}}
		}
	}
	if strings.TrimSpace(format) == "" {
		format = "plain"
	}
	_, err = tx.Exec(`UPDATE routing_rule_sets SET name=?, description=?, source_format=?, content_json=?, entry_count=?, byte_size=?, sha256=?, updated_at=?
		WHERE id=? AND owner_user_id=?`,
		clean, nextDesc, format, string(raw), doc.EntryCount(), size, sum, time.Now().Unix(), setID, userID)
	return doc, err
}

func (s *Store) renameUserSet(tx *sql.Tx, userID, setID int64, in UserRuleWrite) (int64, error) {
	name, desc, err := loadUserSet(tx, userID, setID)
	if err != nil {
		return 0, err
	}
	if strings.TrimSpace(in.Name) != "" {
		name = in.Name
	}
	clean, err := cleanRoutingName(name)
	if err != nil {
		return 0, err
	}
	if in.Description != nil {
		desc, err = cleanRoutingDescription(*in.Description)
		if err != nil {
			return 0, err
		}
	}
	if err := ensureUserName(tx, userID, clean, setID); err != nil {
		return 0, err
	}
	_, err = tx.Exec(`UPDATE routing_rule_sets SET name=?, description=?, updated_at=? WHERE id=? AND owner_user_id=?`,
		clean, desc, time.Now().Unix(), setID, userID)
	return setID, err
}

func parseUserManual(tx *sql.Tx, in UserRuleWrite) (routing.Document, string, error) {
	if in.Text == nil || strings.TrimSpace(*in.Text) == "" {
		return routing.Document{}, "", routingErr(400, "请至少添加一条规则")
	}
	write := RoutingWrite{Text: in.Text, Format: in.Format}
	res := routing.Parse(*write.Text, write.Format)
	if res.Rejected {
		msg := res.RejectReason
		if msg == "" {
			msg = "请至少添加一条规则"
		}
		return routing.Document{}, "", &RoutingError{Status: 400, Msg: msg, Issues: res.Issues}
	}
	limits := readSettingsTx(tx).Limits
	capEntries := limits.User.MaxEntries
	if capEntries <= 0 || capEntries > routing.ManualEntryCap {
		capEntries = routing.ManualEntryCap
	}
	if n := res.Document.EntryCount(); n > capEntries {
		if capEntries >= routing.ManualEntryCap {
			return routing.Document{}, "", routingErr(400, fmt.Sprintf("条目过多：手动编辑最多 %d 条，当前 %d 条", routing.ManualEntryCap, n))
		}
		return routing.Document{}, "", routingErr(400, fmt.Sprintf("条目过多：最多 %d 条，当前 %d 条", capEntries, n))
	}
	return res.Document, res.Format, nil
}

func insertUserPolicy(tx *sql.Tx, userID, setID int64, in UserRuleWrite) (int64, error) {
	action, err := normalizeActionWrite(firstNonEmpty(in.Action, "proxy"), "")
	if err != nil {
		return 0, err
	}
	enabled := 1
	if in.Enabled != nil && !*in.Enabled {
		enabled = 0
	}
	var n sql.NullInt64
	if err := tx.QueryRow(`SELECT MAX(sort_order) FROM routing_policies WHERE owner_type='user' AND owner_user_id=?`, userID).Scan(&n); err != nil {
		return 0, err
	}
	now := time.Now().Unix()
	res, err := tx.Exec(`INSERT INTO routing_policies(
		rule_set_id, owner_type, owner_user_id, action, tier, user_control, sort_order, enabled, created_at, updated_at)
		VALUES(?,'user',?,?,'user','locked_on',?,?,?,?)`,
		setID, userID, action, int(n.Int64)+10, enabled, now, now)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func nextUserPolicy(tx *sql.Tx, policyID int64, in UserRuleWrite) (string, int, error) {
	var action string
	var enabled int
	err := tx.QueryRow(`SELECT action, enabled FROM routing_policies WHERE id=?`, policyID).Scan(&action, &enabled)
	if err != nil {
		return "", 0, err
	}
	if strings.TrimSpace(in.Action) != "" {
		action, err = normalizeActionWrite(in.Action, action)
		if err != nil {
			return "", 0, err
		}
	}
	if in.Enabled != nil {
		enabled = 0
		if *in.Enabled {
			enabled = 1
		}
	}
	return action, enabled, nil
}

func loadOwnPolicy(tx *sql.Tx, userID, policyID int64) (int64, error) {
	var setID int64
	err := tx.QueryRow(`SELECT rule_set_id FROM routing_policies WHERE id=? AND owner_type='user' AND owner_user_id=?`, policyID, userID).Scan(&setID)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, routingErr(404, "规则不存在")
	}
	return setID, err
}

func loadUserSet(tx *sql.Tx, userID, setID int64) (string, string, error) {
	var name, desc string
	err := tx.QueryRow(`SELECT name, description FROM routing_rule_sets WHERE id=? AND owner_type='user' AND owner_user_id=?`, setID, userID).Scan(&name, &desc)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", routingErr(404, "规则集不存在")
	}
	return name, desc, err
}

func ensureUserName(tx *sql.Tx, userID int64, name string, exceptID int64) error {
	var n int
	err := tx.QueryRow(`SELECT COUNT(*) FROM routing_rule_sets WHERE owner_type='user' AND owner_user_id=? AND name=? AND id!=?`, userID, name, exceptID).Scan(&n)
	if err != nil {
		return err
	}
	if n > 0 {
		return routingErr(400, "已有同名规则")
	}
	return nil
}

func ensureUserSetQuota(tx *sql.Tx, userID int64, adding int) error {
	limits := readSettingsTx(tx).Limits
	var n int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM routing_rule_sets WHERE owner_type='user' AND owner_user_id=?`, userID).Scan(&n); err != nil {
		return err
	}
	if n+adding > limits.User.MaxRuleSets {
		return routingErr(400, fmt.Sprintf("你最多可以创建 %d 个规则集", limits.User.MaxRuleSets))
	}
	return nil
}

func findUserDuplicate(tx *sql.Tx, userID int64, sum string, exceptID int64) (int64, string, bool) {
	var id int64
	var name string
	err := tx.QueryRow(`SELECT id, name FROM routing_rule_sets WHERE owner_type='user' AND owner_user_id=? AND sha256=? AND id!=? LIMIT 1`, userID, sum, exceptID).Scan(&id, &name)
	if err != nil {
		return 0, "", false
	}
	return id, name, true
}
