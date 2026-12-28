package store

import (
	"crypto/x509"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"strconv"
	"strings"
	"time"

	"qingzhou/internal/singbox"
)

// LocalInboundTarget is an internal, credential-free view of a registered
// local listener. Its certificate and name are used only for TLS verification.
type LocalInboundTarget struct {
	ID      int64
	Listen  string
	Port    int
	TLS     bool
	Name    string
	Leaf    *x509.Certificate
	Skip    string
	Problem string
}

func (s *Store) LocalInboundTargets() ([]LocalInboundTarget, error) {
	enabled, err := s.GetSettingBool(ManageLocalSingbox)
	if err != nil || !enabled {
		return nil, err
	}
	inbounds, err := s.ListSbInboundsByServer(LocalNodeID)
	if err != nil {
		return nil, err
	}
	profiles, certs := map[int64]*SbTls{}, map[int64]*Cert{}
	var out []LocalInboundTarget
	for _, ib := range inbounds {
		if !ib.Enabled || ib.ServerID != LocalNodeID {
			continue
		}
		target := LocalInboundTarget{ID: ib.ID, Listen: ib.Listen, Port: ib.ListenPort}
		target.inspect(s, ib, profiles, certs)
		out = append(out, target)
	}
	return out, nil
}

func (t *LocalInboundTarget) inspect(s *Store, ib *SbInbound, profiles map[int64]*SbTls, certs map[int64]*Cert) {
	// An options document may override fields in the rendered configuration.
	// Do not accept an alternate destination via that document.
	var options map[string]any
	if ib.Options != "" && json.Unmarshal([]byte(ib.Options), &options) != nil {
		t.Skip = "入站选项无法识别"
		return
	}
	for _, key := range []string{"listen", "listen_port", "type"} {
		if _, ok := options[key]; ok {
			t.Skip = "入站存在监听或协议覆盖，需人工核对"
			return
		}
	}
	switch ib.Type {
	case "vmess", "vless", "trojan", "anytls", "mixed", "shadowsocks", "http", "socks":
	default:
		t.Skip = "该协议不支持本机 TCP 自检"
		return
	}
	if bindingFor(ib.Type, ib.Listen, ib.ListenPort, ib.Options).transports()&transportTCP == 0 {
		t.Skip = "此入站仅使用 UDP，未执行 TCP 自检"
		return
	}
	block := inlineTLSBlock(ib.Options)
	if ib.TlsID != 0 {
		var err error
		block, err = s.resolveTlsBlock(ib.TlsID, ib.Tag, profiles, certs)
		if err != nil || block == nil {
			t.Problem = "TLS 配置或引用的证书不可用，请核对绑定"
			return
		}
	}
	if block == nil {
		return
	}
	if on, ok := block["enabled"].(bool); ok && !on {
		return
	}
	if reality, ok := block["reality"].(map[string]any); ok && mapBool(reality, "enabled") {
		t.Skip = "Reality 需要专用客户端验证"
		return
	}
	t.TLS = true
	t.Name = mapStr(block, "server_name")
	if profile := profiles[ib.TlsID]; profile != nil {
		if profile.ServerID != LocalNodeID {
			t.Skip = "TLS 档案属于其他机器，需核对绑定"
			return
		}
		var client map[string]any
		if json.Unmarshal([]byte(profile.ClientJSON), &client) == nil && mapStr(client, "server_name") != "" {
			t.Name = mapStr(client, "server_name")
		}
	}
	if pem := relayCertificatePEM(block["certificate"]); pem != "" {
		t.Leaf = singbox.ParseLeafCert(pem)
	} else if path := strings.TrimSpace(mapStr(block, "certificate_path")); path != "" {
		leaf, err := singbox.ReadLocalCertificate(path)
		if err != nil {
			if errors.Is(err, fs.ErrPermission) {
				t.Skip = "面板无权读取证书，请在本机核对"
			} else {
				t.Problem = "证书文件缺失或无效，请检查文件并重新下发"
			}
			return
		}
		key := strings.TrimSpace(mapStr(block, "key_path"))
		if key == "" && relayCertificatePEM(block["key"]) == "" {
			t.Problem = "缺少私钥引用，请核对证书文件对"
			return
		}
		if key != "" {
			st, err := os.Stat(key)
			if errors.Is(err, fs.ErrNotExist) || (err == nil && (!st.Mode().IsRegular() || st.Size() == 0)) {
				t.Problem = "私钥文件不可用，请核对证书文件对"
				return
			}
		}
		t.Leaf = leaf
	} else {
		t.Skip = "缺少可核对的本地证书，请用客户端验证"
		return
	}
	t.Problem = singbox.CertificateTimeProblem(t.Leaf, time.Now())
	if t.Problem != "" {
		return
	}
	if t.Name == "" && len(t.Leaf.DNSNames) > 0 && !strings.Contains(t.Leaf.DNSNames[0], "*") {
		t.Name = t.Leaf.DNSNames[0]
	}
	if t.Name == "" && len(t.Leaf.IPAddresses) > 0 {
		t.Name = t.Leaf.IPAddresses[0].String()
	}
	if t.Name == "" {
		t.Skip = "缺少明确的 TLS 服务器名，请核对 SNI"
	}
}

// UpdateInboundHealthAlerts reconciles the last completed sample with live
// episodes. Missing IDs are either verified healthy or no longer monitored.
// An explicit empty message means unknown and keeps a prior failure open.
func (s *Store) UpdateInboundHealthAlerts(current map[int64]string, now time.Time, sink func(ServerAlert)) error {
	const prefix = "inbound_health:"
	rows, err := s.db.Query(`SELECT DISTINCT type FROM server_alerts WHERE server_id=? AND resolved=0 AND type GLOB 'inbound_health:[0-9]*'`, LocalNodeID)
	if err != nil {
		return err
	}
	defer rows.Close()
	var recovered []string
	for rows.Next() {
		var typ string
		if err := rows.Scan(&typ); err != nil {
			return err
		}
		id, err := strconv.ParseInt(strings.TrimPrefix(typ, prefix), 10, 64)
		if err != nil {
			continue
		}
		if _, unverified := current[id]; !unverified {
			recovered = append(recovered, typ)
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, typ := range recovered {
		if err := s.ResolveAlert(LocalNodeID, typ); err != nil {
			return err
		}
	}
	for id, message := range current {
		if message == "" {
			continue
		}
		event := ServerAlert{ServerID: LocalNodeID, Type: prefix + strconv.FormatInt(id, 10), Message: message, Ts: now.Unix()}
		created, err := s.InsertAlert(event)
		if err != nil {
			return err
		}
		if created && sink != nil {
			sink(event)
		}
	}
	return nil
}
