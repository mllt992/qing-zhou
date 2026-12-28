package sbctl

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"qingzhou/internal/sshctl"
	"qingzhou/internal/store"
)

func (c *Controller) remoteDeploymentServer(ctx context.Context, id int64) (*store.Server, error) {
	if id <= 0 {
		return nil, errors.New("请选择已登记的远端服务器")
	}
	sv, err := c.st.GetServer(id)
	if err != nil || sv == nil || sv.ID != id || !sv.Enabled || isLocalHostContext(ctx, sv.Host) {
		return nil, errors.New("服务器未启用、未登记或不是远程托管")
	}
	if ctx.Err() != nil || c.remoteMgr == nil {
		return nil, errors.New("远端管理器不可用")
	}
	return sv, nil
}

// ScheduleCanary requires an idle queue and a leaf machine. The actual pass
// rechecks topology and requires an independent protocol handshake before
// dispatching any remaining machines.
func (c *Controller) ScheduleCanary(ctx context.Context, serverID int64) (SyncTicket, error) {
	if _, err := c.remoteDeploymentServer(ctx, serverID); err != nil {
		return SyncTicket{}, err
	}
	needs, err := deploymentDependencies(c.st)
	if err != nil {
		return SyncTicket{}, errors.New("无法读取链路依赖，请刷新后再试")
	}
	if len(needs[serverID]) != 0 {
		return SyncTicket{}, errors.New("该机器依赖下游，请选择无下游依赖的落地机")
	}
	c.schedMu.Lock()
	defer c.schedMu.Unlock()
	if c.schedRunning {
		return SyncTicket{}, errors.New("已有下发任务，请等待本轮完成")
	}
	c.pendingCanary = serverID
	return c.scheduleLocked(AllTarget), nil
}

type registeredListenerChecker interface {
	ReadRemoteConfigAtPath(context.Context, *sshctl.ServerConfig, string) ([]byte, error)
	CheckListeners(context.Context, *sshctl.ServerConfig) ([]sshctl.ListenerReport, error)
}

// A file read from the remote machine describes what to inspect, not which
// certificate to trust. Rebuild the trust anchor from the registered profile.
func pinRegisteredCertificate(st registeredInbounds, ib *store.SbInbound, target *sshctl.ManagedListener) error {
	if !target.TLS {
		return nil
	}
	var expected renderedListener
	var name string
	if ib.TlsID == 0 {
		if err := json.Unmarshal([]byte(ib.Options), &expected); err != nil {
			return errors.New("登记的 TLS 参数无法读取")
		}
	} else {
		profile, err := st.GetSbTls(ib.TlsID)
		if err != nil || profile == nil || profile.DecryptFailed {
			return errors.New("登记的 TLS 档案无法读取")
		}
		if profile.ServerJSON != "" && json.Unmarshal([]byte(profile.ServerJSON), &expected.TLS) != nil {
			return errors.New("登记的 TLS 档案格式无效")
		}
		var client struct {
			Name     string `json:"server_name"`
			Insecure bool   `json:"insecure"`
		}
		if json.Unmarshal([]byte(profile.ClientJSON), &client) == nil {
			name = client.Name
			target.Insecure = client.Insecure
		}
		if profile.CertID > 0 {
			certs, ok := st.(interface {
				GetCert(int64) (*store.Cert, error)
			})
			if !ok {
				return errors.New("无法核验托管证书")
			}
			cert, err := certs.GetCert(profile.CertID)
			if err != nil || cert == nil || cert.DecryptFailed {
				return errors.New("托管证书不可用")
			}
			expected.TLS.Certificate = cert.CertPEM
			if expected.TLS.Name == "" {
				expected.TLS.Name = cert.Domain
			}
		}
	}
	leaf, err := expected.certificate()
	if err != nil {
		return errors.New("登记的 TLS 证书无效")
	}
	name = selectTLSServerName(leaf, expected.TLS.Name, name)
	if name == "" {
		return errors.New("登记的 TLS 验证名称缺失")
	}
	target.Leaf = leaf
	target.Name = name
	return nil
}

func (c *Controller) CheckRegistered(ctx context.Context, serverID, inboundID int64) ([]sshctl.ListenerReport, error) {
	sv, err := c.remoteDeploymentServer(ctx, serverID)
	if err != nil {
		return nil, err
	}
	registry, registered := c.st.(registeredInbounds)
	checker, supported := c.remoteMgr.(registeredListenerChecker)
	if !registered || !supported || inboundID < 0 {
		return nil, errors.New("无法核对入站登记信息")
	}
	rows, err := registry.ListSbInboundsByServer(serverID)
	if err != nil {
		return nil, errors.New("读取登记入站失败")
	}
	var requested []int64
	byID := map[int64]*store.SbInbound{}
	for _, row := range rows {
		if row.Enabled && row.ServerID == serverID && (inboundID == 0 || inboundID == row.ID) {
			requested = append(requested, row.ID)
			byID[row.ID] = row
		}
	}
	if len(requested) == 0 {
		return nil, errors.New("该服务器没有符合条件的启用入站")
	}
	if err := c.acquireRemote(ctx); err != nil {
		return nil, errors.New("自检队列繁忙，请稍后重试")
	}
	defer c.releaseRemote()
	cfg := SSHConfigFor(sv)
	raw, err := checker.ReadRemoteConfigAtPath(ctx, cfg, serverConfigPath(sv))
	if err != nil {
		return nil, errors.New("无法读取登记服务器的配置，请检查 SSH 与配置路径")
	}
	targets, err := registeredListenersFor(registry, serverID, raw, inboundID, false)
	if err != nil {
		return nil, fmt.Errorf("无法核对已部署的监听配置: %w", err)
	}
	for _, target := range targets {
		ib := byID[target.ID]
		if ib == nil {
			continue
		}
		if ib.TlsID > 0 && !target.TLS && target.Kind != "reality-listener" {
			return nil, fmt.Errorf("入站 %d 的 TLS 配置与登记不一致", ib.ID)
		}
		if err := pinRegisteredCertificate(registry, ib, &target); err != nil {
			return nil, fmt.Errorf("入站 %d: %w", ib.ID, err)
		}
		cfg.BusinessListeners = append(cfg.BusinessListeners, target)
	}
	results := map[int64]sshctl.ListenerReport{}
	if len(cfg.BusinessListeners) > 0 {
		reports, err := checker.CheckListeners(ctx, cfg)
		if err != nil {
			return nil, errors.New("自检失败，请核对 SSH 连接与回环转发权限")
		}
		for _, r := range reports {
			results[r.InboundID] = r
		}
	}
	out := make([]sshctl.ListenerReport, 0, len(requested))
	for _, id := range requested {
		r, ok := results[id]
		if !ok {
			r = sshctl.ListenerReport{InboundID: id, Status: "unknown", Message: "未在生效配置中找到可验证的回环 TCP 监听"}
		}
		out = append(out, r)
	}
	return out, nil
}
