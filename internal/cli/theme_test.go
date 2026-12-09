package cli

import (
	"bytes"
	"path/filepath"
	"strings"
	"testing"

	"qingzhou/internal/themes"
)

func TestThemeResetClearsActiveWithoutPassword(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("QZ_DB", dir+"/qingzhou.db")
	t.Setenv("QZ_SECRET_KEY", "")
	t.Setenv("QZ_ADMIN_PASS", "cli-theme-pass")

	st, _, err := openLocalStore("")
	if err != nil {
		t.Fatal(err)
	}
	raw := `{"active":{"id":"evil-theme","version":"1.0.0"},"previous":{"id":"also-theme","version":"0.9.0"}}`
	if err := st.SetSetting(themes.StateSettingKey, raw); err != nil {
		t.Fatal(err)
	}
	if err := st.Close(); err != nil {
		t.Fatal(err)
	}

	var stdout, stderr bytes.Buffer
	if code := Run([]string{"theme", "status"}, &stdout, &stderr); code != 0 {
		t.Fatalf("status exit %d: %s", code, stderr.String())
	}
	if !strings.Contains(stdout.String(), "evil-theme@1.0.0") {
		t.Fatalf("status: %s", stdout.String())
	}

	stdout.Reset()
	stderr.Reset()
	if code := Run([]string{"theme", "reset"}, &stdout, &stderr); code != 0 {
		t.Fatalf("reset exit %d: %s", code, stderr.String())
	}
	if !strings.Contains(stdout.String(), "已恢复全站默认前端为内置 Vue") {
		t.Fatalf("reset output: %s", stdout.String())
	}

	st2, _, err := openLocalStore("")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st2.Close() })
	cur, err := themes.NewStateStore(st2).Load()
	if err != nil {
		t.Fatal(err)
	}
	if !cur.Active.IsBuiltin() {
		t.Fatalf("active theme after reset: %+v", cur.Active)
	}
	if !cur.Previous.IsBuiltin() {
		t.Fatalf("emergency reset should clear the rollback target, got %+v", cur.Previous)
	}
}

func TestRunningPanelSeesThemeResetFromAnotherConnection(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("QZ_DB", filepath.Join(dir, "qingzhou.db"))
	t.Setenv("QZ_SECRET_KEY", "")
	t.Setenv("QZ_ADMIN_PASS", "cli-theme-pass")

	server, _, err := openLocalStore("")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { server.Close() })
	other, _, err := openLocalStore("")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { other.Close() })

	old := `{"active":{"id":"evil-theme","version":"1.0.0"},"previous":{"id":"also-theme","version":"0.9.0"}}`
	if err := server.SetSetting(themes.StateSettingKey, old); err != nil {
		t.Fatal(err)
	}
	if got, err := server.GetSetting(themes.StateSettingKey); err != nil || !strings.Contains(got, "evil-theme") {
		t.Fatalf("warm cache: %v %s", err, got)
	}

	if _, err := themes.NewStateStore(other).RestoreBuiltin(); err != nil {
		t.Fatal(err)
	}
	cached, err := server.GetSetting(themes.StateSettingKey)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(cached, "evil-theme") {
		t.Fatalf("in-process settings cache should stay stale, got %s", cached)
	}
	cur, err := themes.NewStateStore(server).Load()
	if err != nil {
		t.Fatal(err)
	}
	if !cur.Active.IsBuiltin() || !cur.Previous.IsBuiltin() {
		t.Fatalf("running server should observe the reset, got %+v", cur)
	}
}
