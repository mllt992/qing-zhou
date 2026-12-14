package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"qingzhou/internal/store"
)

func TestRoutingURLImportRejectsInternalAndHTML(t *testing.T) {
	a, st := newResetSubAPI(t)
	uid, err := st.CreateUser(store.NewUser{Username: "importer", PasswordHash: "x"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.SaveRoutingSettings(store.RoutingSettingsPatch{UserURLImportEnabled: boolPtr(true)}); err != nil {
		t.Fatal(err)
	}
	internal := userJSON(t, a, uid, http.MethodPost, "/api/user/routing/rules/import-url", "",
		`{"url":"http://127.0.0.1/rules.txt","dry_run":true,"version":0}`, a.handleUserRoutingImportURL)
	if internal.Code != http.StatusBadRequest || !strings.Contains(internal.Body.String(), "该地址指向内部网络，不允许导入") {
		t.Fatalf("internal %d %s", internal.Code, internal.Body.String())
	}
	badScheme := userJSON(t, a, uid, http.MethodPost, "/api/user/routing/rules/import-url", "",
		`{"url":"file:///tmp/rules.txt","dry_run":true}`, a.handleUserRoutingImportURL)
	if badScheme.Code != http.StatusBadRequest || !strings.Contains(badScheme.Body.String(), "http://") {
		t.Fatalf("scheme %d %s", badScheme.Code, badScheme.Body.String())
	}
	a.sourceClient = &http.Client{Transport: roundTrip(func(*http.Request) (*http.Response, error) {
		return &http.Response{
			StatusCode: 200,
			Header:     http.Header{"Content-Type": []string{"text/html"}},
			Body:       io.NopCloser(strings.NewReader("<html><body>not rules</body></html>")),
		}, nil
	})}
	html := userJSON(t, a, uid, http.MethodPost, "/api/user/routing/rules/import-url", "",
		`{"url":"https://203.0.113.10/rules.txt","dry_run":true,"version":0}`, a.handleUserRoutingImportURL)
	if html.Code != http.StatusBadRequest || !strings.Contains(html.Body.String(), "内容看起来是网页，不是规则文件") {
		t.Fatalf("html %d %s", html.Code, html.Body.String())
	}
}

func TestRoutingImportPreviewAndHostedFile(t *testing.T) {
	a, st := newResetSubAPI(t)
	uid, err := st.CreateUser(store.NewUser{Username: "host", PasswordHash: "x", SubToken: "HOST_TOKEN"})
	if err != nil {
		t.Fatal(err)
	}
	var lines []string
	for i := 0; i < 600; i++ {
		lines = append(lines, "d"+strconv.Itoa(i)+".example")
	}
	quoted, _ := json.Marshal(strings.Join(lines, "\n"))
	body := `{"text":` + string(quoted) + `,"dry_run":true,"format":"plain"}`
	preview := userJSON(t, a, uid, http.MethodPost, "/api/user/routing/rules/import?dry_run=1", "", body, a.handleUserRoutingImport)
	if preview.Code != 200 || !strings.Contains(preview.Body.String(), `"accepted":600`) {
		t.Fatalf("preview %d %s", preview.Code, preview.Body.String())
	}
	var wrap struct {
		Data struct {
			PreviewID string `json:"preview_id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(preview.Body.Bytes(), &wrap); err != nil || wrap.Data.PreviewID == "" {
		t.Fatal(err, preview.Body.String())
	}
	view, err := st.UserRouting(uid)
	if err != nil {
		t.Fatal(err)
	}
	confirmBody := `{"preview_id":"` + wrap.Data.PreviewID + `","name":"大列表","action":"direct","version":` + strconv.FormatInt(view.Version, 10) + `}`
	confirmed := userJSON(t, a, uid, http.MethodPost, "/api/user/routing/rules/import", "", confirmBody, a.handleUserRoutingImport)
	if confirmed.Code != 200 {
		t.Fatalf("confirm %d %s", confirmed.Code, confirmed.Body.String())
	}
	req := httptest.NewRequest(http.MethodGet, "/sub/HOST_TOKEN?format=clash&profile=cn-direct", nil)
	w := httptest.NewRecorder()
	a.Router().ServeHTTP(w, req)
	if w.Code != 200 || strings.Count(w.Body.String(), ".example") > 5 || !strings.Contains(w.Body.String(), "RULE-SET,qz-rs-") {
		t.Fatalf("subscription inlined a large set (%d bytes)", w.Body.Len())
	}
	idx := strings.Index(w.Body.String(), "rules/")
	if idx < 0 {
		t.Fatalf("no hosted url:\n%s", w.Body.String())
	}
	rest := w.Body.String()[idx:]
	file := rest[len("rules/"):strings.Index(rest, ".yaml")]
	fileReq := httptest.NewRequest(http.MethodGet, "/sub/HOST_TOKEN/rules/"+file+".yaml", nil)
	fw := httptest.NewRecorder()
	a.Router().ServeHTTP(fw, fileReq)
	if fw.Code != 200 || !strings.Contains(fw.Body.String(), "DOMAIN-SUFFIX,d0.example") || fw.Header().Get("ETag") == "" {
		t.Fatalf("hosted %d %s", fw.Code, fw.Body.String()[:min(200, fw.Body.Len())])
	}
	other := httptest.NewRequest(http.MethodGet, "/sub/HOST_TOKEN/rules/999.yaml", nil)
	ow := httptest.NewRecorder()
	a.Router().ServeHTTP(ow, other)
	if ow.Code != http.StatusNotFound {
		t.Fatalf("foreign set %d", ow.Code)
	}
}

func boolPtr(v bool) *bool { return &v }

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
