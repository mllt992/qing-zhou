package cli

import (
	"bytes"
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
	cur := themes.NewStateStore(st2).Load()
	if !cur.Active.IsBuiltin() {
		t.Fatalf("active theme after reset: %+v", cur.Active)
	}
	if cur.Previous.ID != "evil-theme" {
		t.Fatalf("previous should remember the theme that was active, got %+v", cur.Previous)
	}
}
