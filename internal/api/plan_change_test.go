package api

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"qingzhou/internal/store"
)

func TestAdminChangePlanSubscription(t *testing.T) {
	a, st, uid, _, _ := setupDisableSubAPI(t)
	aid, err := st.CreateUser(store.NewUser{Username: "change-admin", PasswordHash: "x", Role: "admin"})
	if err != nil {
		t.Fatal(err)
	}
	login := func(id int64) string {
		u, err := st.UserByID(id)
		if err != nil {
			t.Fatal(err)
		}
		token, err := a.issueLogin(httptest.NewRecorder(), httptest.NewRequest("GET", "/", nil), u)
		if err != nil {
			t.Fatal(err)
		}
		return token
	}
	admin, user := login(aid), login(uid)
	bs, err := st.ListBuckets(uid)
	if err != nil {
		t.Fatal(err)
	}
	var b *store.Bucket
	for _, row := range bs {
		if row.Kind == "plan" {
			b = row
			break
		}
	}
	if b == nil {
		t.Fatal("missing original plan")
	}
	target, err := st.CreatePackage(store.Package{Type: "plan", Name: "Pro", PricePoints: 20, TrafficBytes: 200 << 30, DurationDays: 30, Stock: -1, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	gid, err := st.CreateGroup(store.NodeGroup{Name: "new"})
	if err != nil {
		t.Fatal(err)
	}
	if err = st.SetPlanGroups(target, []int64{gid}); err != nil {
		t.Fatal(err)
	}
	if _, err = st.CreateNode(store.Node{Type: "external", Name: "new-node", Protocol: "trojan", ShareLink: "trojan://pw@198.51.100.11:443#new-node", Enabled: true, GroupIDs: []int64{gid}}); err != nil {
		t.Fatal(err)
	}
	path := "/api/admin/users/" + itoa(uid) + "/plans/" + itoa(b.ID) + "/change"
	in := store.PlanChange{From: b.PackageID, Target: target, Days: 30}
	router := a.Router()
	post := func(token string, want int) store.ChangePreview {
		t.Helper()
		body, err := json.Marshal(in)
		if err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequest("POST", path, bytes.NewReader(body))
		r.Header.Set("Authorization", "Bearer "+token)
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("want %d got %d %s", want, w.Code, w.Body.String())
		}
		var result struct{ Data store.ChangePreview }
		if err = json.Unmarshal(w.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		return result.Data
	}
	post(user, 403)
	p := post(admin, 200)
	if p.Applied || p.Revision == "" || p.Remaining != 200<<30 {
		t.Fatal(p)
	}
	before := getSubFormat(t, a, "base64")
	if !strings.Contains(before, "198.51.100.9") || strings.Contains(before, "198.51.100.11") {
		t.Fatal("preview changed subscription")
	}
	in.Revision = p.Revision
	if !post(admin, 200).Applied {
		t.Fatal("not applied")
	}
	after := getSubFormat(t, a, "base64")
	if strings.Contains(after, "198.51.100.9") || strings.Contains(after, "香港") || !strings.Contains(after, "198.51.100.11") {
		t.Fatal("stale subscription after change")
	}
	post(admin, 409)
}
