package assets

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

const managedHarness = `
set -euo pipefail
source "$1"
cd "$2"
FIXTURE_DIR=$PWD
BIN="$PWD/sing-box"
CONF="$PWD/config.json"
UNIT=sing-box.service
export CASE="$3"
printf 'known-good config\n' >"$CONF"
cat >"$BIN" <<'OLD'
#!/usr/bin/env bash
if [ "$1" = version ]; then
  if [ "$CASE" = downgrade ]; then echo 'sing-box version 1.14.11+qz-fixture'; else echo 'sing-box version 1.14.8+qz-fixture'; fi
  exit
fi
[ "$1" = check ]
OLD
chmod 755 "$BIN"
cp "$BIN" old.before
cat >candidate.fixture <<'NEW'
#!/usr/bin/env bash
if [ "$1" = version ]; then
  if [ "$CASE" = wrong-version ]; then echo 'sing-box version 1.14.9+qz-old'
  else echo 'sing-box version 1.14.10+qz-trojan.fixture'; fi
  [ "$CASE" = missing-plugin ] || echo 'Tags: with_quic,with_v2ray_api'
  exit 0
fi
[ "$1" = check ] && [ "$CASE" != incompatible-config ]
NEW
id() { echo 0; }
uname() { [ "$1" = -s ] && echo Linux || echo x86_64; }
sleep() { :; }
qz_unit_supported() { [ "$CASE" != custom-unit ]; }
qz_running_pid() {
  if [ ! -f "$FIXTURE_DIR/restarted" ]; then echo 100
  elif [ "$CASE" = startup-failure ] && ! cmp -s "$BIN" "$FIXTURE_DIR/old.before"; then return 1
  elif cmp -s "$BIN" "$FIXTURE_DIR/old.before"; then echo 300
  else echo 200; fi
}
systemctl() {
  [ "$2" = "$UNIT" ] || exit 98
  if [ "$1" = reset-failed ]; then echo reset-failed >>"$FIXTURE_DIR/calls"; return; fi
  [ "$1" = restart ] || exit 98
  echo restart >>"$FIXTURE_DIR/calls"
  touch "$FIXTURE_DIR/restarted"
}
timeout() { shift 2; "$@"; }
curl() {
  local a url='' dest=''
  for a; do
    if [[ $a == https:* ]]; then url="$a"; fi
    dest="$a"
  done
  printf '%s\n' "$url" >>"$FIXTURE_DIR/calls"
  case "$url" in
    https://github.com/mllt992/qing-zhou/releases/download/v0.5.10/SHA256SUMS.txt)
      if [ "$CASE" = download-failure ]; then return 22; fi
      if [ "$CASE" = wrong-digest ]; then printf '%064d  sing-box-linux-amd64\n' 0 >"$dest"
      else sha256sum "$FIXTURE_DIR/candidate.fixture" | awk '{print $1 "  sing-box-linux-amd64"}' >"$dest"; fi;;
    https://github.com/mllt992/qing-zhou/releases/download/v0.5.10/sing-box-linux-amd64) cp "$FIXTURE_DIR/candidate.fixture" "$dest";;
    *) exit 99;;
  esac
}
qz_upgrade_main v0.5.10 1.14.10+qz-trojan.fixture
`

func TestManagedSingBoxStagesAndRestoresWithoutChangingConfig(t *testing.T) {
	if _, err := exec.LookPath("bash"); err != nil {
		t.Skip("bash required")
	}
	for _, tc := range []struct {
		name     string
		restarts int
		want     string
	}{
		{"success", 1, "已确认托管内核"},
		{"wrong-digest", 0, "校验和不匹配"},
		{"downgrade", 0, "目标会降级"},
		{"wrong-version", 0, "内核标记或流量统计插件不符"},
		{"missing-plugin", 0, "内核标记或流量统计插件不符"},
		{"incompatible-config", 0, "未通过现有配置检查"},
		{"download-failure", 0, "校验清单不可用"},
		{"custom-unit", 0, "仅升级已处于运行状态"},
		{"startup-failure", 2, "已恢复原二进制"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			script := filepath.Join(dir, "managed.sh")
			if err := os.WriteFile(script, []byte(ManagedUpgradeScript()), 0600); err != nil {
				t.Fatal(err)
			}
			cmd := exec.Command("bash", "-c", managedHarness, "fixture", script, dir, tc.name)
			out, err := cmd.CombinedOutput()
			if (err == nil) != (tc.name == "success") || !strings.Contains(string(out), tc.want) {
				t.Fatalf("err=%v output=%s", err, out)
			}
			b, _ := os.ReadFile(filepath.Join(dir, "sing-box"))
			old, _ := os.ReadFile(filepath.Join(dir, "old.before"))
			conf, _ := os.ReadFile(filepath.Join(dir, "config.json"))
			calls, _ := os.ReadFile(filepath.Join(dir, "calls"))
			if (string(b) != string(old)) != (tc.name == "success") || string(conf) != "known-good config\n" ||
				strings.Count(string(calls), "restart\n") != tc.restarts ||
				strings.Contains(string(calls), "reset-failed\n") != (tc.name == "startup-failure") {
				t.Fatalf("binary/config/restart invariant violated: %q", calls)
			}
		})
	}
}
