package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"qingzhou/internal/store"
)

func TestAdminRoutingCreatorComesFromAuthenticatedActor(t *testing.T) {
	a, st := newResetSubAPI(t)
	createUser := func(username, email, role string) int64 {
		id, err := st.CreateUser(store.NewUser{Username: username, Email: email, Role: role, PasswordHash: "fixture"})
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	a1 := createUser("creator-one", "old-author@example.invalid", "admin")
	a2 := createUser("creator-two", "", "admin")
	viewer := createUser("route-viewer", "", "user")
	call := func(uid int64, method, path, id, body string, h http.HandlerFunc) *httptest.ResponseRecorder {
		return userJSON(t, a, uid, method, path, id, body, h)
	}
	okRequest := func(w *httptest.ResponseRecorder) {
		if w.Code != 200 {
			t.Fatalf("unexpected HTTP status %d: %s", w.Code, w.Body.String())
		}
	}
	w := call(a1, http.MethodPost, "/api/admin/routing/policies", "", fmt.Sprintf(`{"version":0,"name":"manual","text":"source.example","user_control":"locked_on","creator_user_id":%d,"creator_name":"forged"}`, a2), a.handleAdminRoutingCreatePolicy)
	okRequest(w)
	v, _, items, _, err := st.ListRoutingPolicies()
	if err != nil || len(items) != 1 {
		t.Fatalf("missing policy: %v", err)
	}
	manualID, setID := items[0].ID, items[0].RuleSetID
	w = call(a2, http.MethodPut, "/api/admin/routing/policies", strconv.FormatInt(manualID, 10), fmt.Sprintf(`{"version":%d,"action":"block","creator_user_id":%d}`, v, a2), a.handleAdminRoutingUpdatePolicy)
	okRequest(w)
	v++
	okRequest(call(a2, http.MethodPost, "/api/admin/routing/policies", "", fmt.Sprintf(`{"version":%d,"rule_set_id":%d}`, v, setID), a.handleAdminRoutingCreatePolicy))
	v++
	for i, loc := range []string{"", "https://example.invalid/rules"} {
		preview := httptest.NewRecorder()
		a.previewImport(preview, a1, true, []byte(fmt.Sprintf("import%d.example", i)), "plain", loc, map[string]string{})
		okRequest(preview)
		var env struct {
			Data struct {
				PreviewID string `json:"preview_id"`
			}
		}
		if err := json.Unmarshal(preview.Body.Bytes(), &env); err != nil || env.Data.PreviewID == "" {
			t.Fatalf("preview id: %v", err)
		}
		endpoint, h := "/api/admin/routing/rule-sets/import", a.handleAdminRoutingImport
		if loc != "" {
			endpoint, h = "/api/admin/routing/rule-sets/import-url", a.handleAdminRoutingImportURL
		}
		okRequest(call(a1, http.MethodPost, endpoint, "", fmt.Sprintf(`{"preview_id":%q,"version":%d,"name":"import%d","creator_user_id":%d}`, env.Data.PreviewID, v, i, a2), h))
		v++
	}
	if _, _, err := st.EnableRoutingPreset("ads", store.RoutingWrite{Version: v, CreatorUserID: a1}); err != nil {
		t.Fatal(err)
	}
	v++
	legacy := "legacy.example"
	if _, _, err := st.CreateRoutingPolicy(store.RoutingWrite{Version: v, Name: "legacy", Text: &legacy}); err != nil {
		t.Fatal(err)
	}
	if err := st.AdminSetUserEmail(a1, "new-author@example.invalid"); err != nil {
		t.Fatal(err)
	}
	w = call(a2, http.MethodGet, "/api/admin/routing/policies", "", "", a.handleAdminRoutingPolicies)
	okRequest(w)
	var table struct {
		Data struct {
			Items []struct {
				ID      int64
				Name    string
				Creator string `json:"creator_name"`
			}
		}
	}
	if err := json.Unmarshal(w.Body.Bytes(), &table); err != nil {
		t.Fatal(err)
	}
	got := map[int64]string{}
	byName := map[string]string{}
	for _, row := range table.Data.Items {
		got[row.ID] = row.Creator
		byName[row.Name] = row.Creator
	}
	want := "creator-one（new-author@example.invalid）"
	if got[manualID] != want || byName["import0"] != want || byName["import1"] != want || byName["广告拦截"] != "系统" || byName["legacy"] != "未记录" {
		t.Fatalf("admin authors: %+v %+v", got, byName)
	}
	accountOnly := false
	for _, author := range got {
		accountOnly = accountOnly || author == "creator-two"
	}
	if !accountOnly {
		t.Fatalf("missing account-only creator: %+v", got)
	}
	w = call(viewer, http.MethodGet, "/api/user/routing", "", "", a.handleUserRouting)
	okRequest(w)
	if strings.Contains(w.Body.String(), "creator_name") || strings.Contains(w.Body.String(), "new-author@example.invalid") {
		t.Fatal("creator identity leaked to user routing")
	}
	_, _, items, _, err = st.ListRoutingPolicies()
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(items)
	if err != nil || strings.Contains(string(raw), "creator_name") || strings.Contains(string(raw), "new-author@example.invalid") {
		t.Fatal("shared list DTO leaked creator identity")
	}
}
