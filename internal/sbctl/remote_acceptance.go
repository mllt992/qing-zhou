package sbctl

import (
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"strings"

	"qingzhou/internal/sshctl"
	"qingzhou/internal/store"
)

type registeredInbounds interface {
	ListSbInboundsByServer(int64) ([]*store.SbInbound, error)
	GetSbTls(int64) (*store.SbTls, error)
}

type renderedListener struct {
	Tag     string `json:"tag"`
	Kind    string `json:"type"`
	Listen  string `json:"listen"`
	Port    int    `json:"listen_port"`
	Network any    `json:"network"`
	TLS     struct {
		Enabled     bool   `json:"enabled"`
		Name        string `json:"server_name"`
		Certificate any    `json:"certificate"`
		Reality     struct {
			Enabled bool `json:"enabled"`
		} `json:"reality"`
	} `json:"tls"`
}

func (r renderedListener) tcp() bool {
	switch r.Kind {
	case "socks", "mixed", "http", "vmess", "vless", "trojan", "anytls", "shadowsocks":
	default:
		return false
	}
	switch v := r.Network.(type) {
	case string:
		return v == "" || v == "tcp"
	case []any:
		for _, n := range v {
			if n == "tcp" {
				return true
			}
		}
		return false
	default:
		return v == nil
	}
}

func (r renderedListener) certificate() (*x509.Certificate, error) {
	var data string
	switch v := r.TLS.Certificate.(type) {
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
		return nil, nil
	}
	block, _ := pem.Decode([]byte(data))
	if block == nil || block.Type != "CERTIFICATE" {
		return nil, errors.New("无法读取 TLS 证书")
	}
	return x509.ParseCertificate(block.Bytes)
}

// Restrict checks to the intersection of the registered server and the exact
// candidate. Discard quarantined listeners and never target addresses provided
// solely by a base config, protocol options or a request parameter.
func registeredListeners(st registeredInbounds, serverID int64, raw []byte) ([]sshctl.ManagedListener, error) {
	return registeredListenersFor(st, serverID, raw, 0, false)
}

func registeredListenersFor(st registeredInbounds, serverID int64, raw []byte, inboundID int64, requireAll bool) ([]sshctl.ManagedListener, error) {
	var config struct {
		Inbounds []renderedListener `json:"inbounds"`
	}
	if err := json.Unmarshal(raw, &config); err != nil {
		return nil, errors.New("无法解析生成配置")
	}
	registered, err := st.ListSbInboundsByServer(serverID)
	if err != nil {
		return nil, err
	}
	byTag := make(map[string]*store.SbInbound)
	for _, ib := range registered {
		if ib.Enabled && ib.ServerID == serverID && (inboundID == 0 || ib.ID == inboundID) {
			byTag[ib.Tag] = ib
		}
	}
	var out []sshctl.ManagedListener
	for _, r := range config.Inbounds {
		ib := byTag[r.Tag]
		if ib == nil || !r.tcp() {
			continue
		}
		if ib.ListenPort != r.Port || ib.Listen != r.Listen || ib.Type != r.Kind || r.Port < 1 || r.Port > 65535 {
			return nil, fmt.Errorf("入站 %d 监听与登记信息不一致", ib.ID)
		}
		target := sshctl.ManagedListener{ID: ib.ID, Port: r.Port, Listen: r.Listen, Kind: r.Kind}
		if !target.LoopbackReachable() {
			continue
		}
		if r.TLS.Enabled {
			target.TLS = true
			target.Name = strings.TrimSpace(r.TLS.Name)
			if ib.TlsID > 0 {
				profile, err := st.GetSbTls(ib.TlsID)
				if err != nil || profile == nil || profile.DecryptFailed {
					return nil, fmt.Errorf("入站 %d 无法读取客户端 TLS 档案", ib.ID)
				}
				var client struct {
					Name string `json:"server_name"`
				}
				if json.Unmarshal([]byte(profile.ClientJSON), &client) == nil && strings.TrimSpace(client.Name) != "" {
					target.Name = strings.TrimSpace(client.Name)
				}
			}
			target.Leaf, err = r.certificate()
			if err != nil {
				return nil, fmt.Errorf("入站 %d TLS 证书解析失败", ib.ID)
			}
			if target.Name == "" && target.Leaf != nil && len(target.Leaf.DNSNames) > 0 && !strings.Contains(target.Leaf.DNSNames[0], "*") {
				target.Name = target.Leaf.DNSNames[0]
			}
			// A Reality fallback handshake is not an authenticated client
			// session. Check only its local TCP listener, never the decoy host.
			if r.TLS.Reality.Enabled {
				target.TLS = false
				target.Kind = "reality-listener"
			} else if target.Name == "" {
				return nil, fmt.Errorf("入站 %d 缺少 TLS 验证名称", ib.ID)
			}
		}
		out = append(out, target)
		delete(byTag, r.Tag)
	}
	if requireAll && len(byTag) != 0 {
		return nil, errors.New("部分已启用入站无法进行回环协议验收，请选择其他灰度服务器")
	}
	return out, nil
}
