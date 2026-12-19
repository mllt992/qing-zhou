#!/usr/bin/env bash
# Managed update only. Never writes configuration, systemd units or tunables.
set -euo pipefail

qz_error() { printf '%s\n' "$*" >&2; }
qz_version() { awk '$1=="sing-box" && $2=="version" {print $3; exit}'; }


# Compare only numeric stable bases; unknown or prerelease originals are not
# eligible for an automated replacement.
qz_not_downgrade() {
  local a=$1 b=$2 i
  local -a old target
  local base='^([0-9]{1,6})\.([0-9]{1,6})\.([0-9]{1,6})(\+[a-zA-Z0-9.-]+)?$'
  [[ $a =~ $base ]] || return 1
  old=("${BASH_REMATCH[@]:1:3}")
  [[ $b =~ $base ]] || return 1
  target=("${BASH_REMATCH[@]:1:3}")
  for i in 0 1 2; do
    if (( 10#${old[i]} < 10#${target[i]} )); then return 0; fi
    if (( 10#${old[i]} > 10#${target[i]} )); then return 1; fi
  done
  return 0
}

# These are the default managed-unit arguments. Refuse custom layouts; replacing
# the binary is unsafe if its independent restart path cannot be proved.
qz_unit_supported() {
  local field value
  for field in DropInPaths ExecCondition ExecStartPre ExecStartPost ExecStop ExecStopPost; do
    value=$(systemctl show "$UNIT" -p "$field" --value) || return 1
    [[ -z "$value" ]] || return 1
  done
  [[ $(systemctl show "$UNIT" -p FragmentPath --value) == "/etc/systemd/system/$UNIT" ]] || return 1
  [[ $(systemctl show "$UNIT" -p NeedDaemonReload --value) == no ]] || return 1
  value=$(systemctl show "$UNIT" -p WorkingDirectory --value) || return 1
  [[ -z "$value" || $value == / ]] || return 1
  value=$(systemctl show "$UNIT" -p ExecStart --value) || return 1
  [[ $value == *"path=$BIN ; argv[]=$BIN run -c $CONF ;"* ]]
}

qz_running_pid() {
  local pid
  systemctl is-active --quiet "$UNIT" || return 1
  pid=$(systemctl show "$UNIT" -p MainPID --value) || return 1
  [[ $pid =~ ^[1-9][0-9]*$ ]] && [[ "/proc/$pid/exe" -ef "$BIN" ]] || return 1
  printf '%s\n' "$pid"
}

qz_restart_existing() { timeout --kill-after=5s 45s systemctl restart "$UNIT"; }

qz_wait_stable() {
  local old=$1 pid='' last='' steady=0 i
  for ((i=0; i<12; i++)); do
    pid=$(qz_running_pid) || pid=''
    if [[ -n "$pid" && "$pid" != "$old" ]]; then
      if [[ $pid == "$last" ]]; then steady=$((steady+1)); else steady=1; fi
      [[ $steady -lt 5 ]] || return 0
    else
      steady=0
    fi
    last=$pid
    sleep 1
  done
  return 1
}

qz_cleanup_upgrade() {
  local code=$?
  trap - EXIT
  trap '' HUP INT TERM
  if [[ $swapped == 1 && $committed != 1 && ! "$stage/original" -ef "$BIN" ]]; then
    if mv -fT -- "$stage/original" "$BIN"; then
      # A restart loop can hit the unit's StartLimit; clear only that failed
      # state before trying the previous executable, never rewrite the unit.
      timeout --kill-after=3s 8s systemctl reset-failed "$UNIT" >/dev/null 2>&1 || true
      if qz_restart_existing && qz_wait_stable ''; then
        qz_error '更新未确认；已恢复原二进制且现有服务再次运行。配置及服务定义未写入。'
      else
        qz_error '更新及回滚启动失败；原二进制已恢复，但服务未确认运行。请立即在服务器核查。'
      fi
    else
      qz_error "更新失败且无法还原二进制；保留回滚文件：$stage/original"
      exit 1
    fi
    code=1
  fi
  rm -rf -- "$stage"
  exit "$code"
}

qz_upgrade_main() {
  local tag=$1 expected=$2 arch asset url contents digest before baseline oldsum now current
  [[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ && $expected =~ ^[0-9]+\.[0-9]+\.[0-9]+\+qz-[a-z0-9.-]+$ ]] || { qz_error '面板或内核版本未固定；托管更新不会回退到其他版本。'; return 1; }
  [[ $(id -u) == 0 && $(uname -s) == Linux ]] || { qz_error '只支持以 root 运行的 Linux systemd 托管节点。'; return 1; }
  case "$(uname -m)" in
    amd64|x86_64) arch=amd64;;
    arm64|aarch64) arch=arm64;;
    *) qz_error '当前机器架构没有轻舟发布内核。'; return 1;;
  esac
  # The file is intentionally left behind: unlinking an advisory lock inode
  # allows a later opener to acquire a different lock during an active update.
  exec 9>"${BIN%/*}/.qz-singbox-upgrade.lock"
  flock -n 9 || { qz_error '此机器已在进行托管内核更新。'; return 1; }
  [[ -f "$BIN" && ! -L "$BIN" && -x "$BIN" && -f "$CONF" && ! -L "$CONF" && -s "$CONF" ]] &&
    qz_unit_supported && baseline=$(qz_running_pid) ||
    { qz_error '仅升级已处于运行状态的默认托管 sing-box；自定义服务、路径或停机不自动处理。'; return 1; }
  cd /
  before=$(sha256sum -- "$CONF")
  oldsum=$(sha256sum -- "$BIN")
  current=$(timeout --kill-after=3s 10s "$BIN" version 2>/dev/null | qz_version) ||
    { qz_error '原内核版本无法确认，未替换。'; return 1; }
  qz_not_downgrade "$current" "$expected" ||
    { qz_error '原内核版本无法确认或目标会降级，未替换。'; return 1; }
  timeout --kill-after=3s 20s "$BIN" check -c "$CONF" >/dev/null 2>&1 ||
    { qz_error '原内核未通过当前配置检查，无法保证回滚。'; return 1; }

  stage=$(mktemp -d "${BIN%/*}/.qz-singbox-upgrade.XXXXXXXX")
  swapped=0
  committed=0
  trap qz_cleanup_upgrade EXIT
  trap 'exit 1' HUP INT TERM
  asset="sing-box-linux-$arch"
  url="https://github.com/mllt992/qing-zhou/releases/download/$tag"
  curl --proto '=https' --proto-redir '=https' -fsSL --max-time 35 "$url/SHA256SUMS.txt" -o "$stage/checksums" ||
    { qz_error '固定发布版本的校验清单不可用，未修改机器。'; return 1; }
  digest=$(awk -v asset="$asset" '$2==asset || $2=="*"asset { count++; sum=$1 } END {if (count==1) print sum}' "$stage/checksums")
  [[ $digest =~ ^[a-fA-F0-9]{64}$ ]] || { qz_error '发布清单没有唯一的目标架构校验和。'; return 1; }
  curl --proto '=https' --proto-redir '=https' -fsSL --max-time 180 "$url/$asset" -o "$stage/candidate" ||
    { qz_error '固定发布版本的目标内核不可用，未替换。'; return 1; }
  printf '%s  %s\n' "$digest" "$stage/candidate" | sha256sum --check --status ||
    { qz_error '内核文件校验和不匹配，未替换。'; return 1; }
  chmod 0755 "$stage/candidate"
  contents=$(timeout --kill-after=3s 10s "$stage/candidate" version 2>/dev/null) ||
    { qz_error '已下载内核无法在该机器运行，未替换。'; return 1; }
  [[ $(printf '%s\n' "$contents" | qz_version) == "$expected" ]] &&
    [[ $contents =~ (^|[[:space:],])with_v2ray_api($|[[:space:],]) ]] ||
    { qz_error '发布内核标记或流量统计插件不符，未替换。'; return 1; }
  timeout --kill-after=3s 20s "$stage/candidate" check -c "$CONF" >/dev/null 2>&1 ||
    { qz_error '新内核未通过现有配置检查，未替换；不会生成占位配置。'; return 1; }

  now=$(qz_running_pid) || now=''
  [[ "$now" == "$baseline" && $(sha256sum -- "$CONF") == "$before" && $(sha256sum -- "$BIN") == "$oldsum" ]] &&
    qz_unit_supported || { qz_error '检测到运行中服务、配置或二进制已改变，未替换。'; return 1; }
  ln -- "$BIN" "$stage/original"
  # Transfer the existing file security context, ownership and mode without
  # applying unknown file capabilities/attributes to a different binary.
  chown --reference="$BIN" "$stage/candidate"
  chmod --reference="$BIN" "$stage/candidate"
  command -v selinuxenabled >/dev/null && selinuxenabled && chcon --reference="$BIN" "$stage/candidate"
  # The rollback trap tests the flag even when interrupted between swap/restart.
  swapped=1
  mv -fT -- "$stage/candidate" "$BIN"
  qz_restart_existing && qz_wait_stable "$baseline" && [[ $(sha256sum -- "$CONF") == "$before" ]] ||
    { qz_error '新内核未确认稳定运行或配置已变化；尝试回滚。'; return 1; }
  committed=1
  printf '已确认托管内核 %s 运行；未改配置、服务定义或内核参数。\n' "$expected"
}

if [[ ${BASH_SOURCE[0]:-} == "$0" || -z ${BASH_SOURCE[0]:-} ]]; then
  BIN=/usr/local/bin/sing-box
  CONF=/etc/sing-box/config.json
  UNIT=sing-box.service
  [[ $# == 2 ]] || { qz_error '托管更新缺少固定的发布与内核版本。'; exit 1; }
  qz_upgrade_main "$1" "$2"
fi
