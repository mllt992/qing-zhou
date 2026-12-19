package store

import (
	"database/sql"
	"errors"
	"strings"
	"time"
)

const ticketsSchema = `
CREATE TABLE IF NOT EXISTS tickets (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL,
  subject    TEXT    NOT NULL,
  category   TEXT    NOT NULL DEFAULT 'general',
  priority   TEXT    NOT NULL DEFAULT 'normal',
  status     TEXT    NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tickets_user ON tickets(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS ticket_messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id   INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  author_id   INTEGER NOT NULL,
  author_role TEXT    NOT NULL DEFAULT 'user',
  author_name TEXT    NOT NULL DEFAULT '',
  body        TEXT    NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ticket_messages_ticket ON ticket_messages(ticket_id, id ASC);
`

var ErrTicketNotFound = errors.New("ticket not found")

type Ticket struct {
	ID          int64  `json:"id"`
	UserID      int64  `json:"user_id"`
	Username    string `json:"username,omitempty"`
	Subject     string `json:"subject"`
	Category    string `json:"category"`
	Priority    string `json:"priority"`
	Status      string `json:"status"`
	LastMessage string `json:"last_message,omitempty"`
	MsgCount    int64  `json:"message_count"`
	CreatedAt   int64  `json:"created_at"`
	UpdatedAt   int64  `json:"updated_at"`
}

type TicketMessage struct {
	ID         int64  `json:"id"`
	TicketID   int64  `json:"ticket_id"`
	AuthorID   int64  `json:"author_id"`
	AuthorRole string `json:"author_role"`
	AuthorName string `json:"author_name"`
	Body       string `json:"body"`
	CreatedAt  int64  `json:"created_at"`
}

func normalizeTicketCategory(v string) string {
	switch strings.TrimSpace(strings.ToLower(v)) {
	case "node", "billing", "account", "other", "general":
		return strings.TrimSpace(strings.ToLower(v))
	default:
		return "general"
	}
}

func normalizeTicketPriority(v string) string {
	switch strings.TrimSpace(strings.ToLower(v)) {
	case "low", "normal", "high", "urgent":
		return strings.TrimSpace(strings.ToLower(v))
	default:
		return "normal"
	}
}

func normalizeTicketStatus(v string) (string, bool) {
	switch strings.TrimSpace(strings.ToLower(v)) {
	case "open", "replied", "closed":
		return strings.TrimSpace(strings.ToLower(v)), true
	default:
		return "", false
	}
}

func (s *Store) CreateTicket(userID int64, authorName, subject, category, priority, body string) (*Ticket, error) {
	subject = strings.TrimSpace(subject)
	body = strings.TrimSpace(body)
	if subject == "" || body == "" {
		return nil, errors.New("标题和内容不能为空")
	}
	category = normalizeTicketCategory(category)
	priority = normalizeTicketPriority(priority)
	now := time.Now().Unix()

	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	res, err := tx.Exec(`INSERT INTO tickets (user_id, subject, category, priority, status, created_at, updated_at)
		VALUES (?, ?, ?, ?, 'open', ?, ?)`, userID, subject, category, priority, now, now)
	if err != nil {
		return nil, err
	}
	tid, err := res.LastInsertId()
	if err != nil {
		return nil, err
	}
	if _, err := tx.Exec(`INSERT INTO ticket_messages (ticket_id, author_id, author_role, author_name, body, created_at)
		VALUES (?, ?, 'user', ?, ?, ?)`, tid, userID, authorName, body, now); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.GetTicket(tid)
}

func (s *Store) GetTicket(id int64) (*Ticket, error) {
	var t Ticket
	err := s.db.QueryRow(`SELECT t.id, t.user_id, COALESCE(u.username,''), t.subject, t.category, t.priority, t.status,
		COALESCE((SELECT m.body FROM ticket_messages m WHERE m.ticket_id=t.id ORDER BY m.id DESC LIMIT 1), ''),
		(SELECT COUNT(*) FROM ticket_messages m WHERE m.ticket_id=t.id),
		t.created_at, t.updated_at
		FROM tickets t LEFT JOIN users u ON u.id=t.user_id
		WHERE t.id=?`, id).
		Scan(&t.ID, &t.UserID, &t.Username, &t.Subject, &t.Category, &t.Priority, &t.Status,
			&t.LastMessage, &t.MsgCount, &t.CreatedAt, &t.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &t, nil
}

func (s *Store) ListTickets(userID int64, status, q string, limit int) ([]*Ticket, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	where := []string{"1=1"}
	args := []any{}
	if userID > 0 {
		where = append(where, "t.user_id=?")
		args = append(args, userID)
	}
	if st, ok := normalizeTicketStatus(status); ok {
		where = append(where, "t.status=?")
		args = append(args, st)
	}
	q = strings.TrimSpace(q)
	if q != "" {
		like := "%" + q + "%"
		where = append(where, "(t.subject LIKE ? OR COALESCE(u.username,'') LIKE ?)")
		args = append(args, like, like)
	}
	args = append(args, limit)
	sqlStr := `SELECT t.id, t.user_id, COALESCE(u.username,''), t.subject, t.category, t.priority, t.status,
		COALESCE((SELECT m.body FROM ticket_messages m WHERE m.ticket_id=t.id ORDER BY m.id DESC LIMIT 1), ''),
		(SELECT COUNT(*) FROM ticket_messages m WHERE m.ticket_id=t.id),
		t.created_at, t.updated_at
		FROM tickets t LEFT JOIN users u ON u.id=t.user_id
		WHERE ` + strings.Join(where, " AND ") + `
		ORDER BY t.updated_at DESC, t.id DESC LIMIT ?`
	rows, err := s.db.Query(sqlStr, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Ticket{}
	for rows.Next() {
		var t Ticket
		if err := rows.Scan(&t.ID, &t.UserID, &t.Username, &t.Subject, &t.Category, &t.Priority, &t.Status,
			&t.LastMessage, &t.MsgCount, &t.CreatedAt, &t.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, &t)
	}
	return out, rows.Err()
}

func (s *Store) TicketCounts(userID int64) (map[string]int64, error) {
	q := `SELECT status, COUNT(*) FROM tickets`
	args := []any{}
	if userID > 0 {
		q += ` WHERE user_id=?`
		args = append(args, userID)
	}
	q += ` GROUP BY status`
	rows, err := s.db.Query(q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	counts := map[string]int64{"open": 0, "replied": 0, "closed": 0, "total": 0}
	for rows.Next() {
		var st string
		var n int64
		if err := rows.Scan(&st, &n); err != nil {
			return nil, err
		}
		counts[st] = n
		counts["total"] += n
	}
	return counts, rows.Err()
}

func (s *Store) ListTicketMessages(ticketID int64) ([]*TicketMessage, error) {
	rows, err := s.db.Query(`SELECT id, ticket_id, author_id, author_role, author_name, body, created_at
		FROM ticket_messages WHERE ticket_id=? ORDER BY id ASC`, ticketID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*TicketMessage{}
	for rows.Next() {
		var m TicketMessage
		if err := rows.Scan(&m.ID, &m.TicketID, &m.AuthorID, &m.AuthorRole, &m.AuthorName, &m.Body, &m.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, &m)
	}
	return out, rows.Err()
}

func (s *Store) AddTicketMessage(ticketID, authorID int64, authorRole, authorName, body, nextStatus string) (*TicketMessage, error) {
	body = strings.TrimSpace(body)
	if body == "" {
		return nil, errors.New("回复内容不能为空")
	}
	if authorRole != "admin" {
		authorRole = "user"
	}
	now := time.Now().Unix()

	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var exists int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM tickets WHERE id=?`, ticketID).Scan(&exists); err != nil {
		return nil, err
	}
	if exists == 0 {
		return nil, ErrTicketNotFound
	}
	res, err := tx.Exec(`INSERT INTO ticket_messages (ticket_id, author_id, author_role, author_name, body, created_at)
		VALUES (?, ?, ?, ?, ?, ?)`, ticketID, authorID, authorRole, authorName, body, now)
	if err != nil {
		return nil, err
	}
	mid, err := res.LastInsertId()
	if err != nil {
		return nil, err
	}
	if st, ok := normalizeTicketStatus(nextStatus); ok {
		if _, err := tx.Exec(`UPDATE tickets SET status=?, updated_at=? WHERE id=?`, st, now, ticketID); err != nil {
			return nil, err
		}
	} else {
		if _, err := tx.Exec(`UPDATE tickets SET updated_at=? WHERE id=?`, now, ticketID); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return &TicketMessage{
		ID:         mid,
		TicketID:   ticketID,
		AuthorID:   authorID,
		AuthorRole: authorRole,
		AuthorName: authorName,
		Body:       body,
		CreatedAt:  now,
	}, nil
}

func (s *Store) SetTicketStatus(ticketID int64, status string) error {
	st, ok := normalizeTicketStatus(status)
	if !ok {
		return errors.New("无效的工单状态")
	}
	res, err := s.db.Exec(`UPDATE tickets SET status=?, updated_at=? WHERE id=?`, st, time.Now().Unix(), ticketID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrTicketNotFound
	}
	return nil
}

func (s *Store) DeleteTicket(ticketID int64) error {
	res, err := s.db.Exec(`DELETE FROM tickets WHERE id=?`, ticketID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrTicketNotFound
	}
	return nil
}
