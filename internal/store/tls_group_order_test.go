package store

import "testing"

func TestTlsGroupOrderValidatesScopeAndPersists(t *testing.T) {
	s := openUnmigrated(t)
	if err := s.Migrate(); err != nil {
		t.Fatal(err)
	}
	save := func(name string, serverID int64) int64 {
		id, err := s.SaveSbTls(&SbTls{ServerID: serverID, Name: name, Mode: "tls", ServerJSON: "{}", ClientJSON: "{}"})
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	a, c, b := save("a", 0), save("c", 9), save("b", 0)
	existing, err := s.GetSbTls(c)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.ReorderSbTlsGroup(0, []int64{a, b}, []int64{c, a}); err != ErrTlsOrderChanged {
		t.Fatalf("cross-owner: %v", err)
	}
	if err := s.ReorderSbTlsGroup(0, []int64{a, b}, []int64{b, b}); err != ErrTlsOrderChanged {
		t.Fatalf("duplicate: %v", err)
	}
	if err := s.ReorderSbTlsGroup(0, []int64{a, b}, []int64{b, a}); err != nil {
		t.Fatal(err)
	}
	if err := s.ReorderSbTlsGroup(0, []int64{a, b}, []int64{a, b}); err != ErrTlsOrderChanged {
		t.Fatalf("stale: %v", err)
	}
	rows, err := s.ListSbTls()
	if err != nil || len(rows) != 3 || rows[0].ID != b || rows[1].ID != a || rows[2].ID != c || rows[2].SortOrder != existing.SortOrder {
		t.Fatalf("bad persisted TLS order: %+v %v", rows, err)
	}
}
