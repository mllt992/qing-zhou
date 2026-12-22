package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"testing"

	"qingzhou/internal/store"
)

func TestAdminUserGroupPackageEdit(t *testing.T) {
	a, st := newUserEditAPI(t)
	admin, err := st.CreateUser(store.NewUser{Username: "group-package-admin", PasswordHash: "h", Role: "admin"})
	if err != nil {
		t.Fatal(err)
	}
	member, err := st.CreateUser(store.NewUser{Username: "group-package-member", PasswordHash: "h", Role: "user"})
	if err != nil {
		t.Fatal(err)
	}
	group := func(name string) int64 {
		t.Helper()
		id, err := st.CreateUserGroup(store.UserGroup{Name: name})
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	groupID, other := group("旧名称"), group("其他分组")
	if err := st.SetGroupMembers(groupID, []int64{member}); err != nil {
		t.Fatal(err)
	}
	nodeGroup, err := st.CreateGroup(store.NodeGroup{Name: "节点分组"})
	if err != nil {
		t.Fatal(err)
	}
	pkg := func(name string, groups ...int64) int64 {
		t.Helper()
		id, err := st.CreatePackage(store.Package{Type: "plan", Name: name, Description: "保留", DurationDays: 30, TrafficBytes: 1 << 30, PricePoints: 123, Enabled: true})
		if err != nil {
			t.Fatal(err)
		}
		if err := st.SetPackageUserGroups(id, groups); err != nil {
			t.Fatal(err)
		}
		if err := st.SetPlanGroups(id, []int64{nodeGroup}); err != nil {
			t.Fatal(err)
		}
		return id
	}
	existing := pkg("多分组", groupID, other)
	public := pkg("公开商品")
	outside := pkg("其他分组商品", other)
	check := func(id int64, wanted ...int64) {
		t.Helper()
		actual, err := st.PackageUserGroupIDs(id)
		if err != nil || !slices.Equal(actual, wanted) {
			t.Fatalf("package %d bindings %v, want %v (%v)", id, actual, wanted, err)
		}
	}
	metadata := func(name, description string, order int64) {
		t.Helper()
		g, err := st.GetUserGroup(groupID)
		if err != nil || g == nil || g.Name != name || g.Description != description || g.SortOrder != order {
			t.Fatalf("group = %+v (%v); want %s/%s/%d", g, err, name, description, order)
		}
	}
	update := func(id int64, body map[string]any, code int) map[string]json.RawMessage {
		t.Helper()
		data, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		w := pointCodeRequest(t, a, st, admin, "admin", http.MethodPut, fmt.Sprintf("/api/admin/user-groups/%d", id), string(data))
		if w.Code != code {
			t.Fatalf("PUT %s = %d, want %d: %s", data, w.Code, code, w.Body.String())
		}
		var envelope struct{ Data map[string]json.RawMessage }
		if code == 200 {
			if err := json.Unmarshal(w.Body.Bytes(), &envelope); err != nil {
				t.Fatal(err)
			}
		}
		return envelope.Data
	}
	ids := func(list ...int64) []int64 {
		if list == nil {
			return []int64{}
		}
		return list
	}
	edit := func(desired, base, confirm []int64) map[string]any {
		return map[string]any{"name": "更新名称", "description": "更新说明", "sort_order": 17, "package_ids": desired, "expected_package_ids": base, "confirmed_access_change_ids": confirm}
	}

	if got := update(groupID, map[string]any{"name": "旧接口", "description": "旧说明", "sort_order": 7}, 200); got["package_ids"] != nil {
		t.Fatalf("legacy response changed: %+v", got)
	}
	check(existing, groupID, other)
	update(99999, edit(ids(), ids(), ids()), 404)
	update(groupID, map[string]any{"name": "缺快照", "package_ids": ids()}, 400)
	update(groupID, edit(ids(-1), ids(existing), ids()), 400)
	update(groupID, edit(ids(public, public), ids(existing), ids(public)), 400)
	update(groupID, edit(ids(99999), ids(existing), ids()), 400)
	update(groupID, edit(ids(public), ids(existing), ids()), 409)
	update(groupID, edit(ids(public), ids(existing), ids(public, existing)), 409)
	metadata("旧接口", "旧说明", 7)
	check(existing, groupID, other)
	check(public)
	check(outside, other)

	// Force a late write failure after the relation changes have been staged.
	if _, err := st.DB().Exec(`CREATE TRIGGER fixture_group_metadata_failure BEFORE UPDATE ON user_groups
		WHEN NEW.name='测试回滚' BEGIN SELECT RAISE(ABORT, 'fixture'); END`); err != nil {
		t.Fatal(err)
	}
	badMetadata := edit(ids(public), ids(existing), ids(public))
	badMetadata["name"] = "测试回滚"
	update(groupID, badMetadata, 500)
	metadata("旧接口", "旧说明", 7)
	check(existing, groupID, other)
	check(public)

	// Restrict the public product, and detach our group from a multi-group
	// product without affecting its other group's access.
	got := update(groupID, edit(ids(public), ids(existing), ids(public)), 200)
	if string(got["package_ids"]) != fmt.Sprintf("[%d]", public) {
		t.Fatalf("unexpected package_ids: %s", got["package_ids"])
	}
	metadata("更新名称", "更新说明", 17)
	check(existing, other)
	check(public, groupID)
	check(outside, other)
	packageData, err := st.GetPackage(public)
	if err != nil || packageData.Description != "保留" || packageData.PricePoints != 123 {
		t.Fatalf("other package fields: %+v (%v)", packageData, err)
	}
	nodes, err := st.PlanGroupIDs(public)
	if err != nil || !slices.Equal(nodes, ids(nodeGroup)) {
		t.Fatalf("node groups changed: %v (%v)", nodes, err)
	}
	users, err := st.ListUserGroupMembers(groupID)
	if err != nil || len(users) != 1 || users[0].ID != member {
		t.Fatalf("members changed: %v (%v)", users, err)
	}

	// Stale UI snapshot must never roll back a winner's bindings or metadata.
	conflict := edit(ids(), ids(existing), ids(public))
	conflict["name"] = "过期写入"
	update(groupID, conflict, 409)
	metadata("更新名称", "更新说明", 17)
	check(public, groupID)
	update(groupID, edit(ids(), ids(public), ids()), 409)
	check(public, groupID)

	// Another group can change the risk without changing our own snapshot.
	if err := st.SetPackageUserGroups(public, ids(groupID, other)); err != nil {
		t.Fatal(err)
	}
	update(groupID, edit(ids(), ids(public), ids(public)), 409)
	check(public, groupID, other)
	if err := st.SetPackageUserGroups(public, ids(groupID)); err != nil {
		t.Fatal(err)
	}
	got = update(groupID, edit(ids(), ids(public), ids(public)), 200)
	if string(got["package_ids"]) != "[]" {
		t.Fatalf("clear must return []: %s", got["package_ids"])
	}
	check(public)
	check(existing, other)
	check(outside, other)
	// Two editors have the same snapshot. Exactly one may change it.
	type outcome struct {
		name string
		id   int64
		err  error
	}
	start := make(chan struct{})
	results := make(chan outcome, 2)
	for index, target := range []int64{existing, outside} {
		name := fmt.Sprintf("并发编辑 %d", index)
		go func() {
			<-start
			_, _, err := st.UpdateUserGroupEdit(store.UserGroup{ID: groupID, Name: name}, &store.UserGroupPackageEdit{
				PackageIDs: ids(target), ExpectedPackageIDs: ids(),
			})
			results <- outcome{name, target, err}
		}()
	}
	close(start)
	winner, loser := <-results, <-results
	if winner.err != nil {
		winner, loser = loser, winner
	}
	if winner.err != nil || !errors.Is(loser.err, store.ErrUserGroupPackageConflict) {
		t.Fatalf("wanted one commit and one conflict, got %+v and %+v", winner, loser)
	}
	metadata(winner.name, "", 0)
	check(winner.id, groupID, other)
	check(loser.id, other)

}
