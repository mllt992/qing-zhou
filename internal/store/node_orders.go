package store

import (
	"errors"
	"slices"
)

var ErrNodeOrderChanged = errors.New("列表或顺序已变化，请关闭排序后刷新重试")
var ErrInvalidNodeOrder = errors.New("排序必须包含范围内的全部对象且不可重复")

// SaveCatalogOrder only writes order, never memberships or node settings.
// A group reorder replaces its members' positions in the ordered global list.
func (s *Store) SaveCatalogOrder(groups bool, groupID int64, expected, ids []int64) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	table := "nodes"
	if groups {
		table = "node_groups"
	}
	all, err := queryInts(tx, "SELECT id FROM "+table+" ORDER BY sort_order,id")
	if err != nil {
		return err
	}
	scoped := all
	if groupID > 0 && !groups {
		scoped, err = queryInts(tx, `SELECT n.id FROM nodes n JOIN node_group_members m ON m.node_id=n.id WHERE m.group_id=? ORDER BY n.sort_order,n.id`, groupID)
		if err != nil {
			return err
		}
	}
	if expected != nil && !slices.Equal(expected, scoped) {
		return ErrNodeOrderChanged
	}
	if len(scoped) == 0 || len(ids) != len(scoped) {
		return ErrInvalidNodeOrder
	}
	members := map[int64]bool{}
	for _, id := range scoped {
		members[id] = true
	}
	for _, id := range ids {
		if !members[id] {
			return ErrInvalidNodeOrder
		}
		delete(members, id)
	}
	if groupID > 0 && !groups {
		scopeSet := make(map[int64]bool, len(scoped))
		for _, id := range scoped {
			scopeSet[id] = true
		}
		i := 0
		for j, id := range all {
			if scopeSet[id] {
				all[j] = ids[i]
				i++
			}
		}
	} else {
		all = ids
	}
	for i, id := range all {
		if _, err = tx.Exec("UPDATE "+table+" SET sort_order=? WHERE id=?", i, id); err != nil {
			return err
		}
	}
	return tx.Commit()
}
