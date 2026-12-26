package api

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"

	"qingzhou/internal/routing"
	"qingzhou/internal/store"
)

func writeRoutingErr(w http.ResponseWriter, err error) {
	var re *store.RoutingError
	if errors.As(err, &re) {
		if len(re.Issues) > 0 || len(re.Data) > 0 {
			payload := J{}
			if len(re.Issues) > 0 {
				payload["issues"] = re.Issues
			}
			for k, v := range re.Data {
				payload[k] = v
			}
			failData(w, re.Status, re.Msg, payload)
			return
		}
		fail(w, re.Status, re.Msg)
		return
	}
	log.Printf("routing: %v", err)
	fail(w, http.StatusInternalServerError, "服务器错误")
}

func (a *API) handleAdminRoutingPolicies(w http.ResponseWriter, r *http.Request) {
	version, overlay, items, stats, err := a.st.ListRoutingPolicies()
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	counts, countErr := a.st.RoutingAdoptionCounts(r.Context(), overlay)
	authors, err := a.st.AdminRoutingPolicyCreators(r.Context())
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	type adminPolicy struct {
		store.RoutingPolicyView
		CreatorName string `json:"creator_name"`
	}
	display := make([]adminPolicy, 0, len(items))
	for _, item := range items {
		author := authors[item.ID]
		if author == "" {
			author = "未记录"
		}
		display = append(display, adminPolicy{RoutingPolicyView: item, CreatorName: author})
	}
	options, err := a.st.RoutingAudienceOptions(r.Context())
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	result := J{"version": version, "overlay_enabled": overlay, "items": display, "stats": stats, "audience_options": options}
	if countErr == nil {
		visibleCounts := make(map[int64]int64, len(items))
		for _, item := range items {
			if !overlay || !item.Enabled {
				visibleCounts[item.ID] = 0
			} else if n, present := counts[item.ID]; present {
				visibleCounts[item.ID] = n
			}
		}
		result["effective_enabled_counts"] = visibleCounts
	}
	ok(w, result)
}

func (a *API) handleAdminRoutingCreatePolicy(w http.ResponseWriter, r *http.Request) {
	var in store.RoutingWrite
	if err := decodeRoutingWrite(r, &in); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	in.CreatorUserID, _ = r.Context().Value(ctxUserID).(int64)
	id, version, err := a.st.CreateRoutingPolicy(in)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, J{"id": id, "version": version})
}

func (a *API) handleAdminRoutingUpdatePolicy(w http.ResponseWriter, r *http.Request) {
	id, okID := routingID(w, r, "id")
	if !okID {
		return
	}
	var in store.RoutingWrite
	if err := decodeRoutingWrite(r, &in); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	version, err := a.st.UpdateRoutingPolicy(id, in)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, J{"id": id, "version": version})
}

func (a *API) handleAdminRoutingDeletePolicy(w http.ResponseWriter, r *http.Request) {
	id, okID := routingID(w, r, "id")
	if !okID {
		return
	}
	version, err := strconv.ParseInt(r.URL.Query().Get("version"), 10, 64)
	if err != nil {
		fail(w, http.StatusBadRequest, "缺少版本号")
		return
	}
	next, err := a.st.DeleteRoutingPolicy(id, version)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, J{"version": next})
}

func (a *API) handleAdminRoutingReorder(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Version int64   `json:"version"`
		Tier    string  `json:"tier"`
		IDs     []int64 `json:"ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	version, err := a.st.ReorderRoutingPolicies(req.Version, req.Tier, req.IDs)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, J{"version": version})
}

func (a *API) handleAdminRoutingParse(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Text   string `json:"text"`
		Format string `json:"format"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	res := routing.Parse(req.Text, req.Format)
	ok(w, res)
}

func (a *API) handleAdminRoutingRuleSets(w http.ResponseWriter, r *http.Request) {
	items, err := a.st.ListRoutingRuleSets()
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, J{"items": items})
}

func (a *API) handleAdminRoutingRuleSet(w http.ResponseWriter, r *http.Request) {
	id, okID := routingID(w, r, "id")
	if !okID {
		return
	}
	item, err := a.st.GetRoutingRuleSet(id)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, item)
}

func (a *API) handleAdminRoutingPresets(w http.ResponseWriter, r *http.Request) {
	type row struct {
		Key            string `json:"key"`
		Name           string `json:"name"`
		Description    string `json:"description"`
		Revision       int    `json:"revision"`
		DefaultAction  string `json:"default_action"`
		DefaultControl string `json:"default_control"`
		Enabled        bool   `json:"enabled"`
		Customized     bool   `json:"customized"`
		Update         bool   `json:"preset_update"`
	}
	installed := map[string]store.RoutingPolicyView{}
	_, _, items, _, err := a.st.ListRoutingPolicies()
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	for _, item := range items {
		if item.PresetKey != "" {
			installed[item.PresetKey] = item
		}
	}
	out := make([]row, 0, len(routing.Presets()))
	for _, preset := range routing.Presets() {
		view := row{
			Key: preset.Key, Name: preset.Name, Description: preset.Description,
			Revision: preset.Revision, DefaultAction: preset.DefaultAction, DefaultControl: preset.DefaultControl,
		}
		if item, ok := installed[preset.Key]; ok {
			view.Enabled = true
			view.Customized = item.Customized
			view.Update = item.PresetUpdate
		}
		out = append(out, view)
	}
	ok(w, J{"note": routing.BuiltinDirectNote, "items": out})
}

func (a *API) handleAdminRoutingEnablePreset(w http.ResponseWriter, r *http.Request) {
	key := strings.TrimSpace(chi.URLParam(r, "key"))
	var in store.RoutingWrite
	if err := decodeRoutingWrite(r, &in); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	in.CreatorUserID, _ = r.Context().Value(ctxUserID).(int64)
	id, version, err := a.st.EnableRoutingPreset(key, in)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, J{"id": id, "version": version})
}

func (a *API) handleAdminRoutingGetSettings(w http.ResponseWriter, r *http.Request) {
	settings, err := a.st.LoadRoutingSettings()
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, settings)
}

func (a *API) handleAdminRoutingPutSettings(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Version              int64           `json:"version"`
		OverlayEnabled       *bool           `json:"overlay_enabled"`
		UserRulesEnabled     *bool           `json:"user_rules_enabled"`
		UserImportEnabled    *bool           `json:"user_import_enabled"`
		UserURLImportEnabled *bool           `json:"user_url_import_enabled"`
		Limits               *routing.Limits `json:"limits"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	settings, err := a.st.SaveRoutingSettings(store.RoutingSettingsPatch{
		Version: req.Version, OverlayEnabled: req.OverlayEnabled,
		UserRulesEnabled: req.UserRulesEnabled, UserImportEnabled: req.UserImportEnabled,
		UserURLImportEnabled: req.UserURLImportEnabled, Limits: req.Limits,
	})
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, settings)
}

func decodeRoutingWrite(r *http.Request, in *store.RoutingWrite) error {
	return json.NewDecoder(r.Body).Decode(in)
}

func routingID(w http.ResponseWriter, r *http.Request, name string) (int64, bool) {
	id, err := strconv.ParseInt(chi.URLParam(r, name), 10, 64)
	if err != nil || id <= 0 {
		fail(w, http.StatusBadRequest, "编号无效")
		return 0, false
	}
	return id, true
}
