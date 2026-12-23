package store

import (
	"database/sql"
	"sync"
	"sync/atomic"

	_ "modernc.org/sqlite"
)

// Store is the SQLite-backed data layer.
type Store struct {
	db        *sql.DB
	path      string // the database file, so callers can place siblings beside it
	secretKey []byte // for encrypting secret settings (see crypto.go)

	// settings cache: the settings table is tiny and read on every
	// subscription request but written rarely. Cache the whole table in
	// memory (raw stored values) and invalidate on any write.
	setMu    sync.RWMutex
	setCache map[string]string // raw values, nil until first load

	// Consecutive-observation counters for flappy probe alerts; see alerts.go.
	streakMu sync.Mutex
	streaks  map[alertStreakKey]int

	// Counts MCP audit writes so row-cap pruning runs every 64 inserts rather
	// than issuing a DELETE on every hot-path insert (#224).
	mcpAuditWrites atomic.Uint64
}

// Open opens (creating if needed) the SQLite database at path and applies the
// pragmas we want for a small single-process deployment.
//
// Pragmas go in the DSN (not a one-off Exec) so EVERY pooled connection gets
// them — busy_timeout/foreign_keys are per-connection, not DB-wide.
func Open(path string) (*Store, error) {
	// _txlock=immediate makes db.Begin() issue BEGIN IMMEDIATE, acquiring the
	// write lock up front. Without it, a read→write transaction (purchase,
	// refund, point adjust) upgrades mid-flight and can hit SQLITE_BUSY_SNAPSHOT,
	// which busy_timeout does NOT retry — a valid purchase would fail spuriously.
	// Under WAL, readers never block on the reserved write lock, so this is safe.
	dsn := path + "?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)" +
		"&_pragma=foreign_keys(1)&_pragma=synchronous(NORMAL)" +
		"&_pragma=cache_size(-16384)&_pragma=temp_store(MEMORY)&_txlock=immediate"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	// WAL allows one writer plus many concurrent readers. We use a small pool
	// (not a single connection) because some writes call out to sing-box *inside* a
	// transaction and that callback reads the DB again (entitlement check); with
	// only one connection that nested read deadlocks waiting for the connection
	// the open transaction is holding. Extra connections let the nested read
	// proceed against the WAL snapshot. Writes still serialize via busy_timeout.
	db.SetMaxOpenConns(8)
	db.SetMaxIdleConns(8)

	if err := db.Ping(); err != nil {
		_ = db.Close()
		return nil, err
	}
	return &Store{db: db, path: path}, nil
}

func (s *Store) Close() error { return s.db.Close() }

// Path is the database file this store was opened from. Callers that need to
// write a file as large as the database itself (a snapshot) should put it in
// this directory rather than the system temp dir: on the small machines this
// targets, /tmp is routinely a tmpfs — and under systemd's PrivateTmp always
// is — so a few hundred MB of snapshot would land in RAM.
func (s *Store) Path() string { return s.path }

// DB exposes the underlying handle for packages that need raw access.
func (s *Store) DB() *sql.DB { return s.db }
