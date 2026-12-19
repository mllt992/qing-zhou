package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"
)

// Only the validated presentation contract is persisted. No script, HTML,
// CSS rules or private site state can be accepted through this API.
const siteLayoutKey = "_site_layout_v1"

var siteLayoutWrite sync.Mutex

type siteLayout struct {
	Version int    `json:"version"`
	Name    string `json:"name"`
	Base    string `json:"base"`
	Layout  struct {
		Nav     string `json:"nav"`
		Density string `json:"density"`
		Width   string `json:"width"`
		Cards   string `json:"cards"`
	} `json:"layout"`
}

type siteLayoutState struct {
	Revision    int         `json:"revision"`
	Current     *siteLayout `json:"current"`
	Previous    *siteLayout `json:"previous"`
	CanRollback bool        `json:"can_rollback"`
}

func validSiteLayout(layout *siteLayout) bool {
	if layout == nil {
		return false
	}
	name := strings.TrimSpace(layout.Name)
	if name == "" || utf8.RuneCountInString(name) > 64 || strings.ContainsAny(name, "<>") || strings.ContainsFunc(name, unicode.IsControl) || layout.Version != 1 {
		return false
	}
	layout.Name = name
	in := func(a string, options ...string) bool {
		for _, x := range options {
			if x == a {
				return true
			}
		}
		return false
	}
	return in(layout.Base, "neutral", "mint", "ink", "sand", "modern", "clear-light", "cyber", "orient", "paper", "enterprise", "github", "apple") &&
		in(layout.Layout.Nav, "left", "top") && in(layout.Layout.Density, "compact", "comfortable", "spacious") &&
		in(layout.Layout.Width, "narrow", "standard", "wide") && in(layout.Layout.Cards, "auto", "1", "2", "3")
}

func (a *API) readSiteLayout() (siteLayoutState, error) {
	var value siteLayoutState
	raw, err := a.st.GetSetting(siteLayoutKey)
	if err != nil || raw == "" {
		return value, err
	}
	if json.Unmarshal([]byte(raw), &value) != nil || value.Revision < 1 ||
		(value.Current != nil && !validSiteLayout(value.Current)) || (value.Previous != nil && !validSiteLayout(value.Previous)) {
		return siteLayoutState{}, errors.New("invalid stored site layout")
	}
	return value, nil
}

func (a *API) handleAdminSiteLayout(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method == http.MethodGet {
		state, err := a.readSiteLayout()
		if err != nil {
			fail(w, http.StatusInternalServerError, "读取布局配置失败")
			return
		}
		ok(w, state)
		return
	}
	var req struct {
		Revision *int        `json:"revision"`
		Action   string      `json:"action"`
		Config   *siteLayout `json:"config"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16*1024))
	dec.DisallowUnknownFields()
	if dec.Decode(&req) != nil || dec.Decode(new(any)) != io.EOF || req.Revision == nil || *req.Revision < 0 {
		fail(w, http.StatusBadRequest, "布局配置格式不正确")
		return
	}
	if (req.Action == "activate" && !validSiteLayout(req.Config)) ||
		((req.Action == "rollback" || req.Action == "reset") && req.Config != nil) ||
		(req.Action != "activate" && req.Action != "rollback" && req.Action != "reset") {
		fail(w, http.StatusBadRequest, "布局配置超出 v1 支持范围")
		return
	}
	siteLayoutWrite.Lock()
	defer siteLayoutWrite.Unlock()
	state, err := a.readSiteLayout()
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取布局配置失败")
		return
	}
	if state.Revision != *req.Revision {
		fail(w, http.StatusConflict, "站点布局已发生变化，请刷新后重试")
		return
	}
	next := req.Config
	if req.Action == "rollback" {
		if !state.CanRollback {
			fail(w, http.StatusConflict, "暂无可回滚的站点布局")
			return
		}
		next = state.Previous
	}
	previous := state.Current
	state = siteLayoutState{Revision: state.Revision + 1, Current: next, Previous: previous, CanRollback: true}
	raw, err := json.Marshal(state)
	if err != nil || a.st.SetSetting(siteLayoutKey, string(raw)) != nil {
		fail(w, http.StatusInternalServerError, "保存布局配置失败")
		return
	}
	ok(w, state)
}
