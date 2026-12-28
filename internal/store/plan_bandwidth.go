package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"qingzhou/internal/sbver"
	"qingzhou/internal/singbox"
)

func migratePlanBandwidth(tx *sql.Tx) error {
	for _, table := range []string{"packages", "plan_identities"} {
		for _, col := range []string{"upload_mbps", "download_mbps"} {
			if err := execLegacyStatement(tx, "ALTER TABLE "+table+" ADD COLUMN "+col+" INTEGER NOT NULL DEFAULT 0"); err != nil {
				return err
			}
		}
	}
	if err := execLegacyStatement(tx, "ALTER TABLE plan_identities ADD COLUMN sub_token TEXT NOT NULL DEFAULT ''"); err != nil {
		return err
	}
	_, err := tx.Exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_plan_sub_token ON plan_identities(sub_token) WHERE sub_token<>''")
	return err
}

// Zero means no additional ceiling in this direction.
type Bandwidth struct {
	Upload   int `json:"upload_mbps"`
	Download int `json:"download_mbps"`
}

func (r Bandwidth) Valid() bool {
	return r.Upload >= 0 && r.Download >= 0 && r.Upload <= 1000000 && r.Download <= 1000000
}
func (r Bandwidth) Effective(admin Bandwidth) Bandwidth {
	capRate := func(v, limit int) int {
		if limit > 0 && (v == 0 || v > limit) {
			return limit
		}
		return v
	}
	return Bandwidth{capRate(r.Upload, admin.Upload), capRate(r.Download, admin.Download)}
}
// Effective rate follows the administrator's package ceiling only.
// User self-service bandwidth overrides are disabled to preserve stability
// (avoiding per-user sing-box rebuilds), while legacy DB columns stay intact.
func (b *Bucket) Rate() Bandwidth { return b.AdminRate }

var ErrPlanBandwidth = errors.New("请填写 0 至 1000000 的整数，且不能超过管理员上限")
var ErrUserBandwidthDisabled = errors.New("当前已停用用户自设限速功能")

// UpdatePlanPreference keeps the exclusive plan subscription link flow.
// User-side bandwidth preference writes are disabled.
func (s *Store) UpdatePlanPreference(uid, id int64, rate *Bandwidth, token string) error {
	if rate != nil {
		return ErrUserBandwidthDisabled
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	b, err := scanBucket(tx.QueryRow("SELECT "+subscriptionCols+subscriptionFrom+" WHERE p.id=? AND p.user_id=?", id, uid))
	if err != nil {
		return err
	}
	if b == nil || b.Kind != "plan" || b.PackageID <= 0 || b.Status != "active" || !b.Active(time.Now().Unix()) {
		return ErrBucketNotFound
	}
	if token == "" {
		return ErrBucketNotFound
	}
	result, err := tx.Exec("UPDATE plan_identities SET sub_token=? WHERE user_id=? AND package_id=?", token, uid, b.PackageID)
	if err != nil {
		return err
	}
	if n, err := result.RowsAffected(); err != nil || n != 1 {
		return ErrBucketNotFound
	}
	return tx.Commit()
}

func (s *Store) SubscriptionOwner(token string) (*User, int64, error) {
	if token == "" {
		return nil, 0, nil
	}
	var uid, pid int64
	err := s.db.QueryRow("SELECT user_id,package_id FROM plan_identities WHERE sub_token=? AND sub_token<>''", token).Scan(&uid, &pid)
	if errors.Is(err, sql.ErrNoRows) {
		u, err := s.UserBySubToken(token)
		return u, 0, err
	}
	if err != nil {
		return nil, 0, err
	}
	u, err := s.UserByID(uid)
	return u, pid, err
}

// A scoped subscription must never disclose the aggregate credential. Derive
// from the account secrets and package, independently of URL rotation.
func (b *Bucket) scopedUser(nodeID int64) singbox.User {
	uuid, password := routeWireCredential(fmt.Sprintf("qz-plan-v1:%d:%s:%s", b.PackageID, b.ClientUUID, b.ClientSecret))
	u := singbox.User{Name: b.ClientName + "~qzp", UUID: uuid, Password: password}
	if nodeID > 0 {
		return deriveRouteUser(u, nodeID)
	}
	return u
}

// A user change must not send an unknown config field to an older node:
// its failed config check would also block unrelated membership updates.
func (s *Store) CheckPlanBandwidth(pid int64, groups []int64) error {
	var err error
	if groups == nil && pid > 0 {
		groups, err = s.PlanGroupIDs(pid)
		if err != nil {
			return err
		}
	}
	nodes, err := s.NodesInGroupsTagged(groups)
	if err != nil {
		return err
	}
	tags := map[string]bool{}
	for _, n := range nodes {
		if n.Type == "self_built" {
			tags[n.InboundTag] = true
		}
	}
	if len(tags) == 0 {
		return nil
	}
	inbounds, err := s.ListSbInbounds()
	if err != nil {
		return err
	}
	cores, err := s.NodeSingboxAll()
	if err != nil {
		return err
	}
	serversByID := map[int64]*Server{}
	if servers, serr := s.ListServers(); serr == nil {
		for _, sv := range servers {
			serversByID[sv.ID] = sv
		}
	}
	for _, ib := range inbounds {
		if !ib.Enabled || !tags[ib.Tag] {
			continue
		}
		core := cores[ib.ServerID]
		if core == nil || core.Error != "" || core.Version != sbver.BandwidthVersion || !core.HasV2RayAPI {
			return ErrBandwidthCore
		}
		if ib.ServerID > 0 {
			if sv := serversByID[ib.ServerID]; sv != nil && strings.TrimSpace(sv.V2rayListen) == "" {
				return ErrBandwidthCore
			}
		}
	}
	return nil
}

// CheckInboundBandwidthCompatibility verifies that binding a self-built inbound
// into groupIDs will not expose a non-bandwidth node to a rate-limited package.
func (s *Store) CheckInboundBandwidthCompatibility(inboundTag string, groupIDs []int64) error {
	if inboundTag == "" || len(groupIDs) == 0 {
		return nil
	}
	pkgs, err := s.ListPackages()
	if err != nil {
		return err
	}
	limited := false
	target := map[int64]bool{}
	for _, g := range groupIDs {
		target[g] = true
	}
	for _, p := range pkgs {
		if p.Type != "plan" || p.Bandwidth == (Bandwidth{}) {
			continue
		}
		gs, gerr := s.PlanGroupIDs(p.ID)
		if gerr != nil {
			continue
		}
		for _, g := range gs {
			if target[g] {
				limited = true
				break
			}
		}
		if limited {
			break
		}
	}
	if !limited {
		return nil
	}
	ib, err := s.GetSbInboundByTag(inboundTag)
	if err != nil || ib == nil || !ib.Enabled {
		return nil
	}
	cores, err := s.NodeSingboxAll()
	if err != nil {
		return err
	}
	core := cores[ib.ServerID]
	if core == nil || core.Error != "" || core.Version != sbver.BandwidthVersion || !core.HasV2RayAPI {
		return ErrBandwidthCore
	}
	if ib.ServerID > 0 {
		sv, serr := s.GetServer(ib.ServerID)
		if serr == nil && sv != nil && strings.TrimSpace(sv.V2rayListen) == "" {
			return ErrBandwidthCore
		}
	}
	return nil
}

var ErrBandwidthCore = errors.New("套餐入口尚未确认支持限速（需限速内核且配置 V2Ray 统计地址），请升级并重新检测")
