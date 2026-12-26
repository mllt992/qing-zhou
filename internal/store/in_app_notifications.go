package store

import (
	"database/sql"
	"errors"
	"strings"
	"time"
)

const inAppNotificationsSchema = `
CREATE TABLE IF NOT EXISTS in_app_notifications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL,
  title      TEXT    NOT NULL,
  content    TEXT    NOT NULL,
  category   TEXT    NOT NULL DEFAULT 'notice',
  source_id  INTEGER NOT NULL DEFAULT 0,
  read_at    INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_in_app_notifications_user ON in_app_notifications(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_in_app_notifications_unread ON in_app_notifications(user_id, read_at);

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id    INTEGER PRIMARY KEY,
  colorway   TEXT    NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
`

type InAppNotification struct {
	ID        int64  `json:"id"`
	UserID    int64  `json:"user_id"`
	Title     string `json:"title"`
	Content   string `json:"content"`
	Category  string `json:"category"`
	SourceID  int64  `json:"source_id"`
	ReadAt    int64  `json:"read_at"`
	CreatedAt int64  `json:"created_at"`
}

func (s *Store) CreateInAppNotification(userID int64, title, content, category string, sourceID int64) error {
	return createInAppNotification(s.db, userID, title, content, category, sourceID)
}

func createInAppNotification(q execer, userID int64, title, content, category string, sourceID int64) error {
	if userID <= 0 || strings.TrimSpace(title) == "" {
		return nil
	}
	if strings.TrimSpace(category) == "" {
		category = "notice"
	}
	_, err := q.Exec(`INSERT INTO in_app_notifications (user_id, title, content, category, source_id, read_at, created_at)
		VALUES (?, ?, ?, ?, ?, 0, ?)`, userID, strings.TrimSpace(title), strings.TrimSpace(content), category, sourceID, time.Now().Unix())
	return err
}

func (s *Store) ListInAppNotifications(userID int64, limit int) ([]*InAppNotification, int64, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := s.db.Query(`SELECT id, user_id, title, content, category, source_id, read_at, created_at
		FROM in_app_notifications WHERE user_id=? ORDER BY id DESC LIMIT ?`, userID, limit)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := []*InAppNotification{}
	for rows.Next() {
		var n InAppNotification
		if err := rows.Scan(&n.ID, &n.UserID, &n.Title, &n.Content, &n.Category, &n.SourceID, &n.ReadAt, &n.CreatedAt); err != nil {
			return nil, 0, err
		}
		out = append(out, &n)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}
	var unread int64
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM in_app_notifications WHERE user_id=? AND read_at=0`, userID).Scan(&unread); err != nil {
		return nil, 0, err
	}
	return out, unread, nil
}

func (s *Store) MarkInAppNotificationsRead(userID int64, ids []int64, all bool) error {
	now := time.Now().Unix()
	if all {
		_, err := s.db.Exec(`UPDATE in_app_notifications SET read_at=? WHERE user_id=? AND read_at=0`, now, userID)
		return err
	}
	if len(ids) == 0 {
		return nil
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, id := range ids {
		if id <= 0 {
			continue
		}
		if _, err := tx.Exec(`UPDATE in_app_notifications SET read_at=? WHERE id=? AND user_id=? AND read_at=0`, now, id, userID); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *Store) GetUserColorway(userID int64) (string, error) {
	var colorway string
	err := s.db.QueryRow(`SELECT colorway FROM user_preferences WHERE user_id=?`, userID).Scan(&colorway)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return colorway, err
}

func (s *Store) SetUserColorway(userID int64, colorway string) error {
	colorway = strings.TrimSpace(colorway)
	if len(colorway) > 64 {
		colorway = colorway[:64]
	}
	_, err := s.db.Exec(`INSERT INTO user_preferences (user_id, colorway, updated_at) VALUES (?, ?, ?)
		ON CONFLICT(user_id) DO UPDATE SET colorway=excluded.colorway, updated_at=excluded.updated_at`,
		userID, colorway, time.Now().Unix())
	return err
}
