package store

import (
	"database/sql"
	"time"
)

type HelpDoc struct {
	ID        int64  `json:"id"`
	Title     string `json:"title"`
	Category  string `json:"category"`
	Content   string `json:"content"`
	SortOrder int    `json:"sort_order"`
	Published bool   `json:"published"`
	CreatedAt int64  `json:"created_at"`
	UpdatedAt int64  `json:"updated_at"`
}

// ListHelpDocs returns help docs ordered by sort then id. publishedOnly limits
// to published docs (user-facing); admin passes false to see all.
func (s *Store) ListHelpDocs(publishedOnly bool) ([]*HelpDoc, error) {
	q := `SELECT id, title, category, content, sort_order, published, created_at, updated_at FROM help_docs`
	if publishedOnly {
		q += ` WHERE published=1`
	}
	q += ` ORDER BY sort_order, id`
	rows, err := s.db.Query(q)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*HelpDoc
	for rows.Next() {
		var d HelpDoc
		if err := rows.Scan(&d.ID, &d.Title, &d.Category, &d.Content, &d.SortOrder, &d.Published, &d.CreatedAt, &d.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, &d)
	}
	return out, rows.Err()
}

func (s *Store) CreateHelpDoc(title, content string, sortOrder int, published bool, category string) (int64, error) {
	now := time.Now().Unix()
	res, err := s.db.Exec(
		`INSERT INTO help_docs (title, content, sort_order, published, created_at, updated_at, category)
		 VALUES (?,?,?,?,?,?,?)`, title, content, sortOrder, b2i(published), now, now, category)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func (s *Store) UpdateHelpDoc(id int64, title, content string, sortOrder int, published bool, category *string) error {
	res, err := s.db.Exec(
		`UPDATE help_docs SET title=?, content=?, sort_order=?, published=?, updated_at=?, category=COALESCE(?,category) WHERE id=?`,
		title, content, sortOrder, b2i(published), time.Now().Unix(), category, id)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err == nil && n == 0 {
		return sql.ErrNoRows
	}
	return err
}

func (s *Store) DeleteHelpDoc(id int64) error {
	_, err := s.db.Exec(`DELETE FROM help_docs WHERE id=?`, id)
	return err
}

func b2i(b bool) int {
	if b {
		return 1
	}
	return 0
}

const helpRevisionSchema = `
CREATE TABLE IF NOT EXISTS help_doc_revisions (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 doc_id INTEGER NOT NULL REFERENCES help_docs(id) ON DELETE CASCADE,
 title TEXT NOT NULL,
 category TEXT NOT NULL,
 content TEXT NOT NULL,
 sort_order INTEGER NOT NULL,
 published INTEGER NOT NULL,
 recorded_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS help_doc_revisions_doc_idx ON help_doc_revisions(doc_id,id DESC);
INSERT INTO help_doc_revisions (doc_id,title,category,content,sort_order,published,recorded_at)
 SELECT doc.id,doc.title,doc.category,doc.content,doc.sort_order,doc.published,doc.updated_at
 FROM help_docs doc WHERE NOT EXISTS (SELECT 1 FROM help_doc_revisions r WHERE r.doc_id=doc.id);
CREATE TRIGGER IF NOT EXISTS help_doc_revision_create AFTER INSERT ON help_docs BEGIN
 INSERT INTO help_doc_revisions (doc_id,title,category,content,sort_order,published,recorded_at)
 VALUES (NEW.id,NEW.title,NEW.category,NEW.content,NEW.sort_order,NEW.published,NEW.updated_at);
END;
CREATE TRIGGER IF NOT EXISTS help_doc_revision_change AFTER UPDATE ON help_docs
 WHEN OLD.title!=NEW.title OR OLD.category!=NEW.category OR OLD.content!=NEW.content OR OLD.sort_order!=NEW.sort_order OR OLD.published!=NEW.published
BEGIN
 INSERT INTO help_doc_revisions (doc_id,title,category,content,sort_order,published,recorded_at)
 VALUES (NEW.id,NEW.title,NEW.category,NEW.content,NEW.sort_order,NEW.published,NEW.updated_at);
END;`

type HelpRevision struct {
	ID         int64  `json:"id"`
	Title      string `json:"title"`
	Category   string `json:"category"`
	Content    string `json:"content,omitempty"`
	SortOrder  int    `json:"sort_order"`
	Published  bool   `json:"published"`
	RecordedAt int64  `json:"recorded_at"`
}

func (s *Store) ListHelpRevisions(docID, before int64) ([]HelpRevision, int64, error) {
	const size = 50
	rows, err := s.db.Query(`SELECT id,title,category,sort_order,published,recorded_at FROM help_doc_revisions
 WHERE doc_id=? AND (?=0 OR id<?) ORDER BY id DESC LIMIT ?`, docID, before, before, size+1)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := make([]HelpRevision, 0, size+1)
	for rows.Next() {
		var v HelpRevision
		if err := rows.Scan(&v.ID, &v.Title, &v.Category, &v.SortOrder, &v.Published, &v.RecordedAt); err != nil {
			return nil, 0, err
		}
		out = append(out, v)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}
	if len(out) > size {
		return out[:size], out[size-1].ID, nil
	}
	return out, 0, nil
}

func (s *Store) GetHelpRevision(docID, revisionID int64) (HelpRevision, error) {
	var v HelpRevision
	err := s.db.QueryRow(`SELECT id,title,category,content,sort_order,published,recorded_at FROM help_doc_revisions WHERE doc_id=? AND id=?`, docID, revisionID).
		Scan(&v.ID, &v.Title, &v.Category, &v.Content, &v.SortOrder, &v.Published, &v.RecordedAt)
	return v, err
}
