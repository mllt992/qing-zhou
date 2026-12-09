package themes

import (
	"encoding/json"
	"errors"
	"fmt"
	"sync"
)

var (
	// ErrStateUnavailable means the settings store could not be read. Callers
	// that mutate or delete themes must abort; treating the failure as "no
	// active theme" would allow deleting the theme currently being served.
	ErrStateUnavailable = errors.New("读取主题状态失败")
	// ErrCorruptState means the stored JSON is not an ActiveState. Recovery
	// may overwrite it; delete and rollback must not.
	ErrCorruptState = errors.New("主题状态记录已损坏")
)

const StateSettingKey = "theme_active_state"

// SettingsStore is the minimal persistence interface satisfied by internal/store.Store.
type SettingsStore interface {
	GetSetting(key string) (string, error)
	SetSetting(key, value string) error
}

// ActiveState records the site-wide default theme and the previous version for rollback.
type ActiveState struct {
	Active   ThemeRef `json:"active"`
	Previous ThemeRef `json:"previous"`
}

// StateStore reads and atomically updates the site's active/previous theme refs in SQLite settings.
type StateStore struct {
	st SettingsStore
	mu sync.RWMutex
}

// NewStateStore constructs a StateStore backed by st.
func NewStateStore(st SettingsStore) *StateStore {
	return &StateStore{st: st}
}

// Load returns the persisted active and previous theme refs (defaulting to built-in Vue).
// A database error or corrupt JSON is returned to the caller. It is not reported
// as "built-in", because that would hide a failure and let Delete drop the live theme.
func (s *StateStore) Load() (ActiveState, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.loadLocked()
}

// readRaw prefers a direct SQL read when the store implements it. The process-wide
// settings cache is not invalidated by another process, and theme reset is exactly
// that other process.
func (s *StateStore) readRaw() (string, error) {
	if s == nil || s.st == nil {
		return "", nil
	}
	if fresh, ok := s.st.(interface {
		GetSettingFresh(string) (string, error)
	}); ok {
		return fresh.GetSettingFresh(StateSettingKey)
	}
	return s.st.GetSetting(StateSettingKey)
}

func (s *StateStore) loadLocked() (ActiveState, error) {
	raw, err := s.readRaw()
	if err != nil {
		return ActiveState{}, fmt.Errorf("%w: %v", ErrStateUnavailable, err)
	}
	if raw == "" {
		return ActiveState{}, nil
	}
	var st ActiveState
	if err := json.Unmarshal([]byte(raw), &st); err != nil {
		return ActiveState{}, fmt.Errorf("%w: %v", ErrCorruptState, err)
	}
	return normalizeState(st), nil
}

func normalizeState(st ActiveState) ActiveState {
	if st.Active.IsBuiltin() {
		st.Active = ThemeRef{}
	}
	if st.Previous.IsBuiltin() {
		st.Previous = ThemeRef{}
	}
	return st
}

func (s *StateStore) saveLocked(st ActiveState) error {
	st = normalizeState(st)
	b, err := json.Marshal(st)
	if err != nil {
		return err
	}
	return s.st.SetSetting(StateSettingKey, string(b))
}

// Activate switches the site-wide default theme to target and records the prior active theme as Previous.
func (s *StateStore) Activate(target ThemeRef, mgr *Manager) (ActiveState, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	cur, err := s.loadLocked()
	if err != nil {
		return ActiveState{}, err
	}
	target, err = mgr.installedRef(target)
	if err != nil {
		return cur, err
	}
	if cur.Active.Equal(target) {
		return cur, nil
	}
	next := ActiveState{
		Active:   target,
		Previous: cur.Active,
	}
	if err := s.saveLocked(next); err != nil {
		return cur, err
	}
	return normalizeState(next), nil
}

// Rollback swaps Active back to Previous (which may be built-in Vue).
func (s *StateStore) Rollback(mgr *Manager) (ActiveState, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	cur, err := s.loadLocked()
	if err != nil {
		return ActiveState{}, err
	}
	target, err := mgr.installedRef(cur.Previous)
	if err != nil {
		return cur, err
	}
	next := ActiveState{
		Active:   target,
		Previous: cur.Active,
	}
	if err := s.saveLocked(next); err != nil {
		return cur, err
	}
	return normalizeState(next), nil
}

// RestoreBuiltin is the emergency reset. It restores embedded Vue and clears
// Previous, so rollback cannot turn the broken theme back on and the broken
// version can be deleted. A deliberate switch to built-in Vue goes through
// Activate, which keeps Previous.
func (s *StateStore) RestoreBuiltin() (ActiveState, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	cur, err := s.loadLocked()
	if err != nil && !errors.Is(err, ErrCorruptState) {
		return ActiveState{}, err
	}
	next := ActiveState{}
	if err == nil && cur.Active.IsBuiltin() && cur.Previous.IsBuiltin() {
		return next, nil
	}
	if err := s.saveLocked(next); err != nil {
		return ActiveState{}, err
	}
	return next, nil
}

// Delete checks the protected refs and removes the version under the same lock as activation.
// It refuses to run when the current state cannot be read.
func (s *StateStore) Delete(mgr *Manager, id, version string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	cur, err := s.loadLocked()
	if err != nil {
		return err
	}
	return mgr.delete(id, version, cur.Active, cur.Previous)
}
