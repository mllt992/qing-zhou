package sbctl

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"strings"
	"time"

	"qingzhou/internal/singbox"
	"qingzhou/internal/sshctl"
	"qingzhou/internal/store"
)

// stabilizeCertPaths drops inbounds whose certificate files this machine cannot
// load, then rebuilds so the bytes we push are the bytes the next pass will
// generate. Leaving the bad path in the config makes sing-box refuse to start.
func (c *Controller) stabilizeCertPaths(serverID int64, sv *store.Server, cfg []byte, rebuild func() ([]byte, error)) ([]byte, string, error) {
	refs := singbox.PathCertInbounds(cfg)
	if len(refs) == 0 {
		return cfg, "", nil
	}
	bad, err := c.unreadableCertTags(sv, refs)
	if err != nil || len(bad) == 0 {
		return cfg, "", err
	}
	note := "证书路径在当前机器上无法加载，已停用这些入站以免 sing-box 起不来：" + strings.Join(bad, "、") + "。请修好证书文件后重新启用该入站。"
	q, ok := c.st.(interface {
		QuarantineInbounds(int64, []string, string) error
	})
	if !ok {
		return cfg, note, nil
	}
	if err := q.QuarantineInbounds(serverID, bad, note); err != nil {
		return cfg, "", err
	}
	next, err := rebuild()
	if err != nil {
		return cfg, "", err
	}
	return next, note, nil
}

func (c *Controller) unreadableCertTags(sv *store.Server, refs []singbox.PathCertInbound) ([]string, error) {
	if sv == nil || isLocalHost(sv.Host) {
		var bad []string
		for _, ref := range refs {
			if ref.Tag == "" || !certPairUnreadable(ref.CertPath, ref.KeyPath) {
				continue
			}
			bad = append(bad, ref.Tag)
		}
		return bad, nil
	}
	checker, ok := c.remoteMgr.(interface {
		UnreadableCertTags(context.Context, *sshctl.ServerConfig, []singbox.PathCertInbound) ([]string, error)
	})
	if !ok || c.remoteMgr == nil {
		return nil, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	return checker.UnreadableCertTags(ctx, SSHConfigFor(sv), refs)
}

// certPairUnreadable reports paths that are absent, empty, or not files.
// A permission error or an unparsable pair is NOT grounds to disable an
// inbound: the panel may run as a different user than sing-box and be unable
// to read files sing-box loads fine, and disabling would cut live users off.
func certPairUnreadable(certPath, keyPath string) bool {
	certPath = strings.TrimSpace(certPath)
	keyPath = strings.TrimSpace(keyPath)
	if certPath == "" || keyPath == "" {
		return true
	}
	for _, p := range []string{certPath, keyPath} {
		st, err := os.Stat(p)
		if err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				return true
			}
			continue
		}
		if !st.Mode().IsRegular() || st.Size() == 0 {
			return true
		}
	}
	return false
}
