package store

import (
	"slices"
	"testing"
)

func TestCatalogOrderPreservesUnselectedPositionsAndRejectsStale(t *testing.T) {
	s := newRefundStore(t)
	a, err := s.CreateGroup(NodeGroup{Name: "A"})
	if err != nil {
		t.Fatal(err)
	}
	b, err := s.CreateGroup(NodeGroup{Name: "B"})
	if err != nil {
		t.Fatal(err)
	}
	var ids []int64
	for _, name := range []string{"first", "other", "last"} {
		id, err := s.CreateNode(Node{Type: "external", Name: name})
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
	}
	for i, id := range ids {
		memberships := []int64{a}
		if i == 1 {
			memberships = []int64{b}
		} else if i == 2 {
			memberships = []int64{a, b}
		}
		if err := s.SetNodeGroups(id, memberships); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.SaveCatalogOrder(false, a, []int64{ids[0], ids[2]}, []int64{ids[2], ids[0]}); err != nil {
		t.Fatal(err)
	}
	rows, err := s.ListNodes()
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 3 || rows[0].ID != ids[2] || rows[1].ID != ids[1] || rows[2].ID != ids[0] || !slices.Equal(rows[0].GroupIDs, []int64{a, b}) {
		t.Fatalf("incorrect stored order %v", rows)
	}
	if err := s.SaveCatalogOrder(false, a, []int64{ids[0], ids[2]}, []int64{ids[0], ids[2]}); err != ErrNodeOrderChanged {
		t.Fatalf("stale=%v", err)
	}
	if err := s.SaveCatalogOrder(false, 0, nil, []int64{ids[0]}); err != ErrInvalidNodeOrder {
		t.Fatalf("partial=%v", err)
	}
	if err := s.SaveCatalogOrder(true, 0, []int64{a, b}, []int64{b, a}); err != nil {
		t.Fatal(err)
	}
	groups, err := s.ListGroups()
	if err != nil || len(groups) != 2 || groups[0].ID != b {
		t.Fatalf("order %v %v", groups, err)
	}
}
