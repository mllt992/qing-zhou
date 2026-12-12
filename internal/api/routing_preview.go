package api

import (
	"encoding/json"
	"log"
	"net/http"
	"strings"

	"qingzhou/internal/routing"
	"qingzhou/internal/subconv"
)

func (a *API) handleAdminRoutingPreview(w http.ResponseWriter, r *http.Request) {
	actor, _ := r.Context().Value(ctxUserID).(int64)
	var req struct {
		UserID  int64  `json:"user_id"`
		Profile string `json:"profile"`
		Format  string `json:"format"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	if req.UserID <= 0 {
		fail(w, http.StatusBadRequest, "请选择用户")
		return
	}
	user, err := a.st.UserByID(req.UserID)
	if err != nil || user == nil {
		fail(w, http.StatusNotFound, "用户不存在")
		return
	}
	profile := subconv.NormalizeRoutingProfile(req.Profile)
	format := subconv.NormalizeFormat(req.Format)
	if format != subconv.FormatClash && format != subconv.FormatSingbox && format != subconv.FormatSurge {
		format = subconv.FormatClash
	}
	hasAI := a.userHasAINodes(user)
	effective, err := a.st.UserRoutingEffective(user.ID, string(profile), hasAI)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	snippet := ""
	truncated := false
	if profile != subconv.ProfileProxyAll {
		bundle, err := a.st.RoutingBundle(user.ID)
		if err != nil {
			writeRoutingErr(w, err)
			return
		}
		if bundle != nil {
			bundle.AssetBase = "/sub/{token}/rules"
			snippet = overlaySnippet(bundle, format, hasAI)
		}
	}
	const maxSnippet = 20000
	if len(snippet) > maxSnippet {
		snippet = snippet[:maxSnippet]
		truncated = true
	}
	log.Printf("audit: routing_preview admin=%d user=%d profile=%s format=%s", actor, user.ID, profile, format)
	ok(w, J{
		"effective": effective.Items,
		"applies":   effective.Applies,
		"note":      effective.Note,
		"snippet":   snippet,
		"truncated": truncated,
	})
}

func overlaySnippet(bundle *routing.Bundle, format string, hasAI bool) string {
	out := bundle.Compile(routing.Target{
		ClashProxy: "✈️ 节点选择", ClashAI: "★ AI 节点",
		SingboxProxy: routing.SingboxProxyTag, SingboxAI: routing.SingboxAITag,
		HasAI: hasAI, AssetBase: bundle.AssetBase,
	})
	switch format {
	case subconv.FormatSingbox:
		raw, err := json.MarshalIndent(map[string]any{"rules": out.SingboxRules, "rule_set": out.SingboxSets}, "", "  ")
		if err != nil {
			return ""
		}
		return string(raw)
	case subconv.FormatSurge:
		var b strings.Builder
		for _, note := range out.SurgeNotes {
			b.WriteString("# ")
			b.WriteString(note)
			b.WriteByte('\n')
		}
		for _, line := range out.Surge {
			b.WriteString(line)
			b.WriteByte('\n')
		}
		return b.String()
	default:
		return strings.Join(out.Clash, "\n")
	}
}
