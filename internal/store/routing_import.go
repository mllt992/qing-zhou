package store

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"qingzhou/internal/routing"
)

// RoutingImport is a confirmed preview ready to store.
type RoutingImport struct {
	Audience        *routing.Audience
	CreatorUserID   int64 // admin actor only; not content-supplied
	Version         int64
	Name            string
	Description     string
	Action          string
	UserControl     string
	UserCanToggle   *bool
	DefaultOn       *bool
	Enabled         *bool
	Format          string
	SourceKind      string
	SourceURL       string
	RefreshInterval int
	Document        routing.Document
	Opaque          bool
	Raw             []byte
	AllowDuplicate  bool
	// UserID is set for a caller's own rule. Zero means an administrator import.
	UserID int64
}

// RoutingRefresh is one URL-backed rule set whose interval has elapsed.
type RoutingRefresh struct {
	ID       int64
	URL      string
	Format   string
	UserID   int64
	Admin    bool
	MaxBytes int
}

// ImportRoutingRule stores a parsed snapshot and the policy that uses it.
func (s *Store) ImportRoutingRule(in RoutingImport) (int64, int64, error) {
	var id, version int64
	err := s.routingTx(func(tx *sql.Tx) error {
		var err error
		if in.UserID > 0 {
			if err = requireUserRules(tx); err != nil {
				return err
			}
			if err = expectUserVersion(tx, in.UserID, in.Version); err != nil {
				return err
			}
		} else if version, err = bumpRoutingVersion(tx, in.Version); err != nil {
			return err
		}
		setID, err := s.insertImportedSet(tx, in)
		if err != nil {
			return err
		}
		if in.UserID > 0 {
			id, err = insertUserPolicy(tx, in.UserID, setID, UserRuleWrite{Name: in.Name, Action: in.Action, Enabled: in.Enabled})
			if err != nil {
				return err
			}
			version, err = bumpUserRev(tx, in.UserID)
			return err
		}
		policyID, err := insertPolicy(tx, setID, RoutingWrite{
			CreatorUserID: in.CreatorUserID, Audience: in.Audience, Name: in.Name, Action: in.Action, UserControl: in.UserControl,
			UserCanToggle: in.UserCanToggle, DefaultOn: in.DefaultOn, Enabled: in.Enabled,
		}, "")
		if err != nil {
			return err
		}
		id = policyID
		return nil
	})
	return id, version, err
}

func (s *Store) insertImportedSet(tx *sql.Tx, in RoutingImport) (int64, error) {
	limits := readSettingsTx(tx).Limits
	maxEntries := limits.Admin.MaxEntries
	maxBytes := limits.Admin.MaxImportBytes
	if in.UserID > 0 {
		maxEntries = limits.User.MaxEntries
		maxBytes = limits.User.MaxImportBytes
	}
	if !in.Opaque && in.Document.EntryCount() > maxEntries {
		return 0, routingErr(400, fmt.Sprintf("条目过多：最多 %d 条，当前 %d 条", maxEntries, in.Document.EntryCount()))
	}
	rawDoc, sum, size, err := encodeDoc(in.Document)
	if err != nil && !in.Opaque {
		return 0, err
	}
	blob := in.Raw
	if in.Opaque {
		if len(blob) == 0 {
			return 0, routingErr(400, "请至少添加一条规则")
		}
		digest := sha256.Sum256(blob)
		sum = hex.EncodeToString(digest[:])
		size = len(blob)
		rawDoc = []byte("")
	}
	if size > maxBytes {
		return 0, routingErr(400, importTooBig(in.UserID > 0, maxBytes))
	}
	name, err := cleanRoutingName(in.Name)
	if err != nil {
		return 0, err
	}
	desc, err := cleanRoutingDescription(in.Description)
	if err != nil {
		return 0, err
	}
	if in.UserID > 0 {
		if err := ensureUserName(tx, in.UserID, name, 0); err != nil {
			return 0, err
		}
		if err := ensureUserSetQuota(tx, in.UserID, 1); err != nil {
			return 0, err
		}
		if !in.AllowDuplicate {
			if dupID, dupName, ok := findUserDuplicate(tx, in.UserID, sum, 0); ok {
				return 0, duplicateSetError(dupID, dupName)
			}
		}
	} else {
		if err := ensureUniqueName(tx, name, 0); err != nil {
			return 0, err
		}
		if err := s.ensureSetQuota(tx, 1); err != nil {
			return 0, err
		}
		if !in.AllowDuplicate {
			if dupID, dupName, ok := findDuplicate(tx, sum, 0); ok {
				return 0, duplicateSetError(dupID, dupName)
			}
		}
	}
	kind := in.SourceKind
	if kind == "" {
		kind = "text"
	}
	format := in.Format
	if format == "" {
		format = "plain"
	}
	ownerType := "admin"
	var owner any
	if in.UserID > 0 {
		ownerType = "user"
		owner = in.UserID
	}
	opaque := 0
	if in.Opaque {
		opaque = 1
	}
	now := time.Now().Unix()
	fetched := int64(0)
	if in.SourceURL != "" {
		fetched = now
	}
	count := 0
	if !in.Opaque {
		count = in.Document.EntryCount()
	}
	res, err := tx.Exec(`INSERT INTO routing_rule_sets(
		owner_type, owner_user_id, name, description, source_kind, source_format, source_url,
		content_json, raw_blob, opaque, entry_count, byte_size, sha256, refresh_interval, fetched_at, created_at, updated_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		ownerType, owner, name, desc, kind, format, in.SourceURL,
		string(rawDoc), blob, opaque, count, size, sum, in.RefreshInterval, fetched, now, now)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func importTooBig(user bool, max int) string {
	if user {
		return fmt.Sprintf("文件超过 %d MiB", max>>20)
	}
	if max >= routing.DefaultAdminImportBytes {
		return "文件超过 5 MiB"
	}
	return fmt.Sprintf("文件超过 %d MiB", max>>20)
}

func duplicateSetError(id int64, name string) error {
	return &RoutingError{Status: 409, Msg: "与已有规则集「" + name + "」内容相同，仍要创建吗？", Data: map[string]any{"duplicate_of": map[string]any{"id": id, "name": name}}}
}

// RoutingRuleEntries pages matchers from one rule set. The caller authorizes.
func (s *Store) RoutingRuleEntries(setID int64, offset, limit int, q string) (UserEntries, error) {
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
	var content string
	var opaque int
	err := s.db.QueryRow(`SELECT content_json, opaque FROM routing_rule_sets WHERE id=?`, setID).Scan(&content, &opaque)
	if errors.Is(err, sql.ErrNoRows) {
		return out, routingErr(404, "规则集不存在")
	}
	if err != nil {
		return out, err
	}
	out.Opaque = opaque != 0
	if out.Opaque || content == "" {
		return out, nil
	}
	var doc routing.Document
	if json.Unmarshal([]byte(content), &doc) != nil {
		return out, nil
	}
	return pageSamples(doc, offset, limit, q), nil
}

func pageSamples(doc routing.Document, offset, limit int, q string) UserEntries {
	out := UserEntries{Items: []routing.Sample{}}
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
		return out
	}
	end := offset + limit
	if end > len(filtered) {
		end = len(filtered)
	}
	out.Items = filtered[offset:end]
	return out
}

// HostedRuleSet is the bytes a subscription client downloads.
type HostedRuleSet struct {
	SHA      string
	Opaque   bool
	Format   string
	Content  string
	Raw      []byte
	Document routing.Document
}

// HostedRuleSetFor returns a set only when it is part of the user's effective
// overlay. proxy-all never reaches this function.
func (s *Store) HostedRuleSetFor(userID, setID int64) (HostedRuleSet, error) {
	bundle, err := s.RoutingBundle(userID)
	if err != nil {
		return HostedRuleSet{}, err
	}
	allowed := false
	if bundle != nil {
		for _, rule := range bundle.Rules {
			if rule.SetID == setID {
				allowed = true
				break
			}
		}
	}
	if !allowed {
		return HostedRuleSet{}, routingErr(404, "规则集不存在")
	}
	var out HostedRuleSet
	var opaque int
	err = s.db.QueryRow(`SELECT sha256, opaque, source_format, content_json, raw_blob FROM routing_rule_sets WHERE id=?`, setID).
		Scan(&out.SHA, &opaque, &out.Format, &out.Content, &out.Raw)
	if errors.Is(err, sql.ErrNoRows) {
		return HostedRuleSet{}, routingErr(404, "规则集不存在")
	}
	if err != nil {
		return HostedRuleSet{}, err
	}
	out.Opaque = opaque != 0
	if !out.Opaque && out.Content != "" {
		_ = json.Unmarshal([]byte(out.Content), &out.Document)
	}
	return out, nil
}

// ListDueRoutingRefreshes returns URL snapshots whose interval has elapsed.
func (s *Store) ListDueRoutingRefreshes(now int64) ([]RoutingRefresh, error) {
	limits, err := s.routingLimits()
	if err != nil {
		return nil, err
	}
	rows, err := s.db.Query(`SELECT id, source_url, source_format, owner_type, owner_user_id, refresh_interval
		FROM routing_rule_sets WHERE source_url<>'' AND refresh_interval>0 AND fetched_at+refresh_interval<=?`, now)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []RoutingRefresh
	for rows.Next() {
		var item RoutingRefresh
		var owner string
		var ownerUser sql.NullInt64
		var interval int
		if err := rows.Scan(&item.ID, &item.URL, &item.Format, &owner, &ownerUser, &interval); err != nil {
			return nil, err
		}
		item.Admin = owner != "user"
		if ownerUser.Valid {
			item.UserID = ownerUser.Int64
		}
		item.MaxBytes = limits.Admin.MaxImportBytes
		if !item.Admin {
			item.MaxBytes = limits.User.MaxImportBytes
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

// ApplyRoutingFetch replaces a URL snapshot, or records the error and keeps
// the previous bytes when msg is not empty.
func (s *Store) ApplyRoutingFetch(id int64, body []byte, format, msg string) error {
	return s.routingTx(func(tx *sql.Tx) error {
		now := time.Now().Unix()
		if msg != "" {
			_, err := tx.Exec(`UPDATE routing_rule_sets SET fetch_error=?, fetched_at=?, updated_at=? WHERE id=?`, msg, now, now, id)
			return err
		}
		opaque := routing.IsSRS(body)
		var content string
		var count, size int
		var sum string
		if opaque {
			digest := sha256.Sum256(body)
			sum = hex.EncodeToString(digest[:])
			size = len(body)
			format = "singbox-srs"
		} else {
			res := routing.Parse(string(body), format)
			if res.Rejected {
				_, err := tx.Exec(`UPDATE routing_rule_sets SET fetch_error=?, fetched_at=?, updated_at=? WHERE id=?`, res.RejectReason, now, now, id)
				return err
			}
			raw, digest, n, err := encodeDoc(res.Document)
			if err != nil {
				return err
			}
			content = string(raw)
			sum = digest
			size = n
			count = res.Document.EntryCount()
			format = res.Format
			body = nil
		}
		_, err := tx.Exec(`UPDATE routing_rule_sets SET source_format=?, content_json=?, raw_blob=?, opaque=?, entry_count=?, byte_size=?, sha256=?, fetch_error='', fetched_at=?, updated_at=? WHERE id=?`,
			format, content, body, boolInt(opaque), count, size, sum, now, now, id)
		return err
	})
}

func boolInt(v bool) int {
	if v {
		return 1
	}
	return 0
}

// RoutingURLSet loads one URL-backed rule set for a manual refresh.
func (s *Store) RoutingURLSet(id int64) (RoutingRefresh, error) {
	limits, err := s.routingLimits()
	if err != nil {
		return RoutingRefresh{}, err
	}
	var item RoutingRefresh
	var owner string
	var ownerUser sql.NullInt64
	err = s.db.QueryRow(`SELECT id, source_url, source_format, owner_type, owner_user_id FROM routing_rule_sets WHERE id=? AND source_url<>''`, id).
		Scan(&item.ID, &item.URL, &item.Format, &owner, &ownerUser)
	if errors.Is(err, sql.ErrNoRows) {
		return RoutingRefresh{}, routingErr(400, "这条规则不是 URL 导入")
	}
	if err != nil {
		return RoutingRefresh{}, err
	}
	item.Admin = owner != "user"
	if ownerUser.Valid {
		item.UserID = ownerUser.Int64
	}
	item.MaxBytes = limits.Admin.MaxImportBytes
	if !item.Admin {
		item.MaxBytes = limits.User.MaxImportBytes
	}
	return item, nil
}

// RuleSetIDForPolicy maps a policy the user can see to its rule set.
func (s *Store) RuleSetIDForPolicy(policyID int64) (int64, error) {
	var id int64
	err := s.db.QueryRow(`SELECT rule_set_id FROM routing_policies WHERE id=?`, policyID).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, routingErr(404, "规则不存在")
	}
	return id, err
}
