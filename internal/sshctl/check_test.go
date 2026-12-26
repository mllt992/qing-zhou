package sshctl

import (
	"context"
	"strings"
	"testing"
	"time"
)

func TestRemoteCheckRejectsWithoutEchoOrRestart(t *testing.T) {
	node := newFakeNode()
	host, port := startApplyTestSSHServerWithInput(t, node.handleWithInput)
	cfg := ServerConfig{ID: 1, Host: host, Port: port, SSHUser: "root", SSHPassword: "fixture", ConfigPath: "/etc/sing-box/config.json", SystemdUnit: "sing-box"}
	m := New(WithTimeout(2 * time.Second))
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	previous := []byte(`{"inbounds":[]}`)
	if _, err := m.ApplyConfig(ctx, &cfg, previous); err != nil {
		t.Fatal(err)
	}
	changed, err := m.ApplyConfig(ctx, &cfg, []byte("{"))
	if changed || err == nil || !strings.Contains(err.Error(), "sing-box check") || strings.Contains(err.Error(), "invalid config") {
		t.Fatalf("changed=%v err=%v", changed, err)
	}
	if node.restartCount() != 1 || node.file(cfg.ConfigPath) != string(remoteBytes(previous)) {
		t.Fatal("rejected configuration changed live service")
	}
}
