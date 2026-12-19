package store

import "testing"

func TestInboundGroupOrderValidatesScopeAndPersists(t *testing.T) {
	s := openUnmigrated(t)
	if err := s.Migrate(); err != nil {
		t.Fatal(err)
	}
	save := func(tag string, server int64, sort int) int64 {
		id, err := s.SaveSbInbound(&SbInbound{ServerID: server, Tag: tag, Type: "mixed", ListenPort: 1080, Options: "{}", SortOrder: sort})
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	a := save("a", 7, 10)
	b := save("b", 7, 11)
	c := save("c", 9, 12)
	if err := s.ReorderSbInboundGroup(7, []int64{a, b}, []int64{c, a}); err != ErrInboundOrderChanged {
		t.Fatalf("cross-group: %v", err)
	}
	if err := s.ReorderSbInboundGroup(7, []int64{a, b}, []int64{b, a}); err != nil {
		t.Fatal(err)
	}
	if err := s.ReorderSbInboundGroup(7, []int64{a, b}, []int64{a, b}); err != ErrInboundOrderChanged {
		t.Fatalf("stale: %v", err)
	}
	rows, err := s.ListSbInbounds()
	if err != nil || len(rows) != 3 || rows[0].ID != b || rows[1].ID != a || rows[2].ID != c || rows[2].SortOrder != 12 {
		t.Fatalf("bad persisted order: %+v %v", rows, err)
	}
}
