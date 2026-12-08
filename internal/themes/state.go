package themes

import (
	"encoding/json"
	"sync"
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
func (s *StateStore) Load() ActiveState {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.loadLocked()
}

func (s *StateStore) loadLocked() ActiveState {
	if s == nil || s.st == nil {
		return ActiveState{}
	}
	raw, err := s.st.GetSetting(StateSettingKey)
	if err != nil || raw == "" {
		return ActiveState{}
	}
	var st ActiveState
	if err := json.Unmarshal([]byte(raw), &st); err != nil {
		return ActiveState{}
	}
	return normalizeState(st)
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
	cur := s.loadLocked()
	target, err := mgr.installedRef(target)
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
	cur := s.loadLocked()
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

// RestoreBuiltin immediately restores the embedded Vue frontend as the site default.
func (s *StateStore) RestoreBuiltin() (ActiveState, error) {
	return s.Activate(ThemeRef{}, nil)
}

// Delete checks the protected refs and removes the version under the same lock as activation.
func (s *StateStore) Delete(mgr *Manager, id, version string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	cur := s.loadLocked()
	return mgr.delete(id, version, cur.Active, cur.Previous)
}
