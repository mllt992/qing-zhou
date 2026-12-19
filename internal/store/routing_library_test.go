package store

import "testing"

func TestSharedRoutingLibraryVersionsAndCopies(t *testing.T) {
	st := openUnmigrated(t)
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	user := func(name string) int64 {
		id, err := st.CreateUser(NewUser{Username: name, PasswordHash: "fixture"})
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	owner, reader, clean := user("library-owner"), user("library-reader"), user("library-clean")
	rev := func(id int64) int64 {
		view, err := st.UserRouting(id)
		if err != nil {
			t.Fatal(err)
		}
		return view.Version
	}
	v1Text := "old.example\nsame.example"
	rule, ownerVersion, err := st.CreateUserRoutingRule(owner, UserRuleWrite{Version: rev(owner), Name: "私有规则", Text: &v1Text, Action: "direct"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = st.SubmitRoutingLibrary(reader, rule, 0, "盗用", ""); err == nil {
		t.Fatal("foreign rule submitted")
	}
	first, err := st.SubmitRoutingLibrary(owner, rule, 0, "公开规则", "描述")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = st.GetRoutingLibrary(reader, first, false); err == nil {
		t.Fatal("pending data leaked")
	}
	if _, _, err = st.InstallRoutingLibrary(reader, first, rev(reader), false, false); err == nil {
		t.Fatal("pending install accepted")
	}
	if err = st.ReviewRoutingLibrary(first, "approve", "作者可见"); err != nil {
		t.Fatal(err)
	}
	if err = st.ReviewRoutingLibrary(first, "approve", "不要覆盖"); err != nil {
		t.Fatal(err)
	}
	if err = st.ReviewRoutingLibrary(first, "reject", "不要改决定"); err == nil {
		t.Fatal("second decision accepted")
	}
	detail, err := st.GetRoutingLibrary(reader, first, false)
	if err != nil || detail.ReviewNote != "" || len(detail.Entries) != 2 || detail.Version != 1 {
		t.Fatalf("bad public snapshot %+v %v", detail, err)
	}
	owned, err := st.GetRoutingLibrary(owner, first, false)
	if err != nil || owned.ReviewNote != "作者可见" {
		t.Fatalf("owner note %+v %v", owned, err)
	}
	firstCopy, version, err := st.InstallRoutingLibrary(reader, first, rev(reader), false, false)
	if err != nil {
		t.Fatal(err)
	}
	disabled, err := st.GetUserRoutingRule(reader, firstCopy)
	if err != nil || disabled.Enabled || disabled.Action != "direct" {
		t.Fatalf("copy %+v %v", disabled, err)
	}
	if _, _, err = st.InstallRoutingLibrary(reader, first, version, false, false); err == nil {
		t.Fatal("duplicate installed")
	}
	cleanCopy, cleanVersion, err := st.InstallRoutingLibrary(clean, first, rev(clean), false, false)
	if err != nil {
		t.Fatal(err)
	}
	enabled := true
	cleanVersion, err = st.UpdateUserRoutingRule(clean, cleanCopy, UserRuleWrite{Version: cleanVersion, Enabled: &enabled})
	if err != nil {
		t.Fatal(err)
	}
	version, err = st.UpdateUserRoutingRule(reader, firstCopy, UserRuleWrite{Version: version, Name: "我改过"})
	if err != nil {
		t.Fatal(err)
	}
	v2Text := "same.example\nnew.example"
	if _, err = st.UpdateUserRoutingRule(owner, rule, UserRuleWrite{Version: ownerVersion, Text: &v2Text, Action: "block"}); err != nil {
		t.Fatal(err)
	}
	second, err := st.SubmitRoutingLibrary(owner, rule, first, "公开规则", "描述")
	if err != nil {
		t.Fatal(err)
	}
	catalog, err := st.ListRoutingLibrary(reader, false, false, "")
	if err != nil || len(catalog) != 1 || catalog[0].ID != first {
		t.Fatalf("unapproved revision escaped %+v %v", catalog, err)
	}
	if err = st.ReviewRoutingLibrary(second, "approve", ""); err != nil {
		t.Fatal(err)
	}
	catalog, err = st.ListRoutingLibrary(reader, false, false, "")
	if err != nil || len(catalog) != 1 || catalog[0].ID != second || catalog[0].Version != 2 || catalog[0].InstalledVersion != 1 {
		t.Fatalf("bad catalog %+v %v", catalog, err)
	}
	diff, err := st.RoutingLibraryChanges(reader, second)
	if err != nil || !diff.LocalModified || len(diff.Added) != 1 || len(diff.Removed) != 1 || len(diff.Modified) != 1 || diff.Modified[0].After.Action != "block" {
		t.Fatalf("bad diff %+v %v", diff, err)
	}
	if _, _, err = st.InstallRoutingLibrary(reader, second, version, true, false); err == nil {
		t.Fatal("overwrite local changes")
	}
	copyID, _, err := st.InstallRoutingLibrary(reader, second, version, false, true)
	if err != nil || copyID == firstCopy {
		t.Fatalf("second copy %d %v", copyID, err)
	}
	newCopy, err := st.GetUserRoutingRule(reader, copyID)
	if err != nil || newCopy.Enabled || newCopy.Action != "block" {
		t.Fatalf("bad second copy %+v %v", newCopy, err)
	}
	oldCopy, err := st.GetUserRoutingRule(reader, firstCopy)
	if err != nil || oldCopy.Name != "我改过" || oldCopy.Action != "direct" {
		t.Fatalf("local edit lost %+v %v", oldCopy, err)
	}
	if _, _, err = st.InstallRoutingLibrary(clean, second, cleanVersion-1, true, false); err == nil {
		t.Fatal("stale editor accepted")
	}
	keptID, _, err := st.InstallRoutingLibrary(clean, second, cleanVersion, true, false)
	if err != nil || keptID != cleanCopy {
		t.Fatalf("update %d %v", keptID, err)
	}
	current, err := st.GetUserRoutingRule(clean, cleanCopy)
	if err != nil || !current.Enabled || current.Action != "block" {
		t.Fatalf("bad updated copy %+v %v", current, err)
	}
}
