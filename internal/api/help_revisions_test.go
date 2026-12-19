package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"qingzhou/internal/store"
)

func TestHelpRevisionRoutesRetainAuthorizationAndPublication(t *testing.T) {
	a, s := newUserEditAPI(t)
	user, _ := s.CreateUser(store.NewUser{Username: "help-reader", PasswordHash: "x"})
	admin, _ := s.CreateUser(store.NewUser{Username: "help-admin", PasswordHash: "x", Role: "admin"})
	create := pointCodeRequest(t, a, s, admin, "admin", http.MethodPost, "/api/admin/help", `{"title":"文档","content":"初版","category":" 使用指南 ","sort_order":7,"published":true}`)
	var created struct {
		Data struct {
			ID int64 `json:"id"`
		} `json:"data"`
	}
	if e := json.Unmarshal(create.Body.Bytes(), &created); e != nil || create.Code != 200 || created.Data.ID == 0 {
		t.Fatalf("create: %d %s", create.Code, create.Body.String())
	}
	path := "/api/admin/help/" + itoa(created.Data.ID)
	rev := path + "/revisions"
	for _, c := range []struct {
		uid        int64
		role, path string
		status     int
	}{{0, "", rev, 401}, {user, "user", rev, 403}, {0, "", "/api/help", 401}, {user, "user", "/api/help", 200}} {
		w := pointCodeRequest(t, a, s, c.uid, c.role, http.MethodGet, c.path, "")
		if w.Code != c.status {
			t.Fatalf("%s gate got %d expected %d: %s", c.path, w.Code, c.status, w.Body.String())
		}
		if c.status == 200 && !strings.Contains(w.Body.String(), `"category":"使用指南"`) {
			t.Fatalf("category absent %s", w.Body.String())
		}
	}
	w := pointCodeRequest(t, a, s, admin, "admin", http.MethodPut, path, `{"title":"文档","content":"内部草稿","sort_order":7,"published":false}`)
	if w.Code != 200 {
		t.Fatalf("draft %d %s", w.Code, w.Body.String())
	}
	w = pointCodeRequest(t, a, s, user, "user", http.MethodGet, "/api/help", "")
	if w.Code != 200 || strings.Contains(w.Body.String(), "文档") || strings.Contains(w.Body.String(), "草稿") {
		t.Fatalf("draft escaped %d %s", w.Code, w.Body.String())
	}
	w = pointCodeRequest(t, a, s, admin, "admin", http.MethodGet, rev, "")
	var listed struct {
		Data struct {
			Items []store.HelpRevision `json:"items"`
		} `json:"data"`
	}
	if e := json.Unmarshal(w.Body.Bytes(), &listed); e != nil || w.Code != 200 || len(listed.Data.Items) != 2 || strings.Contains(w.Body.String(), "内部草稿") {
		t.Fatalf("history %d %s", w.Code, w.Body.String())
	}
	versionPath := rev + "/" + itoa(listed.Data.Items[0].ID)
	w = pointCodeRequest(t, a, s, user, "user", http.MethodGet, versionPath, "")
	if w.Code != 403 {
		t.Fatalf("private version %d %s", w.Code, w.Body.String())
	}
	w = pointCodeRequest(t, a, s, admin, "admin", http.MethodGet, versionPath, "")
	if w.Code != 200 || !strings.Contains(w.Body.String(), "内部草稿") {
		t.Fatalf("version %d %s", w.Code, w.Body.String())
	}
}
