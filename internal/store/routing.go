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
	"unicode/utf8"

	"qingzhou/internal/routing"
)

// Migration 21 only creates tables. Presets stay in the binary until an
// administrator enables one, so an upgrade does not change any subscription.
const routingSchema = `
CREATE TABLE IF NOT EXISTS routing_rule_sets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_type TEXT NOT NULL,
  owner_user_id INTEGER,
  preset_key TEXT NOT NULL DEFAULT '',
  preset_revision INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  source_kind TEXT NOT NULL DEFAULT 'manual',
  source_format TEXT NOT NULL DEFAULT 'plain',
  source_url TEXT NOT NULL DEFAULT '',
  content_json TEXT NOT NULL DEFAULT '',
  raw_blob BLOB,
  opaque INTEGER NOT NULL DEFAULT 0,
  entry_count INTEGER NOT NULL DEFAULT 0,
  byte_size INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL DEFAULT '',
  refresh_interval INTEGER NOT NULL DEFAULT 0,
  fetched_at INTEGER NOT NULL DEFAULT 0,
  fetch_error TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS routing_policies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rule_set_id INTEGER NOT NULL,
  owner_type TEXT NOT NULL,
  owner_user_id INTEGER,
  action TEXT NOT NULL,
  tier TEXT NOT NULL,
  user_control TEXT NOT NULL DEFAULT 'locked_on',
  sort_order INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  customized INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS routing_user_prefs (
  user_id INTEGER NOT NULL,
  policy_id INTEGER NOT NULL,
  enabled INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, policy_id)
);
CREATE INDEX IF NOT EXISTS idx_routing_rule_sets_owner ON routing_rule_sets(owner_type, owner_user_id);
CREATE INDEX IF NOT EXISTS idx_routing_rule_sets_preset ON routing_rule_sets(preset_key);
CREATE INDEX IF NOT EXISTS idx_routing_policies_set ON routing_policies(rule_set_id);
CREATE INDEX IF NOT EXISTS idx_routing_policies_tier ON routing_policies(owner_type, tier, sort_order);
`

const (
	routingVersionKey    = "routing_library_version"
	routingOverlayKey    = "routing_overlay_enabled"
	routingUserRulesKey  = "routing_user_rules_enabled"
	routingUserImportKey = "routing_user_import_enabled"
	routingUserURLKey    = "routing_user_url_import_enabled"
	routingLimitsKey     = "routing_limits"
)

// RoutingError is a client-facing failure. Issues carries field-level parse
// problems; Data carries extra payload such as a duplicate rule set.
type RoutingError struct {
	Status int
	Msg    string
	Issues []routing.Issue
	Data   map[string]any
}

func (e *RoutingError) Error() string { return e.Msg }

func routingErr(status int, msg string) *RoutingError {
	return &RoutingError{Status: status, Msg: msg}
}

// RoutingPolicyView is one row of the admin policy stack.
type RoutingPolicyView struct {
	Audience     routing.Audience `json:"audience"`
	ID           int64            `json:"id"`
	RuleSetID    int64            `json:"rule_set_id"`
	Name         string           `json:"name"`
	Description  string           `json:"description"`
	Action       string           `json:"action"`
	Tier         string           `json:"tier"`
	UserControl  string           `json:"user_control"`
	SortOrder    int              `json:"sort_order"`
	Enabled      bool             `json:"enabled"`
	EntryCount   int              `json:"entry_count"`
	SourceKind   string           `json:"source_kind"`
	PresetKey    string           `json:"preset_key"`
	PresetUpdate bool             `json:"preset_update"`
	Customized   bool             `json:"customized"`
	FetchError   string           `json:"fetch_error"`
	RefCount     int              `json:"ref_count"`
}

// RoutingStats is the overview counted for the admin page.
type RoutingStats struct {
	RuleSets       int   `json:"rule_sets"`
	Locked         int   `json:"locked"`
	Optional       int   `json:"optional"`
	UsersWithRules int   `json:"users_with_rules"`
	UserRules      int   `json:"user_rules"`
	Version        int64 `json:"version"`
}

// RoutingSettings is the permission and quota document.
type RoutingSettings struct {
	Version              int64          `json:"version"`
	OverlayEnabled       bool           `json:"overlay_enabled"`
	UserRulesEnabled     bool           `json:"user_rules_enabled"`
	UserImportEnabled    bool           `json:"user_import_enabled"`
	UserURLImportEnabled bool           `json:"user_url_import_enabled"`
	Limits               routing.Limits `json:"limits"`
	Stats                RoutingStats   `json:"stats"`
}

// RoutingSettingsPatch updates only the fields that are non-nil.
type RoutingSettingsPatch struct {
	Version              int64
	OverlayEnabled       *bool
	UserRulesEnabled     *bool
	UserImportEnabled    *bool
	UserURLImportEnabled *bool
	Limits               *routing.Limits
}

// RoutingWrite is a create or update of an admin policy, optionally with new
// match content. Nil pointers mean "leave unchanged" on update.
type RoutingWrite struct {
	Audience       *routing.Audience     `json:"audience"`
	CreatorUserID  int64                 `json:"-"` // trusted server-side actor for creation only
	Version        int64                 `json:"version"`
	Name           string                `json:"name"`
	Description    string                `json:"description"`
	Text           *string               `json:"text"`
	Entries        *[]routing.AdminEntry `json:"entries"`
	Format         string                `json:"format"`
	Action         string                `json:"action"`
	UserControl    string                `json:"user_control"`
	UserCanToggle  *bool                 `json:"user_can_toggle"`
	DefaultOn      *bool                 `json:"default_on"`
	Enabled        *bool                 `json:"enabled"`
	RuleSetID      int64                 `json:"rule_set_id"`
	AllowDuplicate bool                  `json:"allow_duplicate"`
}

// RoutingRuleSetView is one library entry. Text is omitted above the manual cap.
type RoutingRuleSetView struct {
	ID           int64                `json:"id"`
	Name         string               `json:"name"`
	Description  string               `json:"description"`
	SourceKind   string               `json:"source_kind"`
	SourceFormat string               `json:"source_format"`
	PresetKey    string               `json:"preset_key"`
	EntryCount   int                  `json:"entry_count"`
	ByteSize     int                  `json:"byte_size"`
	SHA256       string               `json:"sha256"`
	FetchError   string               `json:"fetch_error"`
	RefCount     int                  `json:"ref_count"`
	Opaque       bool                 `json:"opaque"`
	Text         string               `json:"text,omitempty"`
	Entries      []routing.AdminEntry `json:"entries,omitempty"`
}

type routingSetRow struct {
	id          int64
	name        string
	description string
	content     string
	opaque      bool
}

func (s *Store) routingTx(fn func(*sql.Tx) error) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := fn(tx); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	s.invalidateSettingsCache()
	return nil
}

func (s *Store) RoutingVersion() (int64, error) {
	return routingVersionOf(s.db)
}

func routingVersionOf(q interface {
	QueryRow(string, ...any) *sql.Row
}) (int64, error) {
	var raw string
	err := q.QueryRow(`SELECT value FROM settings WHERE key=?`, routingVersionKey).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) || strings.TrimSpace(raw) == "" {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	n, err := strconv.ParseInt(strings.TrimSpace(raw), 10, 64)
	if err != nil {
		return 0, nil
	}
	return n, nil
}

func bumpRoutingVersion(tx *sql.Tx, expected int64) (int64, error) {
	cur, err := routingVersionOf(tx)
	if err != nil {
		return 0, err
	}
	if cur != expected {
		return cur, routingErr(409, "规则已被修改，请刷新后重试")
	}
	next := cur + 1
	_, err = tx.Exec(`INSERT INTO settings(key,value) VALUES(?,?)
		ON CONFLICT(key) DO UPDATE SET value=excluded.value`, routingVersionKey, strconv.FormatInt(next, 10))
	if err != nil {
		return 0, err
	}
	return next, nil
}

func (s *Store) routingFlag(key string, def bool) (bool, error) {
	v, err := s.GetSetting(key)
	if err != nil {
		return def, err
	}
	if strings.TrimSpace(v) == "" {
		return def, nil
	}
	return v == "1" || strings.EqualFold(v, "true"), nil
}

func (s *Store) routingLimits() (routing.Limits, error) {
	raw, err := s.GetSetting(routingLimitsKey)
	if err != nil || strings.TrimSpace(raw) == "" {
		return routing.DefaultLimits(), err
	}
	var limits routing.Limits
	if err := json.Unmarshal([]byte(raw), &limits); err != nil {
		return routing.DefaultLimits(), nil
	}
	limits, msg := routing.NormalizeLimits(limits)
	if msg != "" {
		return routing.DefaultLimits(), nil
	}
	return limits, nil
}

func (s *Store) routingStats(version int64) (RoutingStats, error) {
	stats := RoutingStats{Version: version}
	err := s.db.QueryRow(`SELECT COUNT(*) FROM routing_rule_sets WHERE owner_type IN ('admin','preset')`).Scan(&stats.RuleSets)
	if err != nil {
		return stats, err
	}
	if err := s.db.QueryRow(`SELECT
		COALESCE(SUM(CASE WHEN tier='admin_locked' THEN 1 ELSE 0 END),0),
		COALESCE(SUM(CASE WHEN tier='admin_optional' THEN 1 ELSE 0 END),0)
		FROM routing_policies WHERE owner_type='admin'`).Scan(&stats.Locked, &stats.Optional); err != nil {
		return stats, err
	}
	if err := s.db.QueryRow(`SELECT COUNT(*), COUNT(DISTINCT owner_user_id) FROM routing_policies WHERE owner_type='user'`).Scan(&stats.UserRules, &stats.UsersWithRules); err != nil {
		return stats, err
	}
	return stats, nil
}

// ListRoutingPolicies returns the admin stack plus the shared library version.
func (s *Store) ListRoutingPolicies() (int64, bool, []RoutingPolicyView, RoutingStats, error) {
	version, err := s.RoutingVersion()
	if err != nil {
		return 0, false, nil, RoutingStats{}, err
	}
	overlay, err := s.routingFlag(routingOverlayKey, true)
	if err != nil {
		return 0, false, nil, RoutingStats{}, err
	}
	rows, err := s.db.Query(`SELECT p.id, p.rule_set_id, rs.name, rs.description, p.action, p.tier, p.user_control,
		p.sort_order, p.enabled, rs.entry_count, rs.source_kind, rs.preset_key, rs.preset_revision,
		p.customized, rs.fetch_error,
		(SELECT COUNT(*) FROM routing_policies p2 WHERE p2.rule_set_id=p.rule_set_id), ` + routingAudienceCols + `
		FROM routing_policies p
		JOIN routing_rule_sets rs ON rs.id=p.rule_set_id
		WHERE p.owner_type='admin'
		ORDER BY CASE p.tier WHEN 'admin_locked' THEN 0 WHEN 'admin_optional' THEN 1 ELSE 2 END, p.sort_order, p.id`)
	if err != nil {
		return 0, false, nil, RoutingStats{}, err
	}
	defer rows.Close()
	items := []RoutingPolicyView{}
	for rows.Next() {
		var item RoutingPolicyView
		var enabled, customized, revision int
		if err := rows.Scan(&item.ID, &item.RuleSetID, &item.Name, &item.Description, &item.Action, &item.Tier, &item.UserControl,
			&item.SortOrder, &enabled, &item.EntryCount, &item.SourceKind, &item.PresetKey, &revision,
			&customized, &item.FetchError, &item.RefCount, &item.Audience.Kind, &item.Audience.ID, &item.Audience.Name); err != nil {
			return 0, false, nil, RoutingStats{}, err
		}
		item.Enabled = enabled != 0
		item.Customized = customized != 0
		if preset, ok := routing.PresetByKey(item.PresetKey); ok && preset.Revision > revision {
			item.PresetUpdate = true
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return 0, false, nil, RoutingStats{}, err
	}
	stats, err := s.routingStats(version)
	if err != nil {
		return 0, false, nil, RoutingStats{}, err
	}
	return version, overlay, items, stats, nil
}

// LoadRoutingSettings returns switches and quotas, applying defaults when unset.
func (s *Store) LoadRoutingSettings() (RoutingSettings, error) {
	version, err := s.RoutingVersion()
	if err != nil {
		return RoutingSettings{}, err
	}
	overlay, err := s.routingFlag(routingOverlayKey, true)
	if err != nil {
		return RoutingSettings{}, err
	}
	userRules, err := s.routingFlag(routingUserRulesKey, true)
	if err != nil {
		return RoutingSettings{}, err
	}
	userImport, err := s.routingFlag(routingUserImportKey, true)
	if err != nil {
		return RoutingSettings{}, err
	}
	userURL, err := s.routingFlag(routingUserURLKey, false)
	if err != nil {
		return RoutingSettings{}, err
	}
	limits, err := s.routingLimits()
	if err != nil {
		return RoutingSettings{}, err
	}
	stats, err := s.routingStats(version)
	if err != nil {
		return RoutingSettings{}, err
	}
	return RoutingSettings{
		Version: version, OverlayEnabled: overlay,
		UserRulesEnabled: userRules, UserImportEnabled: userImport, UserURLImportEnabled: userURL,
		Limits: limits, Stats: stats,
	}, nil
}

// SaveRoutingSettings writes the provided fields and bumps the library version.
func (s *Store) SaveRoutingSettings(patch RoutingSettingsPatch) (RoutingSettings, error) {
	err := s.routingTx(func(tx *sql.Tx) error {
		if _, err := bumpRoutingVersion(tx, patch.Version); err != nil {
			return err
		}
		cur := readSettingsTx(tx)
		if patch.OverlayEnabled != nil {
			cur.OverlayEnabled = *patch.OverlayEnabled
		}
		if patch.UserRulesEnabled != nil {
			cur.UserRulesEnabled = *patch.UserRulesEnabled
		}
		if patch.UserImportEnabled != nil {
			cur.UserImportEnabled = *patch.UserImportEnabled
		}
		if patch.UserURLImportEnabled != nil {
			cur.UserURLImportEnabled = *patch.UserURLImportEnabled
		}
		if patch.Limits != nil {
			limits, msg := routing.NormalizeLimits(*patch.Limits)
			if msg != "" {
				return routingErr(400, msg)
			}
			cur.Limits = limits
		}
		if err := writeRoutingBool(tx, routingOverlayKey, cur.OverlayEnabled); err != nil {
			return err
		}
		if err := writeRoutingBool(tx, routingUserRulesKey, cur.UserRulesEnabled); err != nil {
			return err
		}
		if err := writeRoutingBool(tx, routingUserImportKey, cur.UserImportEnabled); err != nil {
			return err
		}
		if err := writeRoutingBool(tx, routingUserURLKey, cur.UserURLImportEnabled); err != nil {
			return err
		}
		raw, err := json.Marshal(cur.Limits)
		if err != nil {
			return err
		}
		_, err = tx.Exec(`INSERT INTO settings(key,value) VALUES(?,?)
			ON CONFLICT(key) DO UPDATE SET value=excluded.value`, routingLimitsKey, string(raw))
		return err
	})
	if err != nil {
		return RoutingSettings{}, err
	}
	return s.LoadRoutingSettings()
}

func readSettingsTx(tx *sql.Tx) RoutingSettings {
	limits := routing.DefaultLimits()
	if raw := settingTx(tx, routingLimitsKey); raw != "" {
		var parsed routing.Limits
		if json.Unmarshal([]byte(raw), &parsed) == nil {
			if normalized, msg := routing.NormalizeLimits(parsed); msg == "" {
				limits = normalized
			}
		}
	}
	return RoutingSettings{
		OverlayEnabled:       flagTx(tx, routingOverlayKey, true),
		UserRulesEnabled:     flagTx(tx, routingUserRulesKey, true),
		UserImportEnabled:    flagTx(tx, routingUserImportKey, true),
		UserURLImportEnabled: flagTx(tx, routingUserURLKey, false),
		Limits:               limits,
	}
}

func flagTx(tx *sql.Tx, key string, def bool) bool {
	v := strings.TrimSpace(settingTx(tx, key))
	if v == "" {
		return def
	}
	return v == "1" || strings.EqualFold(v, "true")
}

func writeRoutingBool(tx *sql.Tx, key string, v bool) error {
	val := "false"
	if v {
		val = "true"
	}
	_, err := tx.Exec(`INSERT INTO settings(key,value) VALUES(?,?)
		ON CONFLICT(key) DO UPDATE SET value=excluded.value`, key, val)
	return err
}

// CreateRoutingPolicy adds an admin stack entry, creating a rule set when the
// request carries pasted text.
func (s *Store) CreateRoutingPolicy(in RoutingWrite) (int64, int64, error) {
	var id, version int64
	err := s.routingTx(func(tx *sql.Tx) error {
		next, err := bumpRoutingVersion(tx, in.Version)
		if err != nil {
			return err
		}
		version = next
		setID := in.RuleSetID
		if setID != 0 && in.Entries != nil {
			return routingErr(400, "请在关联已有规则集和创建逐条规则之间选择一种方式")
		}
		if in.Text != nil || in.Entries != nil || setID == 0 {
			if in.Entries == nil && (in.Text == nil || strings.TrimSpace(*in.Text) == "") {
				return routingErr(400, "请至少添加一条规则")
			}
			newID, err := s.insertRuleSet(tx, in, "admin", "manual", "", 0)
			if err != nil {
				return err
			}
			setID = newID
		} else if _, err := loadAdminSet(tx, setID); err != nil {
			return err
		}
		policyID, err := insertPolicy(tx, setID, in, "")
		if err != nil {
			return err
		}
		id = policyID
		return nil
	})
	return id, version, err
}

// UpdateRoutingPolicy changes an admin policy and, when text or the name is
// present, the rule set it points at.
func (s *Store) UpdateRoutingPolicy(id int64, in RoutingWrite) (int64, error) {
	var version int64
	err := s.routingTx(func(tx *sql.Tx) error {
		next, err := bumpRoutingVersion(tx, in.Version)
		if err != nil {
			return err
		}
		version = next
		var setID int64
		var control, action, tier string
		var enabled, sortOrder int
		var target routing.Audience
		err = tx.QueryRow(`SELECT rule_set_id, action, user_control, tier, enabled, sort_order,audience_kind,audience_id
			FROM routing_policies WHERE id=? AND owner_type='admin'`, id).Scan(&setID, &action, &control, &tier, &enabled, &sortOrder, &target.Kind, &target.ID)
		if errors.Is(err, sql.ErrNoRows) {
			return routingErr(404, "规则不存在")
		}
		if err != nil {
			return err
		}
		if in.Audience != nil {
			if err := validateRoutingAudience(tx, in.Audience); err != nil {
				return err
			}
			target = *in.Audience
		}
		if in.Text != nil || in.Entries != nil {
			if _, err := s.replaceRuleSetContent(tx, setID, in); err != nil {
				return err
			}
		} else if strings.TrimSpace(in.Name) != "" || in.Description != "" {
			if _, err := s.renameRuleSet(tx, setID, in.Name, in.Description, false); err != nil {
				return err
			}
		}
		nextControl, err := resolveControl(in, control)
		if err != nil {
			return err
		}
		nextAction := action
		if strings.TrimSpace(in.Action) != "" {
			nextAction, err = normalizeActionWrite(in.Action, action)
			if err != nil {
				return err
			}
		}
		nextTier := tierFor(nextControl)
		if err := checkBeforeBlockTier(tx, setID, nextTier); err != nil {
			return err
		}
		if in.Enabled != nil {
			enabled = 0
			if *in.Enabled {
				enabled = 1
			}
		}
		if nextTier != tier {
			sortOrder, err = nextSort(tx, nextTier)
			if err != nil {
				return err
			}
		}
		customized := 0
		if presetCustomized(tx, setID, nextAction, nextControl) {
			customized = 1
		}
		now := time.Now().Unix()
		_, err = tx.Exec(`UPDATE routing_policies SET action=?, user_control=?, tier=?, enabled=?, sort_order=?, customized=?, updated_at=?,audience_kind=?,audience_id=? WHERE id=?`,
			nextAction, nextControl, nextTier, enabled, sortOrder, customized, now, target.Kind, target.ID, id)
		return err
	})
	return version, err
}

// DeleteRoutingPolicy removes an admin policy and deletes the rule set when
// nothing else references it.
func (s *Store) DeleteRoutingPolicy(id, version int64) (int64, error) {
	var next int64
	err := s.routingTx(func(tx *sql.Tx) error {
		bumped, err := bumpRoutingVersion(tx, version)
		if err != nil {
			return err
		}
		next = bumped
		var setID int64
		err = tx.QueryRow(`SELECT rule_set_id FROM routing_policies WHERE id=? AND owner_type='admin'`, id).Scan(&setID)
		if errors.Is(err, sql.ErrNoRows) {
			return routingErr(404, "规则不存在")
		}
		if err != nil {
			return err
		}
		if _, err := tx.Exec(`DELETE FROM routing_user_prefs WHERE policy_id=?`, id); err != nil {
			return err
		}
		if _, err := tx.Exec(`DELETE FROM routing_policies WHERE id=?`, id); err != nil {
			return err
		}
		var left int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM routing_policies WHERE rule_set_id=?`, setID).Scan(&left); err != nil {
			return err
		}
		if left == 0 {
			_, err = tx.Exec(`DELETE FROM routing_rule_sets WHERE id=?`, setID)
			return err
		}
		return nil
	})
	return next, err
}

// ReorderRoutingPolicies sets the order of one admin tier. ids must be exactly
// the policies currently in that tier.
func (s *Store) ReorderRoutingPolicies(version int64, tier string, ids []int64) (int64, error) {
	if tier != "admin_locked" && tier != "admin_optional" {
		return 0, routingErr(400, "只能在同一组内排序")
	}
	var next int64
	err := s.routingTx(func(tx *sql.Tx) error {
		bumped, err := bumpRoutingVersion(tx, version)
		if err != nil {
			return err
		}
		next = bumped
		rows, err := tx.Query(`SELECT id FROM routing_policies WHERE owner_type='admin' AND tier=?`, tier)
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
			if _, err := tx.Exec(`UPDATE routing_policies SET sort_order=?, updated_at=? WHERE id=? AND tier=?`,
				(i+1)*10, now, id, tier); err != nil {
				return err
			}
		}
		return nil
	})
	return next, err
}

// EnableRoutingPreset creates a preset rule set and an admin policy.
func (s *Store) EnableRoutingPreset(key string, in RoutingWrite) (int64, int64, error) {
	preset, ok := routing.PresetByKey(key)
	if !ok {
		return 0, 0, routingErr(404, "没有这个预设")
	}
	var id, version int64
	err := s.routingTx(func(tx *sql.Tx) error {
		var existing int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM routing_rule_sets WHERE preset_key=?`, preset.Key).Scan(&existing); err != nil {
			return err
		}
		if existing > 0 {
			return routingErr(409, "该预设已添加")
		}
		next, err := bumpRoutingVersion(tx, in.Version)
		if err != nil {
			return err
		}
		version = next
		if strings.TrimSpace(in.Name) == "" {
			in.Name = preset.Name
		}
		if strings.TrimSpace(in.Description) == "" {
			in.Description = preset.Description
		}
		if strings.TrimSpace(in.Action) == "" {
			in.Action = preset.DefaultAction
		}
		if in.UserControl == "" && in.UserCanToggle == nil && in.DefaultOn == nil {
			in.UserControl = preset.DefaultControl
		}
		raw, err := routing.CanonicalJSON(preset.Document)
		if err != nil {
			return err
		}
		sum, size, err := routing.Sum(preset.Document)
		if err != nil {
			return err
		}
		if err := s.ensureSetQuota(tx, 1); err != nil {
			return err
		}
		name, err := cleanRoutingName(in.Name)
		if err != nil {
			return err
		}
		desc, err := cleanRoutingDescription(in.Description)
		if err != nil {
			return err
		}
		if err := ensureUniqueName(tx, name, 0); err != nil {
			return err
		}
		now := time.Now().Unix()
		res, err := tx.Exec(`INSERT INTO routing_rule_sets(
			owner_type, preset_key, preset_revision, name, description, source_kind, source_format,
			content_json, entry_count, byte_size, sha256, created_at, updated_at)
			VALUES('preset',?,?,?,?,'preset','singbox-source',?,?,?,?,?,?)`,
			preset.Key, preset.Revision, name, desc, string(raw), preset.Document.EntryCount(), size, sum, now, now)
		if err != nil {
			return err
		}
		setID, err := res.LastInsertId()
		if err != nil {
			return err
		}
		policyID, err := insertPolicy(tx, setID, in, preset.Key)
		if err != nil {
			return err
		}
		id = policyID
		return nil
	})
	return id, version, err
}

// ListRoutingRuleSets returns admin and preset rule sets without their entries.
func (s *Store) ListRoutingRuleSets() ([]RoutingRuleSetView, error) {
	rows, err := s.db.Query(`SELECT id, name, description, source_kind, source_format, preset_key,
		entry_count, byte_size, sha256, fetch_error, opaque,
		(SELECT COUNT(*) FROM routing_policies p WHERE p.rule_set_id=routing_rule_sets.id)
		FROM routing_rule_sets WHERE owner_type IN ('admin','preset') ORDER BY id DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []RoutingRuleSetView{}
	for rows.Next() {
		item, err := scanRuleSet(rows, false)
		if err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

// GetRoutingRuleSet returns one set. Text is included when it is small enough
// to edit by hand.
func (s *Store) GetRoutingRuleSet(id int64) (RoutingRuleSetView, error) {
	row := s.db.QueryRow(`SELECT id, name, description, source_kind, source_format, preset_key,
		entry_count, byte_size, sha256, fetch_error, opaque,
		(SELECT COUNT(*) FROM routing_policies p WHERE p.rule_set_id=routing_rule_sets.id),
		content_json
		FROM routing_rule_sets WHERE id=? AND owner_type IN ('admin','preset')`, id)
	var item RoutingRuleSetView
	var opaque int
	var content string
	err := row.Scan(&item.ID, &item.Name, &item.Description, &item.SourceKind, &item.SourceFormat, &item.PresetKey,
		&item.EntryCount, &item.ByteSize, &item.SHA256, &item.FetchError, &opaque, &item.RefCount, &content)
	if errors.Is(err, sql.ErrNoRows) {
		return RoutingRuleSetView{}, routingErr(404, "规则集不存在")
	}
	if err != nil {
		return RoutingRuleSetView{}, err
	}
	item.Opaque = opaque != 0
	if !item.Opaque && item.EntryCount <= routing.ManualEntryCap && content != "" {
		var doc routing.Document
		if json.Unmarshal([]byte(content), &doc) == nil {
			item.Entries = routing.EditableAdminEntries(doc)
			if len(doc.AdminEntries) == 0 {
				item.Text = routing.FormatText(doc)
			}
		}
	}
	return item, nil
}

func scanRuleSet(rows *sql.Rows, _ bool) (RoutingRuleSetView, error) {
	var item RoutingRuleSetView
	var opaque int
	err := rows.Scan(&item.ID, &item.Name, &item.Description, &item.SourceKind, &item.SourceFormat, &item.PresetKey,
		&item.EntryCount, &item.ByteSize, &item.SHA256, &item.FetchError, &opaque, &item.RefCount)
	item.Opaque = opaque != 0
	return item, err
}

// RoutingBundle is the effective overlay for a user. Nil means the renderer
// must be left untouched. proxy-all is decided by the caller and never reaches
// this function.
func (s *Store) RoutingBundle(userID int64) (*routing.Bundle, error) {
	return s.routingBundle(userID, false)
}

// RoutingTraceBundle applies the same eligibility and ordering as the live
// subscription, including the local snapshot of panel-hosted source rules.
func (s *Store) RoutingTraceBundle(userID int64) (*routing.Bundle, error) {
	return s.routingBundle(userID, true)
}

func (s *Store) routingBundle(userID int64, trace bool) (*routing.Bundle, error) {
	enabled, err := s.routingFlag(routingOverlayKey, true)
	if err != nil || !enabled {
		return nil, err
	}
	userRules, err := s.routingFlag(routingUserRulesKey, true)
	if err != nil {
		return nil, err
	}
	prefs := map[int64]bool{}
	prefRows, err := s.db.Query(`SELECT policy_id, enabled FROM routing_user_prefs WHERE user_id=?`, userID)
	if err != nil {
		return nil, err
	}
	for prefRows.Next() {
		var id int64
		var on int
		if err := prefRows.Scan(&id, &on); err != nil {
			prefRows.Close()
			return nil, err
		}
		prefs[id] = on != 0
	}
	prefRows.Close()
	if err := prefRows.Err(); err != nil {
		return nil, err
	}
	rows, err := s.db.Query(`SELECT p.id, p.rule_set_id, p.owner_type, p.owner_user_id, p.action, p.tier, p.user_control, p.sort_order,
		rs.content_json, rs.opaque, rs.entry_count, rs.byte_size, rs.source_format, rs.name, `+routingAudienceCols+`
		FROM routing_policies p
		JOIN routing_rule_sets rs ON rs.id=p.rule_set_id
		WHERE p.enabled=1 AND ((p.owner_type='admin' AND `+routingEligible+`)
 OR (p.owner_type='user' AND p.owner_user_id=?))`, userID, userID, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	type row struct {
		rule routing.PolicyRule
		tier string
		sort int
	}
	var picked []row
	for rows.Next() {
		var id, setID, ownerUser sql.NullInt64
		var ownerType, action, tier, control, content, format, name string
		var sort, opaque, entries, size int
		var audience routing.Audience
		if err := rows.Scan(&id, &setID, &ownerType, &ownerUser, &action, &tier, &control, &sort, &content, &opaque, &entries, &size, &format, &name, &audience.Kind, &audience.ID, &audience.Name); err != nil {
			return nil, err
		}
		if !policyApplies(ownerType, ownerUser.Int64, userID, control, id.Int64, prefs, userRules) {
			continue
		}
		rule := routing.PolicyRule{
			ID: id.Int64, SetID: setID.Int64, Action: action, Opaque: opaque != 0, RawFormat: format,
			EntryCount: entries, ByteSize: size,
		}
		if trace {
			rule.Name, rule.Tier = name, tier
			if ownerType == "admin" {
				rule.Audience = &audience
			}
			if !rule.Opaque {
				rule.EntryCount, rule.ByteSize = 0, 0
			}
		}
		if !rule.Opaque && (!rule.Hosted() || format == routing.AdminEntryFormat) {
			if err := json.Unmarshal([]byte(content), &rule.Doc); err != nil || rule.Doc.Empty() {
				continue
			}
			rule.Mainland = strings.EqualFold(action, "direct") && routing.DocumentHasMainland(rule.Doc)
		} else if !rule.Opaque && content != "" && rule.Hosted() {
			if strings.EqualFold(action, "direct") {
				var sniffed routing.Document
				if json.Unmarshal([]byte(content), &sniffed) == nil {
					rule.Mainland = routing.DocumentHasMainland(sniffed)
				}
			}
			// Keep the document empty in the subscription path. The panel hosts it.
		} else if rule.Opaque && format != "singbox-srs" && !strings.HasPrefix(format, "singbox") {
			continue
		}
		if rule.Doc.Empty() && !rule.Opaque && !rule.Hosted() {
			continue
		}
		picked = append(picked, row{rule: rule, tier: tier, sort: sort})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	sort.SliceStable(picked, func(i, j int) bool {
		rank := func(tier string) int {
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
		if rank(picked[i].tier) != rank(picked[j].tier) {
			return rank(picked[i].tier) < rank(picked[j].tier)
		}
		if picked[i].sort != picked[j].sort {
			return picked[i].sort < picked[j].sort
		}
		return picked[i].rule.ID < picked[j].rule.ID
	})
	if len(picked) == 0 {
		return nil, nil
	}
	bundle := &routing.Bundle{Rules: make([]routing.PolicyRule, 0, len(picked))}
	for _, item := range picked {
		doc := item.rule.Doc
		if item.rule.RawFormat != routing.AdminEntryFormat {
			bundle.Rules = append(bundle.Rules, item.rule)
			continue
		}
		// Each authored leaf keeps its exact place in this policy's sorted
		// slot; the compiler must not collapse/reorder other actions.
		if len(doc.AdminEntries) != len(doc.Rules) || len(doc.AdminEntries) == 0 {
			continue
		}
		for j, entry := range doc.AdminEntries {
			part := routing.PolicyRule{ID: item.rule.ID, Action: item.rule.Action, Doc: routing.Document{Version: doc.Version, Rules: []routing.Rule{doc.Rules[j]}}}
			if entry.Action != "" {
				part.Action = entry.Action
			}
			part.Name, part.Tier, part.Audience = item.rule.Name, item.rule.Tier, item.rule.Audience
			part.BeforeBlock = item.tier == "admin_locked" && entry.BeforeBlock
			part.Mainland = strings.EqualFold(part.Action, "direct") && routing.DocumentHasMainland(part.Doc)
			bundle.Rules = append(bundle.Rules, part)
		}
	}
	if bundle.Empty() {
		return nil, nil
	}
	return bundle, nil
}

func policyApplies(ownerType string, ownerUser, userID int64, control string, policyID int64, prefs map[int64]bool, userRules bool) bool {
	switch ownerType {
	case "user":
		return userRules && ownerUser == userID
	case "admin":
		switch control {
		case "locked_on":
			return true
		case "locked_off":
			return false
		case "optional_on":
			if on, ok := prefs[policyID]; ok {
				return on
			}
			return true
		case "optional_off":
			if on, ok := prefs[policyID]; ok {
				return on
			}
			return false
		default:
			return false
		}
	default:
		return false
	}
}

func (s *Store) insertRuleSet(tx *sql.Tx, in RoutingWrite, ownerType, sourceKind, presetKey string, presetRevision int) (int64, error) {
	doc, format, err := s.parseManual(tx, in)
	if err != nil {
		return 0, err
	}
	name, err := cleanRoutingName(in.Name)
	if err != nil {
		return 0, err
	}
	desc, err := cleanRoutingDescription(in.Description)
	if err != nil {
		return 0, err
	}
	if err := ensureUniqueName(tx, name, 0); err != nil {
		return 0, err
	}
	if err := s.ensureSetQuota(tx, 1); err != nil {
		return 0, err
	}
	raw, sum, size, err := encodeDoc(doc)
	if err != nil {
		return 0, err
	}
	if !in.AllowDuplicate {
		if dupID, dupName, ok := findDuplicate(tx, sum, 0); ok {
			return 0, &RoutingError{Status: 409, Msg: "与已有规则集「" + dupName + "」内容相同，仍要创建吗？", Data: map[string]any{"duplicate_of": map[string]any{"id": dupID, "name": dupName}}}
		}
	}
	now := time.Now().Unix()
	if strings.TrimSpace(format) == "" {
		format = "plain"
	}
	res, err := tx.Exec(`INSERT INTO routing_rule_sets(
		owner_type, preset_key, preset_revision, name, description, source_kind, source_format,
		content_json, entry_count, byte_size, sha256, created_at, updated_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		ownerType, presetKey, presetRevision, name, desc, sourceKind, format,
		string(raw), doc.EntryCount(), size, sum, now, now)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func (s *Store) replaceRuleSetContent(tx *sql.Tx, setID int64, in RoutingWrite) (routing.Document, error) {
	set, err := loadAdminSet(tx, setID)
	if err != nil {
		return routing.Document{}, err
	}
	var prior routing.Document
	if in.Entries == nil && json.Unmarshal([]byte(set.content), &prior) == nil && len(prior.AdminEntries) > 0 {
		return routing.Document{}, routingErr(409, "此规则集使用逐条动作，请刷新页面并使用新的规则编辑器。")
	}
	if in.Entries != nil {
		var source, owner, preset string
		if err := tx.QueryRow(`SELECT source_kind, owner_type, preset_key FROM routing_rule_sets WHERE id=?`, setID).Scan(&source, &owner, &preset); err != nil {
			return routing.Document{}, err
		}
		if (source != "manual" && source != "text" && source != "file") || owner != "admin" || preset != "" || set.opaque {
			return routing.Document{}, routingErr(400, "仅非共享手工、文本或可编辑文件规则集可使用逐条动作；其他来源请新建策略。")
		}
		var references int
		if err := tx.QueryRow(`SELECT count(*) FROM routing_policies WHERE rule_set_id=?`, setID).Scan(&references); err != nil {
			return routing.Document{}, err
		}
		if references != 1 {
			return routing.Document{}, routingErr(409, "共享规则集不能在单个策略内替换。")
		}
	}

	if strings.TrimSpace(in.Name) == "" {
		in.Name = set.name
	}
	doc, format, err := s.parseManual(tx, in)
	if err != nil {
		return routing.Document{}, err
	}
	name, err := cleanRoutingName(in.Name)
	if err != nil {
		return routing.Document{}, err
	}
	desc, err := cleanRoutingDescription(in.Description)
	if err != nil {
		return routing.Document{}, err
	}
	if err := ensureUniqueName(tx, name, setID); err != nil {
		return routing.Document{}, err
	}
	raw, sum, size, err := encodeDoc(doc)
	if err != nil {
		return routing.Document{}, err
	}
	if !in.AllowDuplicate {
		if dupID, dupName, ok := findDuplicate(tx, sum, setID); ok {
			return routing.Document{}, &RoutingError{Status: 409, Msg: "与已有规则集「" + dupName + "」内容相同，仍要创建吗？", Data: map[string]any{"duplicate_of": map[string]any{"id": dupID, "name": dupName}}}
		}
	}
	if strings.TrimSpace(format) == "" {
		format = "plain"
	}
	_, err = tx.Exec(`UPDATE routing_rule_sets SET name=?, description=?, source_format=?, content_json=?, entry_count=?, byte_size=?, sha256=?, updated_at=? WHERE id=?`,
		name, desc, format, string(raw), doc.EntryCount(), size, sum, time.Now().Unix(), setID)
	return doc, err
}

func (s *Store) renameRuleSet(tx *sql.Tx, setID int64, name, description string, forceDesc bool) (int64, error) {
	set, err := loadAdminSet(tx, setID)
	if err != nil {
		return 0, err
	}
	if strings.TrimSpace(name) == "" {
		name = set.name
	}
	clean, err := cleanRoutingName(name)
	if err != nil {
		return 0, err
	}
	desc := set.description
	if forceDesc || strings.TrimSpace(description) != "" {
		desc, err = cleanRoutingDescription(description)
		if err != nil {
			return 0, err
		}
	}
	if err := ensureUniqueName(tx, clean, setID); err != nil {
		return 0, err
	}
	_, err = tx.Exec(`UPDATE routing_rule_sets SET name=?, description=?, updated_at=? WHERE id=?`, clean, desc, time.Now().Unix(), setID)
	return setID, err
}

func (s *Store) parseManual(tx *sql.Tx, in RoutingWrite) (routing.Document, string, error) {
	var doc routing.Document
	var format string
	if in.Entries != nil {
		if in.Text != nil {
			return doc, "", routingErr(400, "规则文本和逐条规则不能同时提交")
		}
		var err error
		doc, err = routing.AdminDocument(*in.Entries)
		if err != nil {
			return doc, "", routingErr(400, err.Error())
		}
		format = routing.AdminEntryFormat
	} else {
		if in.Text == nil {
			return doc, "", routingErr(400, "请至少添加一条规则")
		}
		res := routing.Parse(*in.Text, in.Format)
		if res.Rejected {
			msg := res.RejectReason
			if msg == "" {
				msg = "请至少添加一条规则"
			}
			return doc, "", &RoutingError{Status: 400, Msg: msg, Issues: res.Issues}
		}
		doc, format = res.Document, res.Format
	}

	limits := routing.DefaultLimits()
	if raw := settingTx(tx, routingLimitsKey); raw != "" {
		var parsed routing.Limits
		if json.Unmarshal([]byte(raw), &parsed) == nil {
			if normalized, msg := routing.NormalizeLimits(parsed); msg == "" {
				limits = normalized
			}
		}
	}
	capEntries := routing.ManualCap(limits.Admin.MaxEntries)
	if n := doc.EntryCount(); n > capEntries {
		if capEntries >= routing.ManualEntryCap {
			return routing.Document{}, "", routingErr(400, fmt.Sprintf("条目过多：手动编辑最多 %d 条，当前 %d 条。更大的规则集将在后续导入功能中支持。", routing.ManualEntryCap, n))
		}
		return routing.Document{}, "", routingErr(400, fmt.Sprintf("条目过多：最多 %d 条，当前 %d 条", capEntries, n))
	}
	return doc, format, nil
}

func settingTx(tx *sql.Tx, key string) string {
	var v string
	if err := tx.QueryRow(`SELECT value FROM settings WHERE key=?`, key).Scan(&v); err != nil {
		return ""
	}
	return v
}

func encodeDoc(doc routing.Document) ([]byte, string, int, error) {
	raw, err := routing.CanonicalJSON(doc)
	if err != nil {
		return nil, "", 0, err
	}
	sum, size, err := routing.Sum(doc)
	return raw, sum, size, err
}

func (s *Store) ensureSetQuota(tx *sql.Tx, adding int) error {
	limits := routing.DefaultLimits()
	if raw := settingTx(tx, routingLimitsKey); raw != "" {
		var parsed routing.Limits
		if json.Unmarshal([]byte(raw), &parsed) == nil {
			if normalized, msg := routing.NormalizeLimits(parsed); msg == "" {
				limits = normalized
			}
		}
	}
	var n int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM routing_rule_sets WHERE owner_type IN ('admin','preset')`).Scan(&n); err != nil {
		return err
	}
	if n+adding > limits.Admin.MaxRuleSets {
		return routingErr(400, fmt.Sprintf("规则集过多：最多 %d 个", limits.Admin.MaxRuleSets))
	}
	return nil
}

func loadAdminSet(tx *sql.Tx, id int64) (routingSetRow, error) {
	var row routingSetRow
	var opaque int
	err := tx.QueryRow(`SELECT id, name, description, content_json, opaque FROM routing_rule_sets WHERE id=? AND owner_type IN ('admin','preset')`, id).
		Scan(&row.id, &row.name, &row.description, &row.content, &opaque)
	if errors.Is(err, sql.ErrNoRows) {
		return row, routingErr(404, "规则集不存在")
	}
	row.opaque = opaque != 0
	return row, err
}

func ensureUniqueName(tx *sql.Tx, name string, exceptID int64) error {
	var n int
	err := tx.QueryRow(`SELECT COUNT(*) FROM routing_rule_sets WHERE owner_type IN ('admin','preset') AND name=? AND id!=?`, name, exceptID).Scan(&n)
	if err != nil {
		return err
	}
	if n > 0 {
		return routingErr(400, "已有同名规则")
	}
	return nil
}

func findDuplicate(tx *sql.Tx, sum string, exceptID int64) (int64, string, bool) {
	var id int64
	var name string
	err := tx.QueryRow(`SELECT id, name FROM routing_rule_sets WHERE owner_type IN ('admin','preset') AND sha256=? AND id!=? LIMIT 1`, sum, exceptID).Scan(&id, &name)
	if err != nil {
		return 0, "", false
	}
	return id, name, true
}

// Validate the stored document, including references to an existing set
// and metadata-only edits. An optional or user rule may not jump over a
// mandatory administrator policy.
func checkBeforeBlockTier(tx *sql.Tx, setID int64, tier string) error {
	if tier == "admin_locked" {
		return nil
	}
	var content string
	err := tx.QueryRow(`SELECT content_json FROM routing_rule_sets WHERE id=? AND source_format=?`, setID, routing.AdminEntryFormat).Scan(&content)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	var doc routing.Document
	if err := json.Unmarshal([]byte(content), &doc); err != nil {
		return err
	}
	for _, e := range doc.AdminEntries {
		if e.BeforeBlock {
			return routingErr(400, "模板拦截前放行只适用于强制策略，请调整权限或关闭优先放行")
		}
	}
	return nil
}

func insertPolicy(tx *sql.Tx, setID int64, in RoutingWrite, presetKey string) (int64, error) {
	target := routing.Audience{Kind: "all"}
	if in.Audience != nil {
		if err := validateRoutingAudience(tx, in.Audience); err != nil {
			return 0, err
		}
		target = *in.Audience
	}
	action, err := normalizeActionWrite(firstNonEmpty(in.Action, "proxy"), "")
	if err != nil {
		return 0, err
	}
	control, err := resolveControl(in, "")
	if err != nil {
		return 0, err
	}
	tier := tierFor(control)
	if err := checkBeforeBlockTier(tx, setID, tier); err != nil {
		return 0, err
	}
	enabled := 1
	if in.Enabled != nil && !*in.Enabled {
		enabled = 0
	}
	order, err := nextSort(tx, tier)
	if err != nil {
		return 0, err
	}
	customized := 0
	if presetKey != "" {
		if preset, ok := routing.PresetByKey(presetKey); ok && (preset.DefaultAction != action || preset.DefaultControl != control) {
			customized = 1
		}
	}
	now := time.Now().Unix()
	res, err := tx.Exec(`INSERT INTO routing_policies(
		rule_set_id, owner_type, action, tier, user_control, sort_order, enabled, customized, created_at, updated_at, creator_user_id,audience_kind,audience_id)
		VALUES(?,'admin',?,?,?,?,?,?,?,?,NULLIF(?,0),?,?)`, setID, action, tier, control, order, enabled, customized, now, now, in.CreatorUserID, target.Kind, target.ID)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func presetCustomized(tx *sql.Tx, setID int64, action, control string) bool {
	var key string
	if err := tx.QueryRow(`SELECT preset_key FROM routing_rule_sets WHERE id=?`, setID).Scan(&key); err != nil || key == "" {
		return false
	}
	preset, ok := routing.PresetByKey(key)
	if !ok {
		return false
	}
	return preset.DefaultAction != action || preset.DefaultControl != control
}

func nextSort(tx *sql.Tx, tier string) (int, error) {
	var n sql.NullInt64
	err := tx.QueryRow(`SELECT MAX(sort_order) FROM routing_policies WHERE owner_type='admin' AND tier=?`, tier).Scan(&n)
	if err != nil {
		return 0, err
	}
	return int(n.Int64) + 10, nil
}

func resolveControl(in RoutingWrite, existing string) (string, error) {
	if c := strings.TrimSpace(in.UserControl); c != "" {
		switch c {
		case "locked_on", "locked_off", "optional_on", "optional_off":
			return c, nil
		default:
			return "", routingErr(400, "用户权限无效")
		}
	}
	if in.UserCanToggle == nil && in.DefaultOn == nil {
		if existing != "" {
			return existing, nil
		}
		return "optional_on", nil
	}
	can := true
	if in.UserCanToggle != nil {
		can = *in.UserCanToggle
	}
	on := true
	if in.DefaultOn != nil {
		on = *in.DefaultOn
	}
	if !can {
		return "locked_on", nil
	}
	if on {
		return "optional_on", nil
	}
	return "optional_off", nil
}

func tierFor(control string) string {
	switch control {
	case "optional_on", "optional_off":
		return "admin_optional"
	default:
		return "admin_locked"
	}
}

// Existing policies may retain the retired action, but a write must not add it
// to another policy or reintroduce it after an explicit switch away.
func normalizeActionWrite(action, previous string) (string, error) {
	next, err := normalizeAction(action)
	if err == nil && next == "ai" && previous != "ai" {
		return "", routingErr(400, "AI 专用动作已停用新增，请选择其他动作")
	}
	return next, err
}

func normalizeAction(action string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(action)) {
	case "proxy", "direct", "block", "ai":
		return strings.ToLower(strings.TrimSpace(action)), nil
	default:
		return "", routingErr(400, "动作无效")
	}
}

func cleanRoutingName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", routingErr(400, "请填写名称")
	}
	if utf8.RuneCountInString(name) > 40 {
		return "", routingErr(400, "名称最多 40 个字")
	}
	return name, nil
}

func cleanRoutingDescription(desc string) (string, error) {
	desc = strings.TrimSpace(desc)
	if utf8.RuneCountInString(desc) > 200 {
		return "", routingErr(400, "说明最多 200 个字")
	}
	return desc, nil
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}
