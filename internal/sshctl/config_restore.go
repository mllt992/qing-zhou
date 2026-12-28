package sshctl

import (
	"context"
	"fmt"
	"path"
	"strings"
	"time"

	"golang.org/x/crypto/ssh"

	"qingzhou/internal/sbproc"
)

type configSnapshot struct{ file, hash string }

func (m *RemoteManager) snapshotConfig(ctx context.Context, client *ssh.Client, cfg *ServerConfig) (configSnapshot, error) {
	cfgPath := shellQuote(cfg.ConfigPath)
	name := path.Join(path.Dir(cfg.ConfigPath), ".qz-prev.XXXXXXXXXX")
	script := "set -eu; umask 077; if [ ! -e " + cfgPath + " ]; then echo absent; exit; fi; " +
		"test -f " + cfgPath + "; backup=$(mktemp " + shellQuote(name) + "); " +
		"trap 'rm -f -- \"$backup\"' EXIT; cp -p -- " + cfgPath + " \"$backup\"; " +
		"hash=$(sha256sum -- \"$backup\"); printf '%s %s\\n' \"${hash%% *}\" \"$backup\"; trap - EXIT # qz-snapshot-config"
	out, err := m.runElevated(ctx, client, cfg, "sh -c "+shellQuote(script))
	if err != nil {
		return configSnapshot{}, err
	}
	if strings.TrimSpace(out) == "absent" {
		return configSnapshot{}, nil
	}
	fields := strings.SplitN(strings.TrimSpace(out), " ", 2)
	if len(fields) != 2 || !validConfigDigest(fields[0]) ||
		path.Dir(fields[1]) != path.Dir(name) || !strings.HasPrefix(path.Base(fields[1]), ".qz-prev.") ||
		len(path.Base(fields[1])) != len(path.Base(name)) || strings.ContainsAny(fields[1], "\r\n") {
		return configSnapshot{}, fmt.Errorf("无法确认远端备份状态")
	}
	return configSnapshot{file: fields[1], hash: fields[0]}, nil
}

func validConfigDigest(s string) bool {
	return len(s) == 64 && strings.Trim(s, "0123456789abcdef") == ""
}

func (m *RemoteManager) removeConfigSnapshot(client *ssh.Client, cfg *ServerConfig, backup configSnapshot) {
	if backup.file == "" {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, _ = m.runElevated(ctx, client, cfg, "rm -f -- "+shellQuote(backup.file))
}

func (m *RemoteManager) rollbackConfig(_ context.Context, client *ssh.Client, cfg *ServerConfig, backup configSnapshot, desired []byte, cause error, restart bool) error {
	ctx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
	defer cancel()
	file := shellQuote(cfg.ConfigPath)
	cand := configHash(remoteBytes(desired))
	// Do not overwrite a third party's newer configuration or discard recovery
	// evidence when the SSH connection failed after the first rename.
	script := "set -eu; now=absent; if [ -e " + file + " ]; then digest=$(sha256sum -- " + file + "); now=${digest%% *}; fi; "
	if backup.file == "" {
		script += "if [ \"$now\" = absent ]; then echo untouched; exit; fi; " +
			"test \"$now\" = " + shellQuote(cand) + "; rm -f -- " + file + "; echo withdrawn"
	} else {
		script += "if [ \"$now\" = " + shellQuote(backup.hash) + " ]; then echo unchanged; exit; fi; " +
			"test \"$now\" = " + shellQuote(cand) + "; prev=$(sha256sum -- " + shellQuote(backup.file) + "); " +
			"test \"${prev%% *}\" = " + shellQuote(backup.hash) + "; mv -f -- " + shellQuote(backup.file) + " " + file + "; " +
			"digest=$(sha256sum -- " + file + "); test \"${digest%% *}\" = " + shellQuote(backup.hash) + "; echo restored"
	}
	out, err := m.runElevated(ctx, client, cfg, "sh -c "+shellQuote(script+" # qz-rollback-config"))
	if err != nil {
		return fmt.Errorf("%w；不能确认远端是否恢复，保留回退副本 %s：%v", cause, backup.file, err)
	}
	switch strings.TrimSpace(out) {
	case "untouched":
		return fmt.Errorf("%w；未发现新配置，且无原配置可恢复", cause)
	case "withdrawn":
		return fmt.Errorf("%w；已撤回新配置，但无原配置可恢复", cause)
	case "unchanged":
		m.removeConfigSnapshot(client, cfg, backup)
		if !restart {
			return fmt.Errorf("%w；原配置仍在，未请求重启", cause)
		}
	case "restored":
		if !restart {
			return fmt.Errorf("%w；原配置已恢复，未请求重启", cause)
		}
	default:
		return fmt.Errorf("%w；恢复结果未确认，保留回退副本 %s", cause, backup.file)
	}
	if err := m.restartService(ctx, client, cfg); err != nil {
		return fmt.Errorf("%w；已恢复原配置，但不能确认服务已恢复：%v", cause, err)
	}
	// A previous configuration may expose a different set of listeners.
	// Never certify it from systemd alone or dial an unregistered old port.
	if err := verifyListeners(ctx, cfg.BusinessListeners, client.DialContext); err != nil {
		return fmt.Errorf("%w；已恢复原配置，但当前登记入站未通过回退复验: %v", cause, err)
	}
	return &sbproc.ConfigApplyError{Cause: cause, Restored: true}
}
