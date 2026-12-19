package api

import (
	"context"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"qingzhou/internal/store"
)

func TestAdminPackageEditKeepsOmittedGroupBindings(t *testing.T) {
	a, st := newUserEditAPI(t)
	buyerID, err := st.CreateUserGroup(store.UserGroup{Name: "受限购买"})
	if err != nil {
		t.Fatal(err)
	}
	nodeID, err := st.CreateGroup(store.NodeGroup{Name: "订阅节点"})
	if err != nil {
		t.Fatal(err)
	}
	id, err := st.CreatePackage(store.Package{Type: "plan", Name: "套餐", DurationDays: 30, TrafficBytes: 1 << 30, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SetPlanGroups(id, []int64{nodeID}); err != nil {
		t.Fatal(err)
	}
	if err := st.SetPackageUserGroups(id, []int64{buyerID}); err != nil {
		t.Fatal(err)
	}
	update := func(body string) {
		t.Helper()
		sid := strconv.FormatInt(id, 10)
		r := httptest.NewRequest("PUT", "/api/admin/packages/"+sid, strings.NewReader(body))
		rc := chi.NewRouteContext()
		rc.URLParams.Add("id", sid)
		w := httptest.NewRecorder()
		a.handleAdminUpdatePackage(w, r.WithContext(context.WithValue(r.Context(), chi.RouteCtxKey, rc)))
		if w.Code != 200 {
			t.Fatalf("status %d: %s", w.Code, w.Body.String())
		}
	}
	update(`{"name":"新商品名称","highlights":["特点"]}`)
	buyers, err := st.PackageUserGroupIDs(id)
	if err != nil || len(buyers) != 1 || buyers[0] != buyerID {
		t.Fatalf("buyer groups after edit = %v (%v)", buyers, err)
	}
	nodes, err := st.PlanGroupIDs(id)
	if err != nil || len(nodes) != 1 || nodes[0] != nodeID {
		t.Fatalf("node groups after edit = %v (%v)", nodes, err)
	}
	update(`{"group_ids":[],"user_group_ids":[]}`)
	buyers, err = st.PackageUserGroupIDs(id)
	if err != nil || len(buyers) != 0 {
		t.Fatalf("buyer groups after explicit clear = %v (%v)", buyers, err)
	}
	nodes, err = st.PlanGroupIDs(id)
	if err != nil || len(nodes) != 0 {
		t.Fatalf("node groups after explicit clear = %v (%v)", nodes, err)
	}
}
