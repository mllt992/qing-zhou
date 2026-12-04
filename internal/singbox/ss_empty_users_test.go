package singbox

import (
	"encoding/json"
	"testing"
)

func TestGenerateConfigSkipsShadowsocksWithNoUsers(t *testing.T) {
	ibs := []Inbound{
		{
			Type:  "shadowsocks",
			Base:  map[string]interface{}{"type": "shadowsocks", "tag": "ss-empty", "listen_port": 8388, "method": "2022-blake3-aes-128-gcm", "password": "server-psk"},
			Users: nil,
		},
		{
			Type:  "shadowsocks",
			Base:  map[string]interface{}{"type": "shadowsocks", "tag": "ss-active", "listen_port": 8389, "method": "2022-blake3-aes-128-gcm", "password": "server-psk"},
			Users: []User{{Name: "alice", Password: "pw"}},
		},
	}
	raw, err := GenerateConfig([]byte(DefaultBaseConfig), ibs, "")
	if err != nil {
		t.Fatalf("GenerateConfig: %v", err)
	}
	var doc struct {
		Inbounds []map[string]interface{} `json:"inbounds"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if len(doc.Inbounds) != 1 || doc.Inbounds[0]["tag"] != "ss-active" {
		t.Fatalf("expected only ss-active inbound, got %#v", doc.Inbounds)
	}
}
