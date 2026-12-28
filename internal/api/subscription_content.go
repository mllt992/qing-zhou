package api

import (
	"context"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"

	"github.com/go-chi/chi/v5"
)

// GET /api/user/subscription/content?format=singbox|clash|surge|base64|v2ray&profile=cn-direct|proxy-all
// Renders the authenticated user's exact subscription configuration directly
// for one-click "复制配置内容" in the browser. For format=v2ray, base64 output is
// decoded into newline-separated plaintext node links ready for v2rayN/NekoBox.
func (a *API) handleSubscriptionContent(w http.ResponseWriter, r *http.Request) {
	u := a.currentUser(r)
	if u == nil {
		fail(w, http.StatusUnauthorized, "未登录")
		return
	}
	if !a.userMayReadNodes(u) {
		fail(w, http.StatusForbidden, "请先完成邮箱验证")
		return
	}
	u = a.ensureSubToken(u)
	token := ""
	if u != nil && u.SubToken.Valid {
		token = u.SubToken.String
	}
	if token == "" {
		fail(w, http.StatusInternalServerError, "尚未生成订阅令牌")
		return
	}
	if r.URL.Query().Has("package_id") {
		pid := atoi(r.URL.Query().Get("package_id"))
		buckets, err := a.st.ListBuckets(u.ID)
		b := activeLine(buckets, pid)
		if err != nil || b == nil || b.PlanToken == "" {
			fail(w, 404, "套餐订阅不可用")
			return
		}
		token = b.PlanToken
	}
	reqFmt := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("format")))
	subFmt := reqFmt
	filename := "qingzhou-config.txt"
	switch reqFmt {
	case "", "singbox", "sing-box":
		reqFmt = "singbox"
		subFmt = "singbox"
		filename = "qingzhou-singbox.json"
	case "clash", "mihomo":
		reqFmt = "clash"
		subFmt = "clash"
		filename = "qingzhou-mihomo.yaml"
	case "surge":
		subFmt = "surge"
		filename = "qingzhou-surge.conf"
	case "base64":
		subFmt = "base64"
		filename = "qingzhou-base64.txt"
	case "v2ray", "v2rayn":
		reqFmt = "v2ray"
		subFmt = "base64"
		filename = "qingzhou-v2ray.txt"
	default:
		fail(w, http.StatusBadRequest, "不支持的配置格式")
		return
	}

	profile := strings.TrimSpace(r.URL.Query().Get("profile"))
	q := url.Values{}
	q.Set("format", subFmt)
	if profile != "" && subFmt != "base64" {
		q.Set("profile", profile)
	}
	subReq := httptest.NewRequest(http.MethodGet, "/sub/"+token+"?"+q.Encode(), nil)
	subReq.Header.Set("Accept", "*/*")
	subReq.Header.Set("User-Agent", "qingzhou-ui")
	if r.Host != "" {
		subReq.Host = r.Host
	}
	if xf := r.Header.Get("X-Forwarded-Proto"); xf != "" {
		subReq.Header.Set("X-Forwarded-Proto", xf)
	}
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("token", token)
	subReq = subReq.WithContext(context.WithValue(subReq.Context(), chi.RouteCtxKey, rctx))

	rec := httptest.NewRecorder()
	a.handleSub(rec, subReq)
	if rec.Code != http.StatusOK {
		fail(w, rec.Code, "生成配置失败："+strings.TrimSpace(rec.Body.String()))
		return
	}
	content := rec.Body.String()
	lineCount := 0
	if reqFmt == "v2ray" {
		raw := strings.TrimSpace(content)
		if decoded, err := base64.StdEncoding.DecodeString(raw); err == nil {
			content = strings.TrimSpace(string(decoded))
		} else if decoded, err := base64.RawStdEncoding.DecodeString(raw); err == nil {
			content = strings.TrimSpace(string(decoded))
		}
		for _, line := range strings.Split(content, "\n") {
			if strings.TrimSpace(line) != "" {
				lineCount++
			}
		}
	}
	ok(w, J{
		"format":       reqFmt,
		"profile":      profile,
		"filename":     filename,
		"content_type": rec.Header().Get("Content-Type"),
		"content":      content,
		"node_count":   lineCount,
	})
}
