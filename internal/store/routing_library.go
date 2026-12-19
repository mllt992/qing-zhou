package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"qingzhou/internal/routing"
)

func migrateSharedRoutingLibrary(tx *sql.Tx) error {
	_, err := tx.Exec(`
CREATE TABLE routing_library_submissions (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 submitter_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 lineage_root INTEGER REFERENCES routing_library_submissions(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL DEFAULT 1,
 name TEXT NOT NULL,
 description TEXT NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('direct','proxy','block')),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 entry_count INTEGER NOT NULL,
 content_json TEXT NOT NULL,
 sha256 TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 review_note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX routing_library_owner_idx ON routing_library_submissions(submitter_user_id, id);
CREATE INDEX routing_library_status_idx ON routing_library_submissions(status, id);
CREATE UNIQUE INDEX routing_library_open_content_idx ON routing_library_submissions(submitter_user_id, sha256, action) WHERE status IN ('pending','approved');
CREATE UNIQUE INDEX routing_library_one_pending_version ON routing_library_submissions(lineage_root) WHERE lineage_root IS NOT NULL AND status='pending';
CREATE UNIQUE INDEX routing_library_version_idx ON routing_library_submissions(lineage_root,revision);
CREATE TABLE routing_library_installs (
 submission_id INTEGER NOT NULL REFERENCES routing_library_submissions(id) ON DELETE CASCADE,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 installed_name TEXT NOT NULL,
 policy_id INTEGER NOT NULL UNIQUE REFERENCES routing_policies(id) ON DELETE CASCADE,
 PRIMARY KEY (submission_id,user_id)
);
 `)
	return err
}

type RoutingLibrarySubmission struct {
	ID               int64            `json:"id"`
	Name             string           `json:"name"`
	Description      string           `json:"description"`
	Action           string           `json:"action,omitempty"`
	Status           string           `json:"status"`
	EntryCount       int              `json:"entry_count"`
	CreatedAt        int64            `json:"created_at"`
	ReviewNote       string           `json:"review_note,omitempty"`
	Version          int              `json:"version"`
	InstalledVersion int              `json:"installed_version,omitempty"`
	IsLatestApproved bool             `json:"is_latest_approved,omitempty"`
	Entries          []routing.Sample `json:"entries,omitempty"`
}

const routingLibraryCols = "s.id,s.name,s.description,s.action,s.status,s.entry_count,s.created_at,s.revision"
const libraryRoot = "COALESCE(s.lineage_root,s.id)"
const libraryLatest = `NOT EXISTS (SELECT 1 FROM routing_library_submissions newer WHERE COALESCE(newer.lineage_root,newer.id)=COALESCE(s.lineage_root,s.id) AND newer.status='approved' AND newer.revision>s.revision)`
const libraryInstalledVersion = `COALESCE((SELECT MAX(inst.revision) FROM routing_library_installs i JOIN routing_library_submissions inst ON inst.id=i.submission_id WHERE i.user_id=? AND COALESCE(inst.lineage_root,inst.id)=COALESCE(s.lineage_root,s.id)),0)`

func scanRoutingLibrary(row interface{ Scan(...any) error }, detail bool) (RoutingLibrarySubmission, error) {
	var out RoutingLibrarySubmission
	var raw string
	dest := []any{&out.ID, &out.Name, &out.Description, &out.Action, &out.Status, &out.EntryCount, &out.CreatedAt, &out.Version, &out.InstalledVersion, &out.IsLatestApproved, &out.ReviewNote}
	if detail {
		dest = append(dest, &raw)
	}
	if err := row.Scan(dest...); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return out, routingErr(404, "未找到共享规则")
		}
		return out, err
	}
	if detail {
		var doc routing.Document
		if err := json.Unmarshal([]byte(raw), &doc); err != nil {
			return out, err
		}
		out.Entries = routing.AdminEntrySamples(doc)
	}
	return out, nil
}

// ListRoutingLibrary selects either the approved catalog, a private owner list,
// or the privileged review queue. The catalog never includes review notes.
func (s *Store) ListRoutingLibrary(userID int64, own, admin bool, status string) ([]RoutingLibrarySubmission, error) {
	return s.ListRoutingLibraryPage(userID, own, admin, status, "", 200, 0)
}

func (s *Store) ListRoutingLibraryPage(userID int64, own, admin bool, status, search string, limit, offset int) ([]RoutingLibrarySubmission, error) {
	const match = " AND instr(lower(s.name || ' ' || s.description), lower(?))>0"
	var rows *sql.Rows
	var err error
	switch {
	case admin:
		switch status {
		case "", "pending", "approved", "rejected":
		default:
			return nil, routingErr(400, "审核状态无效")
		}
		rows, err = s.db.Query("SELECT "+routingLibraryCols+",0,(s.status='approved' AND "+libraryLatest+"),review_note FROM routing_library_submissions s WHERE (?='' OR s.status=?)"+match+" ORDER BY (s.status='pending') DESC, s.id DESC LIMIT ? OFFSET ?", status, status, search, limit, offset)
	case own:
		rows, err = s.db.Query("SELECT "+routingLibraryCols+","+libraryInstalledVersion+",(s.status='approved' AND "+libraryLatest+"),review_note FROM routing_library_submissions s WHERE s.submitter_user_id=?"+match+" ORDER BY s.id DESC LIMIT ? OFFSET ?", userID, userID, search, limit, offset)
	default:
		rows, err = s.db.Query("SELECT "+routingLibraryCols+","+libraryInstalledVersion+",1,'' FROM routing_library_submissions s WHERE s.status='approved' AND "+libraryLatest+match+" ORDER BY s.id DESC LIMIT ? OFFSET ?", userID, search, limit, offset)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []RoutingLibrarySubmission{}
	for rows.Next() {
		item, err := scanRoutingLibrary(rows, false)
		if err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (s *Store) GetRoutingLibrary(userID, id int64, admin bool) (RoutingLibrarySubmission, error) {
	return scanRoutingLibrary(s.db.QueryRow("SELECT "+routingLibraryCols+","+libraryInstalledVersion+",(s.status='approved' AND "+libraryLatest+")"+
		",CASE WHEN ? OR s.submitter_user_id=? THEN s.review_note ELSE '' END,s.content_json FROM routing_library_submissions s WHERE s.id=? AND (? OR s.status='approved' OR s.submitter_user_id=?)",
		userID, admin, userID, id, admin, userID), true)
}

func (s *Store) SubmitRoutingLibrary(userID, ruleID, previousID int64, name, description string) (int64, error) {
	name, err := cleanRoutingName(name)
	if err != nil {
		return 0, err
	}
	description, err = cleanRoutingDescription(description)
	if err != nil {
		return 0, err
	}
	var id int64
	err = s.routingTx(func(tx *sql.Tx) error {
		if err := requireUserRules(tx); err != nil {
			return err
		}
		var raw, action string
		var opaque bool
		err := tx.QueryRow(`SELECT rs.content_json,p.action,rs.opaque FROM routing_policies p
   JOIN routing_rule_sets rs ON rs.id=p.rule_set_id
   WHERE p.id=? AND p.owner_type='user' AND p.owner_user_id=?
   AND rs.owner_type='user' AND rs.owner_user_id=?`, ruleID, userID, userID).Scan(&raw, &action, &opaque)
		if errors.Is(err, sql.ErrNoRows) {
			return routingErr(404, "未找到自己的规则")
		}
		if err != nil {
			return err
		}
		if _, err := normalizeActionWrite(action, ""); err != nil {
			return err
		}
		var doc routing.Document
		if opaque || json.Unmarshal([]byte(raw), &doc) != nil || len(routing.EditableAdminEntries(doc)) == 0 || doc.EntryCount() > routing.ManualEntryCap {
			return routingErr(400, "此规则无法安全复制。仅支持可编辑的普通规则条目")
		}
		if len(doc.AdminEntries) != 0 {
			return routingErr(400, "此规则格式不能提交共享")
		}
		canonical, sum, _, err := encodeDoc(doc)
		if err != nil {
			return err
		}
		var root sql.NullInt64
		revision := 1
		if previousID > 0 {
			err = tx.QueryRow("SELECT "+libraryRoot+" FROM routing_library_submissions s WHERE s.id=? AND s.submitter_user_id=? AND s.status='approved' AND "+libraryLatest, previousID, userID).Scan(&root)
			if errors.Is(err, sql.ErrNoRows) {
				return routingErr(409, "只能从自己最新通过的版本发起更新")
			}
			if err != nil {
				return err
			}
			var pending int
			if err = tx.QueryRow(`SELECT MAX(revision)+1, SUM(status='pending') FROM routing_library_submissions WHERE id=? OR lineage_root=?`, root.Int64, root.Int64).Scan(&revision, &pending); err != nil {
				return err
			}
			if pending > 0 {
				return routingErr(409, "已有版本正在审核")
			}
		}
		var n int
		if err := tx.QueryRow(`SELECT count(*) FROM routing_library_submissions WHERE submitter_user_id=? AND sha256=? AND action=? AND status IN ('pending','approved')`, userID, sum, action).Scan(&n); err != nil {
			return err
		}
		if n > 0 {
			return routingErr(409, "相同规则已提交")
		}
		if err := tx.QueryRow(`SELECT count(*) FROM routing_library_submissions WHERE submitter_user_id=? AND (status='pending' OR created_at>=?)`, userID, time.Now().Add(-24*time.Hour).Unix()).Scan(&n); err != nil {
			return err
		}
		if n >= 20 {
			return routingErr(429, "提交次数过多，请等待审核或稍后重试")
		}
		res, err := tx.Exec(`INSERT INTO routing_library_submissions(submitter_user_id,lineage_root,revision,name,description,action,entry_count,content_json,sha256,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
			userID, root, revision, name, description, action, doc.EntryCount(), string(canonical), sum, time.Now().Unix())
		if err != nil {
			return err
		}
		id, err = res.LastInsertId()
		return err
	})
	return id, err
}

func (s *Store) ReviewRoutingLibrary(id int64, decision, note string) error {
	status := ""
	switch decision {
	case "approve":
		status = "approved"
	case "reject":
		status = "rejected"
	default:
		return routingErr(400, "审核决定无效")
	}
	note, err := cleanRoutingDescription(strings.TrimSpace(note))
	if err != nil {
		return err
	}
	return s.routingTx(func(tx *sql.Tx) error {
		res, err := tx.Exec(`UPDATE routing_library_submissions SET status=?,review_note=? WHERE id=? AND status='pending'`, status, note, id)
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		if err != nil || n == 1 {
			return err
		}
		var current string
		err = tx.QueryRow(`SELECT status FROM routing_library_submissions WHERE id=?`, id).Scan(&current)
		if errors.Is(err, sql.ErrNoRows) {
			return routingErr(404, "未找到共享规则")
		}
		if err != nil {
			return err
		}
		if current == status {
			return nil
		}
		return routingErr(409, "规则已审核，请刷新")
	})
}

type librarySnapshot struct {
	id, root                     int64
	revision                     int
	name, desc, action, raw, sum string
	entries                      int
}

func loadLatestRoutingLibrary(q interface{ QueryRow(string, ...any) *sql.Row }, id int64) (librarySnapshot, error) {
	var out librarySnapshot
	err := q.QueryRow("SELECT s.id,"+libraryRoot+",s.revision,s.name,s.description,s.action,s.content_json,s.sha256,s.entry_count FROM routing_library_submissions s WHERE s.id=? AND s.status='approved' AND "+libraryLatest, id).Scan(&out.id, &out.root, &out.revision, &out.name, &out.desc, &out.action, &out.raw, &out.sum, &out.entries)
	if errors.Is(err, sql.ErrNoRows) {
		return out, routingErr(404, "共享规则不可用或已有更新版本，请刷新")
	}
	return out, err
}

type libraryInstall struct {
	submission, policy, set int64
	revision                int
	action, raw             string
	modified                bool
}

func loadRoutingLibraryInstall(q interface{ QueryRow(string, ...any) *sql.Row }, userID, root int64) (libraryInstall, error) {
	var out libraryInstall
	err := q.QueryRow(`SELECT pub.id,p.id,rs.id,pub.revision,pub.action,pub.content_json,
 (rs.name<>i.installed_name OR rs.description<>pub.description OR rs.content_json<>pub.content_json OR p.action<>pub.action)
 FROM routing_library_installs i
 JOIN routing_library_submissions pub ON pub.id=i.submission_id
 JOIN routing_policies p ON p.id=i.policy_id
 JOIN routing_rule_sets rs ON rs.id=p.rule_set_id
 WHERE i.user_id=? AND COALESCE(pub.lineage_root,pub.id)=?
 AND p.owner_type='user' AND p.owner_user_id=? AND rs.owner_type='user' AND rs.owner_user_id=?
 ORDER BY pub.revision DESC LIMIT 1`, userID, root, userID, userID).Scan(&out.submission, &out.policy, &out.set, &out.revision, &out.action, &out.raw, &out.modified)
	if errors.Is(err, sql.ErrNoRows) {
		return out, nil
	}
	return out, err
}

type RoutingLibraryChangeEntry struct {
	Before routing.Sample `json:"before"`
	After  routing.Sample `json:"after"`
}
type RoutingLibraryChanges struct {
	FromVersion   int                         `json:"from_version"`
	ToVersion     int                         `json:"to_version"`
	LocalModified bool                        `json:"local_modified"`
	Added         []routing.Sample            `json:"added"`
	Removed       []routing.Sample            `json:"removed"`
	Modified      []RoutingLibraryChangeEntry `json:"modified"`
}

func (s *Store) RoutingLibraryChanges(userID, id int64) (RoutingLibraryChanges, error) {
	var out RoutingLibraryChanges
	sshot, err := loadLatestRoutingLibrary(s.db, id)
	if err != nil {
		return out, err
	}
	old, err := loadRoutingLibraryInstall(s.db, userID, sshot.root)
	if err != nil {
		return out, err
	}
	if old.policy == 0 {
		return out, routingErr(404, "尚未添加此共享规则")
	}
	var source, target routing.Document
	if err = json.Unmarshal([]byte(old.raw), &source); err != nil {
		return out, err
	}
	if err = json.Unmarshal([]byte(sshot.raw), &target); err != nil {
		return out, err
	}
	key := func(e routing.Sample) string { return e.Type + "\x00" + e.Value }
	entries := func(doc routing.Document, action string) ([]routing.Sample, map[string]routing.Sample) {
		list := routing.AdminEntrySamples(doc)
		idx := make(map[string]routing.Sample, len(list))
		for i, e := range list {
			if e.Action == "" {
				e.Action = action
			}
			list[i] = e
			idx[key(e)] = e
		}
		return list, idx
	}
	from, fromIdx := entries(source, old.action)
	to, toIdx := entries(target, sshot.action)
	out = RoutingLibraryChanges{FromVersion: old.revision, ToVersion: sshot.revision, LocalModified: old.modified, Added: []routing.Sample{}, Removed: []routing.Sample{}, Modified: []RoutingLibraryChangeEntry{}}
	for _, e := range to {
		if previous, ok := fromIdx[key(e)]; !ok {
			out.Added = append(out.Added, e)
		} else if previous.Action != e.Action {
			out.Modified = append(out.Modified, RoutingLibraryChangeEntry{Before: previous, After: e})
		}
	}
	for _, e := range from {
		if _, ok := toIdx[key(e)]; !ok {
			out.Removed = append(out.Removed, e)
		}
	}
	return out, nil
}

func (s *Store) InstallRoutingLibrary(userID, id, version int64, upgrade, asCopy bool) (int64, int64, error) {
	if upgrade && asCopy {
		return 0, 0, routingErr(400, "请指定更新或另存副本")
	}
	var policyID, next int64
	err := s.routingTx(func(tx *sql.Tx) error {
		if err := requireUserRules(tx); err != nil {
			return err
		}
		if err := expectUserVersion(tx, userID, version); err != nil {
			return err
		}
		target, err := loadLatestRoutingLibrary(tx, id)
		if err != nil {
			return err
		}
		old, err := loadRoutingLibraryInstall(tx, userID, target.root)
		if err != nil {
			return err
		}
		if old.revision >= target.revision {
			return routingErr(409, "已添加过这个版本")
		}
		if old.policy != 0 && !upgrade && !asCopy {
			return routingErr(409, "请先查看变更，再选择更新或另存副本")
		}
		if old.policy == 0 && (upgrade || asCopy) {
			return routingErr(409, "尚未添加旧版本，请直接添加")
		}
		if upgrade && old.modified {
			return routingErr(409, "已修改过本地规则，可另存为未启用的副本，原规则不会覆盖")
		}
		var doc routing.Document
		if err = json.Unmarshal([]byte(target.raw), &doc); err != nil {
			return err
		}
		name := target.name
		if asCopy {
			suffix := " · v" + strconv.Itoa(target.revision)
			chars := []rune(name)
			if cap := 40 - len([]rune(suffix)); len(chars) > cap {
				chars = chars[:cap]
			}
			name = string(chars) + suffix
		}
		if upgrade {
			limits := readSettingsTx(tx).Limits.User
			if target.entries > limits.MaxEntries || len(target.raw) > limits.MaxImportBytes {
				return routingErr(400, "新版本超出当前个人规则限额")
			}
			if err := ensureUserName(tx, userID, name, old.set); err != nil {
				return err
			}
			if dupID, dupName, ok := findUserDuplicate(tx, userID, target.sum, old.set); ok {
				return duplicateSetError(dupID, dupName)
			}
			now := time.Now().Unix()
			if _, err = tx.Exec(`UPDATE routing_rule_sets SET name=?,description=?,content_json=?,entry_count=?,byte_size=?,sha256=?,updated_at=? WHERE id=? AND owner_user_id=?`, name, target.desc, target.raw, target.entries, len(target.raw), target.sum, now, old.set, userID); err != nil {
				return err
			}
			if _, err = tx.Exec(`UPDATE routing_policies SET action=?,updated_at=? WHERE id=? AND owner_user_id=?`, target.action, now, old.policy, userID); err != nil {
				return err
			}
			if _, err = tx.Exec(`UPDATE routing_library_installs SET submission_id=?,installed_name=? WHERE policy_id=? AND user_id=?`, id, name, old.policy, userID); err != nil {
				return err
			}
			policyID = old.policy
		} else {
			setID, err := s.insertImportedSet(tx, RoutingImport{UserID: userID, Name: name, Description: target.desc, Format: "plain", SourceKind: "manual", Document: doc})
			if err != nil {
				return err
			}
			disabled := false
			policyID, err = insertUserPolicy(tx, userID, setID, UserRuleWrite{Name: name, Action: target.action, Enabled: &disabled})
			if err != nil {
				return err
			}
			if _, err = tx.Exec(`INSERT INTO routing_library_installs(submission_id,user_id,installed_name,policy_id) VALUES (?,?,?,?)`, id, userID, name, policyID); err != nil {
				return fmt.Errorf("remember library installation: %w", err)
			}
		}
		next, err = bumpUserRev(tx, userID)
		return err
	})
	return policyID, next, err
}
