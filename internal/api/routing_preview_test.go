package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"qingzhou/internal/store"
)

func TestAdminPreviewAndHostedRoutingPage(t *testing.T) {
	a, st := newResetSubAPI(t)
	uid, err := st.CreateUser(store.NewUser{Username: "previewed", PasswordHash: "x"})
	if err != nil {
		t.Fatal(err)
	}
	text := "preview.example\n"
	if _, _, err := st.CreateRoutingPolicy(store.RoutingWrite{Name: "预览", Text: &text, Action: "direct", UserControl: "locked_on"}); err != nil {
		t.Fatal(err)
	}
	body := `{"user_id":` + itoa(uid) + `,"profile":"cn-direct","format":"clash"}`
	w := userJSON(t, a, uid, http.MethodPost, "/api/admin/routing/preview", "", body, a.handleAdminRoutingPreview)
	if w.Code != 200 || !strings.Contains(w.Body.String(), "preview.example") || strings.Contains(w.Body.String(), "password") {
		t.Fatalf("preview %d %s", w.Code, w.Body.String())
	}
	all := userJSON(t, a, uid, http.MethodPost, "/api/admin/routing/preview", "", `{"user_id":`+itoa(uid)+`,"profile":"proxy-all","format":"clash"}`, a.handleAdminRoutingPreview)
	if all.Code != 200 || !strings.Contains(all.Body.String(), "全部代理") || strings.Contains(all.Body.String(), "preview.example") {
		t.Fatalf("proxy-all preview %d %s", all.Code, all.Body.String())
	}
	page := httptest.NewRequest(http.MethodGet, "/_qz/routing", nil)
	pw := httptest.NewRecorder()
	a.Router().ServeHTTP(pw, page)
	if pw.Code != 200 || !strings.Contains(pw.Body.String(), "分流规则") || !strings.Contains(pw.Header().Get("Content-Security-Policy"), "frame-ancestors 'none'") {
		t.Fatalf("page %d %s", pw.Code, pw.Body.String()[:min(120, pw.Body.Len())])
	}
	for _, want := range []string{
		`href="/_qz/admin/routing"`, "匹配类型", "匹配内容", "域名后缀", "完整域名", "域名关键字", "IP / 网段", "GeoSite", "GeoIP",
		"DOMAIN-SUFFIX", "DOMAIN-KEYWORD", "IP-CIDR", "GEOSITE", "GEOIP", "composedText",
	} {
		if !strings.Contains(pw.Body.String(), want) {
			t.Fatalf("user routing page missing %q", want)
		}
	}
	if strings.Contains(pw.Body.String(), "innerHTML") {
		t.Fatal("routing page uses innerHTML")
	}
	adminPage := httptest.NewRequest(http.MethodGet, "/_qz/admin/routing", nil)
	aw := httptest.NewRecorder()
	a.Router().ServeHTTP(aw, adminPage)
	if aw.Code != 200 || !strings.Contains(aw.Body.String(), "分流规则（管理）") || !strings.Contains(aw.Body.String(), "/_qz/routing") {
		t.Fatalf("admin page %d", aw.Code)
	}
}
