package sbctl

import (
	"context"
	"errors"
	"fmt"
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
	if err != nil {
		return cfg, "", err
	}
	note := c.certPathNotices(serverID, refs, bad, sv == nil || isLocalHost(sv.Host), time.Now())
	if len(bad) == 0 {
		return cfg, note, nil
	}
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

// Cert expiry calls for renewal, not permanent removal of an ACME-managed
// listener. Only the previously established missing-file cases are disabled.
// No local file checks are performed for remote paths.
func (c *Controller) certPathNotices(serverID int64, refs []singbox.PathCertInbound, bad []string, local bool, now time.Time) string {
	ids := map[string]int64{}
	if source, ok := c.st.(interface {
		ListSbInboundsByServer(int64) ([]*store.SbInbound, error)
	}); ok {
		rows, _ := source.ListSbInboundsByServer(serverID)
		for _, ib := range rows {
			ids[ib.Tag] = ib.ID
		}
	}
	label := func(tag string) string {
		if id := ids[tag]; id > 0 {
			return fmt.Sprintf("入站 #%d（%s）", id, tag)
		}
		return "入站 " + tag
	}
	missing := map[string]bool{}
	var notes []string
	for _, tag := range bad {
		missing[tag] = true
		notes = append(notes, label(tag)+" 证书或私钥文件缺失、为空或不可用，已单独停用。请修复文件后重新启用。")
	}
	if local {
		for _, ref := range refs {
			if missing[ref.Tag] {
				continue
			}
			leaf, err := singbox.ReadLocalCertificate(ref.CertPath)
			if err != nil {
				notes = append(notes, label(ref.Tag)+" 面板无法核验证书，请用服务账号核对文件与权限。")
				continue
			}
			if problem := singbox.CertificateTimeProblem(leaf, now); problem != "" {
				notes = append(notes, label(ref.Tag)+" "+problem+"。必要时可单独停用该入站，其余入站保持启用。")
			}
		}
	}
	return strings.Join(notes, " ")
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
