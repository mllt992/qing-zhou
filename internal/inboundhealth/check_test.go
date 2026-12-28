package inboundhealth

import (
	"context"
	"encoding/json"
	"encoding/pem"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"qingzhou/internal/store"
)

func TestInboundLoopback(t *testing.T) {
	for listen, want := range map[string]string{
		"localhost": "127.0.0.1", "0.0.0.0": "127.0.0.1", "::": "::1", "::1": "::1", "127.0.0.2": "127.0.0.2",
		"192.0.2.1": "", "198.51.100.2": "", "169.254.169.254": "", "internal.invalid": "", "::ffff:192.0.2.1": "",
	} {
		if got := loopback(listen); got != want {
			t.Fatalf("%q: %q", listen, got)
		}
	}
}

func TestCheckLocalEnabledAndVerifiedOnly(t *testing.T) {
	st, err := store.Open(filepath.Join(t.TempDir(), "local.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	secure := httptest.NewTLSServer(http.NotFoundHandler())
	defer secure.Close()
	plain := httptest.NewServer(http.NotFoundHandler())
	defer plain.Close()
	tlsPort := secure.Listener.Addr().(*net.TCPAddr).Port
	port := plain.Listener.Addr().(*net.TCPAddr).Port
	cert := string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: secure.Certificate().Raw}))
	options := func(name string) string {
		data, _ := json.Marshal(map[string]any{"tls": map[string]any{"enabled": true, "server_name": name, "certificate": cert}})
		return string(data)
	}
	missing := filepath.Join(t.TempDir(), "private-path.crt")
	broken, _ := json.Marshal(map[string]any{"tls": map[string]any{"enabled": true, "certificate_path": missing}})
	for _, ib := range []store.SbInbound{
		{Type: "mixed", Tag: "tcp", Listen: "0.0.0.0", ListenPort: port, Enabled: true},
		{Type: "trojan", Tag: "tls", Listen: "127.0.0.1", ListenPort: tlsPort, Enabled: true, Options: options("127.0.0.1")},
		{Type: "trojan", Tag: "wrong-sni", Listen: "127.0.0.1", ListenPort: tlsPort, Enabled: true, Options: options("other.invalid")},
		{Type: "mixed", Tag: "override", Listen: "127.0.0.1", ListenPort: port, Enabled: true, Options: `{"listen":"192.0.2.1"}`},
		{Type: "tuic", Tag: "udp", Listen: "127.0.0.1", ListenPort: port, Enabled: true},
		{Type: "vless", Tag: "reality", Listen: "127.0.0.1", ListenPort: port, Enabled: true, Options: `{"tls":{"enabled":true,"reality":{"enabled":true}}}`},
		{Type: "trojan", Tag: "broken", Listen: "127.0.0.1", ListenPort: port, Enabled: true, Options: string(broken)},
		{Type: "mixed", Tag: "outside", Listen: "example.invalid", ListenPort: port, Enabled: true},
		{Type: "mixed", Tag: "off", Listen: "127.0.0.1", ListenPort: port, Enabled: false},
		{Type: "mixed", Tag: "remote", Listen: "127.0.0.1", ListenPort: port, ServerID: 7, Enabled: true},
	} {
		if _, err := st.SaveSbInbound(&ib); err != nil {
			t.Fatal(err)
		}
	}
	if items, err := CheckLocal(context.Background(), st); err != nil || len(items) != 0 {
		t.Fatal(items, err)
	}
	if err := st.SetSettingBool(store.ManageLocalSingbox, true); err != nil {
		t.Fatal(err)
	}
	items, err := CheckLocal(context.Background(), st)
	if err != nil || len(items) != 8 {
		t.Fatal(items, err)
	}
	for i, want := range []string{OK, OK, Failed, Unknown, Unknown, Unknown, Failed, Unknown} {
		if items[i].Status != want || items[i].CheckedAt <= 0 {
			t.Fatalf("item %d: %+v want %s", i, items[i], want)
		}
	}
	raw, _ := json.Marshal(items)
	if strings.Contains(string(raw), missing) || strings.Contains(string(raw), "CERTIFICATE") || strings.Contains(string(raw), "other.invalid") {
		t.Fatal("private details in health readout")
	}
	plain.Close()
	if status, _ := check(context.Background(), store.LocalInboundTarget{Listen: "127.0.0.1", Port: port}); status != Failed {
		t.Fatal("closed listener reported healthy")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := CheckLocal(ctx, st); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}
