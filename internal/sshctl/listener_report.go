package sshctl

import "context"

type ListenerReport struct {
	InboundID int64  `json:"inbound_id"`
	Status    string `json:"status"`
	Message   string `json:"message"`
}

func (t ManagedListener) HasHandshake() bool {
	return t.TLS || t.Kind == "mixed" || t.Kind == "socks" || t.Kind == "http"
}

func (t ManagedListener) report(ctx context.Context, dial loopbackDial) ListenerReport {
	result := ListenerReport{InboundID: t.ID}
	if err := verifyListeners(ctx, []ManagedListener{t}, dial); err != nil {
		result.Status = "failed"
		result.Message = err.Error()
		return result
	}
	result.Status = "listener"
	result.Message = "TCP 监听可连接，未验证专用协议握手"
	if t.Kind == "reality-listener" {
		result.Message = "TCP 监听可连接，未执行 Reality 客户端认证"
	}
	if t.HasHandshake() {
		result.Status = "handshake"
		result.Message = "TCP 连接成功"
		if t.TLS {
			result.Message += "，TLS 握手和证书校验通过"
		}
		switch t.Kind {
		case "mixed", "socks":
			result.Message += "，SOCKS5 协商通过"
		case "http":
			result.Message += "，HTTP 服务已响应"
		}
	}
	return result
}

// CheckListeners reuses the registered machine's pinned connection. Use a
// write lease to avoid sampling the middle of a config replacement.
func (m *RemoteManager) CheckListeners(ctx context.Context, cfg *ServerConfig) ([]ListenerReport, error) {
	client, release, err := m.acquire(ctx, cfg, true)
	if err != nil {
		return nil, err
	}
	defer release()
	results := make([]ListenerReport, 0, len(cfg.BusinessListeners))
	for _, target := range cfg.BusinessListeners {
		if ctx.Err() != nil {
			results = append(results, ListenerReport{InboundID: target.ID, Status: "unknown", Message: "本次自检超时，未检查该入站"})
			continue
		}
		results = append(results, target.report(ctx, client.DialContext))
	}
	return results, nil
}
