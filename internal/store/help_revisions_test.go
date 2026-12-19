package store

import (
	"database/sql"
	"errors"
	"path/filepath"
	"testing"
)

func TestHelpRevisionMigrationPreservesExistingDocuments(t *testing.T) {
	s, e := Open(filepath.Join(t.TempDir(), "help-upgrade.db"))
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { s.Close() })
	chain := s.migrations()
	if e = s.runMigrations(chain[:len(chain)-1]); e != nil {
		t.Fatal(e)
	}
	if _, e = s.db.Exec(`INSERT INTO help_docs(id,title,content,sort_order,published,created_at,updated_at) VALUES(19,'原始文档','旧正文',7,1,100,101)`); e != nil {
		t.Fatal(e)
	}
	for i := 0; i < 2; i++ {
		if e = s.Migrate(); e != nil {
			t.Fatal(e)
		}
	}
	docs, e := s.ListHelpDocs(true)
	if e != nil || len(docs) != 1 || docs[0].ID != 19 || docs[0].SortOrder != 7 || docs[0].Category != "" {
		t.Fatalf("upgrade docs: %+v %v", docs, e)
	}
	versions, cursor, e := s.ListHelpRevisions(19, 0)
	if e != nil || cursor != 0 || len(versions) != 1 || versions[0].RecordedAt != 101 {
		t.Fatalf("baseline: %+v %d %v", versions, cursor, e)
	}
	if v, e := s.GetHelpRevision(19, versions[0].ID); e != nil || v.Content != "旧正文" {
		t.Fatalf("snapshot %+v %v", v, e)
	}
	name := "新章节"
	if e = s.UpdateHelpDoc(19, "原始文档", "新草稿", 7, false, &name); e != nil {
		t.Fatal(e)
	}
	if e = s.UpdateHelpDoc(19, "原始文档", "新草稿", 7, false, nil); e != nil {
		t.Fatal(e)
	}
	docs, e = s.ListHelpDocs(true)
	if e != nil || len(docs) != 0 {
		t.Fatalf("draft escaped: %+v %v", docs, e)
	}
	versions, _, e = s.ListHelpRevisions(19, 0)
	if e != nil || len(versions) != 2 || versions[0].Category != name || versions[0].Published {
		t.Fatalf("history %+v %v", versions, e)
	}
	if _, e := s.GetHelpRevision(1, versions[0].ID); !errors.Is(e, sql.ErrNoRows) {
		t.Fatalf("cross doc %+v", e)
	}
	if e = s.DeleteHelpDoc(19); e != nil {
		t.Fatal(e)
	}
	if _, e := s.GetHelpRevision(19, versions[0].ID); !errors.Is(e, sql.ErrNoRows) {
		t.Fatalf("history survived deletion %+v", e)
	}
}
