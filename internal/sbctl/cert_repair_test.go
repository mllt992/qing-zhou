package sbctl

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"qingzhou/internal/singbox"
	"qingzhou/internal/store"
)

func TestRestoredCertPathsQuarantineAndRebuild(t *testing.T) {
	dir := t.TempDir()
	source, err := store.Open(filepath.Join(dir, "source.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer source.Close()
	if err = source.Migrate(); err != nil {
		t.Fatal(err)
	}
	source.SetSecretKey([]byte("restore-test-secret"))
	cert, key, err := singbox.GenerateSelfSignedCert("test.invalid", 7)
	if err != nil {
		t.Fatal(err)
	}
	crt := filepath.Join(dir, "cert.pem")
	priv := filepath.Join(dir, "cert.key")
	if err = os.WriteFile(crt, []byte(cert), 0600); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(priv, []byte(key), 0600); err != nil {
		t.Fatal(err)
	}
	for i, path := range []string{crt, filepath.Join(dir, "missing.pem"), dir} {
		tag := []string{"valid", "missing", "directory"}[i]
		block, _ := json.Marshal(map[string]any{"enabled": true, "server_name": "test.invalid", "certificate_path": path, "key_path": priv})
		id, err := source.SaveSbTls(&store.SbTls{Name: tag, Mode: "tls", ServerJSON: string(block), ClientJSON: "{}"})
		if err != nil {
			t.Fatal(err)
		}
		if _, err = source.SaveSbInbound(&store.SbInbound{Type: "trojan", Tag: tag, Listen: "127.0.0.1", ListenPort: 10440 + i, Options: "{}", Enabled: true, TlsID: id}); err != nil {
			t.Fatal(err)
		}
	}
	restored := filepath.Join(dir, "restored.db")
	if err := source.BackupTo(restored); err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(restored)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if err = st.Migrate(); err != nil {
		t.Fatal(err)
	}
	st.SetSecretKey([]byte("restore-test-secret"))
	c := New(st, &countingApplier{}, nil, singbox.DefaultBaseConfig, "")
	rebuild := func() ([]byte, error) { return st.BuildSingboxConfig(singbox.DefaultBaseConfig, "", nil) }
	cfg, err := rebuild()
	if err != nil || len(singbox.PathCertInbounds(cfg)) != 3 {
		t.Fatalf("restored config did not contain the three paths: %v", err)
	}
	next, note, err := c.stabilizeCertPaths(0, nil, cfg, rebuild)
	if err != nil || !strings.Contains(note, "missing") || !strings.Contains(note, "directory") || strings.Contains(note, priv) {
		t.Fatalf("notice %q %v", note, err)
	}
	refs := singbox.PathCertInbounds(next)
	if len(refs) != 1 || refs[0].Tag != "valid" {
		t.Fatalf("unexpected retained references: %v", refs)
	}
	repairs, err := st.InboundRepairNotes()
	if err != nil || len(repairs) != 2 {
		t.Fatal(repairs, err)
	}
	if bin := os.Getenv("QZ_SINGBOX_TEST_BIN"); bin != "" {
		path := filepath.Join(dir, "repaired.json")
		if err := os.WriteFile(path, next, 0600); err != nil {
			t.Fatal(err)
		}
		if output, err := exec.Command(bin, "check", "-c", path).CombinedOutput(); err != nil {
			t.Fatalf("repaired config: %v %s", err, output)
		}
	}
	stable, err := rebuild()
	if err != nil || !bytes.Equal(next, stable) {
		t.Fatal("rebuild was not stable", err)
	}
}

func TestLocalCertificateExpiryHasInboundDiagnostic(t *testing.T) {
	dir := t.TempDir()
	st, err := store.Open(filepath.Join(dir, "probe.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	id, err := st.SaveSbInbound(&store.SbInbound{Tag: "local-cert", Type: "trojan", Listen: "127.0.0.1", ListenPort: 10441, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	cert, _, err := singbox.GenerateSelfSignedCert("fixture.invalid", 1)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "protected.crt")
	if err := os.WriteFile(path, []byte(cert), 0600); err != nil {
		t.Fatal(err)
	}
	c := New(st, &countingApplier{}, nil, singbox.DefaultBaseConfig, "")
	refs := []singbox.PathCertInbound{{Tag: "local-cert", CertPath: path}}
	boundary := singbox.ParseLeafCert(cert).NotAfter
	if got := c.certPathNotices(0, refs, nil, true, boundary.Add(-time.Second)); got != "" {
		t.Fatal(got)
	}
	got := c.certPathNotices(0, refs, nil, true, boundary)
	if !strings.Contains(got, "入站 #1") || !strings.Contains(got, "已过期") || !strings.Contains(got, "单独停用") || strings.Contains(got, path) {
		t.Fatal(got)
	}
	if got := c.certPathNotices(0, refs, nil, false, boundary); got != "" {
		t.Fatal("read remote path locally", got)
	}
	if ib, err := st.GetSbInbound(id); err != nil || !ib.Enabled {
		t.Fatal("unnecessarily disabled a renewable listener", err)
	}
}
