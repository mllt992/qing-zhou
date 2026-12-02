package store

import (
	"database/sql"
	"encoding/json"
	"time"

	"qingzhou/internal/singbox"
)

// rekeyRelayAuthHashes rewrites relay_metering_users.source_auth_hashes that
// were HMAC'd with oldKey so they match the current secret key. Readiness
// state is left unchanged: only the HMAC key moved, not the authentication
// object. Rows whose stored digest does not match oldKey are left alone.
func (s *Store) rekeyRelayAuthHashes(tx *sql.Tx, oldKey []byte) error {
	if len(oldKey) == 0 || len(s.secretKey) == 0 {
		return nil
	}
	var tableExists int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM sqlite_schema WHERE type='table' AND name='relay_metering_users'`).Scan(&tableExists); err != nil {
		return err
	}
	if tableExists != 1 {
		return nil
	}
	var columnExists int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM pragma_table_info('relay_metering_users') WHERE name='source_auth_hashes'`).Scan(&columnExists); err != nil {
		return err
	}
	if columnExists != 1 {
		return nil
	}
	var pending int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM relay_metering_users WHERE source_auth_hashes NOT IN ('', '{}')`).Scan(&pending); err != nil {
		return err
	}
	if pending == 0 {
		return nil
	}

	inbounds, err := listSbInbounds(tx)
	if err != nil {
		return err
	}
	edges, err := relayEdgesForRekey(tx, inbounds)
	if err != nil {
		return err
	}
	if len(edges) == 0 {
		return nil
	}
	usersByTag, err := s.BuildUsersByTag(time.Now().Unix())
	if err != nil {
		return err
	}
	objects, err := s.relaySourceAuthObjects(tx, inbounds, edges, usersByTag)
	if err != nil {
		return err
	}
	links, err := relayMeteringLinksWith(tx)
	if err != nil {
		return err
	}
	byLink := map[int64]*RelayMeteringLink{}
	for _, link := range links {
		byLink[link.ID] = link
	}
	users, err := relayMeteringUsersWith(tx)
	if err != nil {
		return err
	}
	old := &Store{secretKey: append([]byte(nil), oldKey...)}
	for _, user := range users {
		if user.SourceAuthHashes == "" || user.SourceAuthHashes == "{}" {
			continue
		}
		link := byLink[user.LinkID]
		if link == nil {
			continue
		}
		objs := objects[link.SourceInboundID]
		if len(objs) == 0 {
			continue
		}
		var stored map[string]string
		if err := json.Unmarshal([]byte(user.SourceAuthHashes), &stored); err != nil {
			return err
		}
		changed := false
		for name, digest := range stored {
			obj := objs[name]
			if obj == nil {
				continue
			}
			if digest != old.relayAuthenticationHash(obj) {
				continue
			}
			next := s.relayAuthenticationHash(obj)
			if next == "" || next == digest {
				continue
			}
			stored[name] = next
			changed = true
		}
		if !changed {
			continue
		}
		encoded, err := json.Marshal(stored)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(`UPDATE relay_metering_users SET source_auth_hashes=? WHERE id=?`, string(encoded), user.ID); err != nil {
			return err
		}
	}
	return nil
}

func listSbInbounds(db txLike) ([]*SbInbound, error) {
	rows, err := db.Query(`SELECT id, server_id, type, tag, listen, listen_port, tls_id, options, enabled, sort_order, upstream_inbound_id, relay_secret, egress_id, upstream_broken, created_at, updated_at
		FROM sb_inbounds ORDER BY sort_order, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*SbInbound{}
	for rows.Next() {
		var n SbInbound
		var enabled, broken int
		if err := rows.Scan(&n.ID, &n.ServerID, &n.Type, &n.Tag, &n.Listen, &n.ListenPort, &n.TlsID, &n.Options, &enabled, &n.SortOrder, &n.UpstreamInboundID, &n.RelaySecret, &n.EgressID, &broken, &n.CreatedAt, &n.UpdatedAt); err != nil {
			return nil, err
		}
		n.Enabled = enabled == 1
		n.UpstreamBroken = broken == 1
		out = append(out, &n)
	}
	return out, rows.Err()
}

func relayEdgesForRekey(db txLike, inbounds []*SbInbound) ([]relayMeteringEdge, error) {
	byID := map[int64]*SbInbound{}
	byTag := map[string]*SbInbound{}
	for _, ib := range inbounds {
		byID[ib.ID] = ib
		byTag[ib.Tag] = ib
	}
	edges := []relayMeteringEdge{}
	for _, ib := range inbounds {
		if ib.Enabled && ib.UpstreamInboundID != 0 {
			if to := byID[ib.UpstreamInboundID]; to != nil && to.Enabled {
				edges = append(edges, relayMeteringEdge{ib, to, 0})
			}
		}
	}
	var nodes int
	if err := db.QueryRow(`SELECT COUNT(*) FROM sqlite_schema WHERE type='table' AND name='nodes'`).Scan(&nodes); err != nil {
		return nil, err
	}
	if nodes != 1 {
		return edges, nil
	}
	rows, err := db.Query(`SELECT id, type, inbound_tag, route_upstream_inbound_id, route_upstream_broken, enabled FROM nodes`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, upstream int64
		var broken, enabled int
		var typ, tag string
		if err := rows.Scan(&id, &typ, &tag, &upstream, &broken, &enabled); err != nil {
			return nil, err
		}
		if enabled != 1 || typ != "self_built" || upstream == 0 || broken != 0 {
			continue
		}
		from := byTag[tag]
		to := byID[upstream]
		if from != nil && to != nil && from.Enabled && to.Enabled {
			edges = append(edges, relayMeteringEdge{from, to, id})
		}
	}
	return edges, rows.Err()
}

// relaySourceAuthObjects rebuilds the authentication objects whose digests are
// stored on metering rows. The map is keyed by the source inbound id.
func (s *Store) relaySourceAuthObjects(tx *sql.Tx, inbounds []*SbInbound, edges []relayMeteringEdge, usersByTag map[string][]singbox.User) (map[int64]map[string]map[string]interface{}, error) {
	allUsers, err := relayMeteringUsersWith(tx)
	if err != nil {
		return nil, err
	}
	retired, err := retiredRelayUserIDs(tx)
	if err != nil {
		return nil, err
	}
	links, err := relayMeteringLinksWith(tx)
	if err != nil {
		return nil, err
	}
	linkByID := map[int64]*RelayMeteringLink{}
	for _, link := range links {
		linkByID[link.ID] = link
	}
	serverByInbound := map[int64]int64{}
	for _, inbound := range inbounds {
		serverByInbound[inbound.ID] = inbound.ServerID
	}
	incomingNames := map[int64]map[int64][]string{}
	incomingCredentials := map[string]singbox.User{}
	for _, user := range allUsers {
		link := linkByID[user.LinkID]
		if !user.Enabled || link == nil || retired[user.ID] {
			continue
		}
		server, exists := serverByInbound[link.TargetInboundID]
		if !exists || server != link.TargetServerID {
			continue
		}
		if incomingNames[link.TargetInboundID] == nil {
			incomingNames[link.TargetInboundID] = map[int64][]string{}
		}
		incomingNames[link.TargetInboundID][user.UserID] = append(incomingNames[link.TargetInboundID][user.UserID], user.IdentityName)
		credential, err := s.relayMeteringUserCredential(user)
		if err != nil {
			return nil, err
		}
		incomingCredentials[user.IdentityName] = credential
	}

	out := map[int64]map[string]map[string]interface{}{}
	for _, edge := range edges {
		if edge.from == nil {
			continue
		}
		base, err := s.relayMeteringInboundBaseWith(tx, edge.from)
		if err != nil {
			return nil, err
		}
		objs := out[edge.from.ID]
		if objs == nil {
			objs = map[string]map[string]interface{}{}
			out[edge.from.ID] = objs
		}
		for _, user := range usersByTag[edge.from.Tag] {
			objs[user.Name] = singbox.UserConfig(edge.from.Type, user, base)
		}
		for _, names := range incomingNames[edge.from.ID] {
			for _, name := range names {
				if cred, ok := incomingCredentials[name]; ok {
					objs[name] = singbox.UserConfig(edge.from.Type, cred, base)
				}
			}
		}
	}
	return out, nil
}
