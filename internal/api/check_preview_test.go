package api

import (
	"context"
	"strings"
	"testing"
)

func TestPreviewBindings(t *testing.T) {
	const first = `{"tag":"a","type":"vless","listen":"127.0.0.1","listen_port":443}`
	for _, tc := range []struct {
		name, other string
		conflict    bool
	}{
		{"udp", `{"type":"hysteria2","listen_port":443}`, false},
		{"quic", `{"type":"vmess","transport":{"type":"quic"},"listen_port":443}`, false},
		{"ss udp", `{"type":"shadowsocks","network":["udp"],"listen_port":443}`, false},
		{"other address", `{"type":"trojan","listen":"127.0.0.2","listen_port":443}`, false},
		{"both", `{"tag":"b","type":"shadowsocks","listen_port":443}`, true},
		{"wildcard", `{"tag":"b","type":"trojan","listen":"::","listen_port":443}`, true},
		{"nonadjacent", `{"type":"tuic","listen_port":443},{"tag":"b","type":"vless","listen_port":443}`, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := checkPreview(context.Background(), 42, []byte(`{"inbounds":[`+first+","+tc.other+"]}"), "")
			warnings := got["warnings"].([]string)
			if got["ok"] != !tc.conflict || got["stage"] != "no-binary" || got["server_id"] != int64(42) || (len(warnings) > 0) != tc.conflict {
				t.Fatalf("%v", got)
			}
			if tc.conflict && (!strings.Contains(warnings[0], "443") || !strings.Contains(warnings[0], "a、b")) {
				t.Fatal(warnings)
			}
		})
	}
}
