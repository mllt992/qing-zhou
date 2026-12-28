package sshctl

import (
	"context"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"path"
	"strings"
	"time"

	"golang.org/x/crypto/ssh"

	"qingzhou/internal/sbproc"
)

type configSnapshot struct{ file, hash string }

// filterRestoredListeners adapts candidate verification targets to the config
// actually restored on disk. When a candidate added an inbound, changed a port
// or listen address, or rotated a TLS certificate, verifying the candidate's
// new listener/leaf against the old config would always fail.
func filterRestoredListeners(restoredJSON []byte, candidates []ManagedListener) []ManagedListener {
	if len(candidates) == 0 || len(restoredJSON) == 0 {
		return candidates
	}
	var parsed struct {
		Inbounds []struct {
			Type   string `json:"type"`
			Listen string `json:"listen"`
			Port   int    `json:"listen_port"`
			TLS    struct {
				Enabled     bool `json:"enabled"`
				Certificate any  `json:"certificate"`
				Reality     struct {
					Enabled bool `json:"enabled"`
				} `json:"reality"`
			} `json:"tls"`
		} `json:"inbounds"`
	}
	if err := json.Unmarshal(restoredJSON, &parsed); err != nil || parsed.Inbounds == nil {
		// Non-sing-box test fixture (e.g. {"version":1}) — preserve legacy targets.
		return candidates
	}
	type listenerKey struct {
		kind   string
		listen string
		port   int
	}
	parseLeaf := func(raw any) *x509.Certificate {
		var data string
		switch v := raw.(type) {
		case string:
			data = v
		case []any:
			for _, line := range v {
				if s, ok := line.(string); ok {
					data += s + "\n"
				}
			}
		}
		if data == "" {
			return nil
		}
		block, _ := pem.Decode([]byte(data))
		if block == nil || block.Type != "CERTIFICATE" {
			return nil
		}
		leaf, err := x509.ParseCertificate(block.Bytes)
		if err != nil {
			return nil
		}
		return leaf
	}
	byKey := make(map[listenerKey]struct {
		tlsEnabled bool
		reality    bool
		leaf       *x509.Certificate
	}, len(parsed.Inbounds))
	for _, ib := range parsed.Inbounds {
		if ib.Port < 1 || ib.Port > 65535 {
			continue
		}
		byKey[listenerKey{ib.Type, ib.Listen, ib.Port}] = struct {
			tlsEnabled bool
			reality    bool
			leaf       *x509.Certificate
		}{
			tlsEnabled: ib.TLS.Enabled,
			reality:    ib.TLS.Reality.Enabled,
			leaf:       parseLeaf(ib.TLS.Certificate),
		}
	}
	var out []ManagedListener
	for _, c := range candidates {
		kind := c.Kind
		if kind == "reality-listener" {
			// Cannot uniquely match type without original protocol; match by listen+port.
			found := false
			for k, v := range byKey {
				if k.listen == c.Listen && k.port == c.Port && v.reality {
					found = true
					break
				}
			}
			if found {
				out = append(out, c)
			}
			continue
		}
		old, ok := byKey[listenerKey{kind, c.Listen, c.Port}]
		if !ok {
			continue
		}
		target := c
		if c.TLS {
			if !old.tlsEnabled || old.reality {
				continue
			}
			if old.leaf != nil {
				target.Leaf = old.leaf
			} else if c.Leaf != nil {
				// Old config did not inline this cert; do not pin candidate's new leaf.
				target.Leaf = nil
			}
		}
		out = append(out, target)
	}
	return out
}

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
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Second)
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
	targets := cfg.BusinessListeners
	if len(targets) > 0 {
		if restoredRaw, readErr := m.runElevated(ctx, client, cfg, "cat "+file+" 2>/dev/null"); readErr == nil && strings.TrimSpace(restoredRaw) != "" {
			targets = filterRestoredListeners([]byte(restoredRaw), targets)
		}
	}
	// Only re-verify listeners that actually exist in the restored config.
	// When no candidate listener existed previously (e.g. a brand-new inbound),
	// systemd active verification above confirms the previous config is running.
	if len(targets) > 0 {
		if err := verifyListeners(ctx, targets, client.DialContext); err != nil {
			return fmt.Errorf("%w；已恢复原配置，但当前登记入站未通过回退复验: %v", cause, err)
		}
	}
	m.mu.Lock()
	delete(m.restartPending, cfg.ID)
	m.mu.Unlock()
	return &sbproc.ConfigApplyError{Cause: cause, Restored: true}
}
