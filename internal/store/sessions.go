package store

import (
	"database/sql"
	"errors"
	"time"
)

type Session struct {
	ID        int64  `json:"id"`
	Jti       string `json:"-"`
	IP        string `json:"ip"`
	UserAgent string `json:"user_agent"`
	CreatedAt int64  `json:"created_at"`
	LastSeen  int64  `json:"last_seen"`
	Current   bool   `json:"current"`
}

func (s *Store) CreateSession(userID int64, jti, ip, ua string) error {
	now := time.Now().Unix()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// Collapse repeated logins from the same device (same IP + user-agent) into a
	// single session row, so refreshing/re-logging-in doesn't pile up duplicates.
	// The replaced session can no longer confirm a rebind it started.
	rows, err := tx.Query(`SELECT jti FROM sessions WHERE user_id=? AND ip=? AND user_agent=?`, userID, ip, ua)
	if err != nil {
		return err
	}
	var replaced []string
	for rows.Next() {
		var old string
		if err := rows.Scan(&old); err != nil {
			rows.Close()
			return err
		}
		replaced = append(replaced, old)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()
	for _, old := range replaced {
		if err := deleteRebindTokensForSession(tx, userID, old); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(`DELETE FROM sessions WHERE user_id=? AND ip=? AND user_agent=?`, userID, ip, ua); err != nil {
		return err
	}
	if _, err := tx.Exec(`INSERT INTO sessions (user_id, jti, ip, user_agent, created_at, last_seen)
		VALUES (?,?,?,?,?,?)`, userID, jti, ip, ua, now, now); err != nil {
		return err
	}
	return tx.Commit()
}

// deleteRebindTokensForSession drops in-flight mailbox changes bound to a
// session, plus legacy rebind links that were not bound to any session.
func deleteRebindTokensForSession(tx *sql.Tx, userID int64, jti string) error {
	if jti == "" {
		_, err := tx.Exec(`DELETE FROM email_tokens WHERE purpose='rebind' AND user_id=?`, userID)
		return err
	}
	_, err := tx.Exec(`DELETE FROM email_tokens WHERE purpose='rebind' AND (session_jti=? OR (session_jti='' AND user_id=?))`, jti, userID)
	return err
}

// SessionValid reports whether a session for jti still exists (not revoked).
func (s *Store) SessionValid(jti string) bool {
	_, ok := s.SessionOwner(jti)
	return ok
}

// SessionOwner returns the user id bound to jti. ok is false when the session
// was revoked, expired from the table, or never existed.
func (s *Store) SessionOwner(jti string) (int64, bool) {
	if s == nil || jti == "" {
		return 0, false
	}
	var uid int64
	err := s.db.QueryRow(`SELECT user_id FROM sessions WHERE jti=?`, jti).Scan(&uid)
	if err != nil {
		return 0, false
	}
	return uid, true
}

// TouchSession bumps last_seen at most once per minute.
func (s *Store) TouchSession(jti string) {
	now := time.Now().Unix()
	_, _ = s.db.Exec(`UPDATE sessions SET last_seen=? WHERE jti=? AND last_seen < ?`, now, jti, now-60)
}

func (s *Store) ListSessions(userID int64) ([]*Session, error) {
	rows, err := s.db.Query(`SELECT id, jti, ip, user_agent, created_at, last_seen
		FROM sessions WHERE user_id=? ORDER BY last_seen DESC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Session{}
	for rows.Next() {
		var se Session
		if err := rows.Scan(&se.ID, &se.Jti, &se.IP, &se.UserAgent, &se.CreatedAt, &se.LastSeen); err != nil {
			return nil, err
		}
		out = append(out, &se)
	}
	return out, rows.Err()
}

// PurgeExpiredSessions deletes sessions whose login token has expired
// (created_at < minCreatedAt) — those JWTs can never authenticate again, so the
// rows are dead weight. Lazy GC called when listing.
func (s *Store) PurgeExpiredSessions(minCreatedAt int64) (int64, error) {
	res, err := s.db.Exec(`DELETE FROM sessions WHERE created_at < ?`, minCreatedAt)
	if err != nil {
		return 0, err
	}
	n, _ := res.RowsAffected()
	return n, nil
}

// ListActiveSessions returns the user's still-valid sessions (token not expired,
// i.e. created_at >= minCreatedAt), collapsed to one row per device (same ip +
// user_agent) keeping the most-recently-active one. The current session's row is
// always the representative for its device so the "本机" flag stays correct.
func (s *Store) ListActiveSessions(userID, minCreatedAt int64, currentJti string) ([]*Session, error) {
	rows, err := s.db.Query(`SELECT id, jti, ip, user_agent, created_at, last_seen
		FROM sessions WHERE user_id=? AND created_at >= ? ORDER BY last_seen DESC, id DESC`, userID, minCreatedAt)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	idx := map[string]int{}
	out := []*Session{}
	for rows.Next() {
		var se Session
		if err := rows.Scan(&se.ID, &se.Jti, &se.IP, &se.UserAgent, &se.CreatedAt, &se.LastSeen); err != nil {
			return nil, err
		}
		key := se.IP + "\x00" + se.UserAgent
		if i, ok := idx[key]; ok {
			if se.Jti == currentJti { // prefer the current device's own row
				cur := se
				out[i] = &cur
			}
			continue
		}
		cur := se
		idx[key] = len(out)
		out = append(out, &cur)
	}
	return out, rows.Err()
}

func (s *Store) DeleteSessionByJti(jti string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var userID int64
	err = tx.QueryRow(`SELECT user_id FROM sessions WHERE jti=?`, jti).Scan(&userID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if err := deleteRebindTokensForSession(tx, userID, jti); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM sessions WHERE jti=?`, jti); err != nil {
		return err
	}
	return tx.Commit()
}

// DeleteUserSession removes a session by id, scoped to the owner.
func (s *Store) DeleteUserSession(userID, id int64) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var jti string
	err = tx.QueryRow(`SELECT jti FROM sessions WHERE id=? AND user_id=?`, id, userID).Scan(&jti)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if err := deleteRebindTokensForSession(tx, userID, jti); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM sessions WHERE id=? AND user_id=?`, id, userID); err != nil {
		return err
	}
	return tx.Commit()
}

// DeleteUserSessionsExcept logs out all of a user's sessions but keepJti.
func (s *Store) DeleteUserSessionsExcept(userID int64, keepJti string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`DELETE FROM email_tokens WHERE purpose='rebind' AND user_id=? AND session_jti<>?`, userID, keepJti); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM sessions WHERE user_id=? AND jti<>?`, userID, keepJti); err != nil {
		return err
	}
	return tx.Commit()
}

// DeleteUserSessions logs out all of a user's sessions.
func (s *Store) DeleteUserSessions(userID int64) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := deleteRebindTokensForSession(tx, userID, ""); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM sessions WHERE user_id=?`, userID); err != nil {
		return err
	}
	return tx.Commit()
}

// CleanupSessions deletes sessions inactive since before cutoff (unix seconds).
func (s *Store) CleanupSessions(cutoff int64) (int64, error) {
	res, err := s.db.Exec(`DELETE FROM sessions WHERE last_seen < ?`, cutoff)
	if err != nil {
		return 0, err
	}
	n, _ := res.RowsAffected()
	return n, nil
}
