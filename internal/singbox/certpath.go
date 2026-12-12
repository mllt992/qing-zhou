package singbox

import (
	"encoding/json"
	"strings"
)

// PathCertInbound is an inbound whose TLS block points at certificate files
// instead of inline PEM. A backup restored onto another machine still carries
// the old paths; sing-box then refuses to start.
type PathCertInbound struct {
	Tag      string
	CertPath string
	KeyPath  string
}

// PathCertInbounds lists inbounds that will not start unless those files load.
// Profiles that already carry inline certificate and key are skipped: the
// generator drops stale paths for managed certificates before this runs.
func PathCertInbounds(cfg []byte) []PathCertInbound {
	var doc map[string]any
	if err := json.Unmarshal(cfg, &doc); err != nil {
		return nil
	}
	raw, _ := doc["inbounds"].([]any)
	var out []PathCertInbound
	for _, item := range raw {
		ib, _ := item.(map[string]any)
		if ib == nil {
			continue
		}
		tls, _ := ib["tls"].(map[string]any)
		if tls == nil {
			continue
		}
		certPath := strings.TrimSpace(strField(tls, "certificate_path"))
		keyPath := strings.TrimSpace(strField(tls, "key_path"))
		if certPath == "" && keyPath == "" {
			continue
		}
		if strings.TrimSpace(strField(tls, "certificate")) != "" && strings.TrimSpace(strField(tls, "key")) != "" {
			continue
		}
		tag := strings.TrimSpace(strField(ib, "tag"))
		out = append(out, PathCertInbound{Tag: tag, CertPath: certPath, KeyPath: keyPath})
	}
	return out
}

func strField(m map[string]any, key string) string {
	s, _ := m[key].(string)
	return s
}
