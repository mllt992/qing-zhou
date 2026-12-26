package sshctl

import (
	"context"
	"testing"
	"time"

	"qingzhou/internal/singbox"
)

func TestCertificatePathProbeRequiresExplicitResult(t *testing.T) {
	for _, tc := range []struct {
		name, out string
		status    uint32
		invalid   bool
	}{
		{"mixed", "ok\nbad\n", 0, false},
		{"partial failure", "ok\nbad\n", 1, true},
		{"diagnostic", "ok\npermission denied\n", 0, true},
		{"short", "bad\n", 0, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			host, port := startApplyTestSSHServer(t, func(string) (string, uint32) { return tc.out, tc.status })
			m := New(WithTimeout(3 * time.Second))
			cfg := &ServerConfig{ID: 1, Host: host, Port: port, SSHUser: "deploy", SSHPassword: "fixture"}
			refs := []singbox.PathCertInbound{{Tag: "a", CertPath: "/test/c", KeyPath: "/test/k"}, {Tag: "b", CertPath: "/test/missing", KeyPath: "/test/k"}}
			bad, err := m.UnreadableCertTags(context.Background(), cfg, refs)
			if tc.invalid {
				if err == nil || len(bad) != 0 {
					t.Fatalf("uncertain result cannot disable inbounds: %v %v", bad, err)
				}
			} else if err != nil || len(bad) != 1 || bad[0] != "b" {
				t.Fatal(bad, err)
			}
		})
	}
}
