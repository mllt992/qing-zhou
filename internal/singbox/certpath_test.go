package singbox

import "testing"

func TestPathCertInboundsSkipsInlinePEM(t *testing.T) {
	cfg := []byte(`{"inbounds":[
		{"type":"trojan","tag":"inline","tls":{"enabled":true,"server_name":"a.example","certificate":"PEM","key":"KEY","certificate_path":"/old/c.pem","key_path":"/old/k.pem"}},
		{"type":"trojan","tag":"files","tls":{"enabled":true,"server_name":"b.example","certificate_path":"/etc/ssl/b.pem","key_path":"/etc/ssl/b.key"}},
		{"type":"trojan","tag":"half","tls":{"enabled":true,"certificate_path":"/etc/ssl/only.pem"}},
		{"type":"trojan","tag":"plain"}
	]}`)
	got := PathCertInbounds(cfg)
	if len(got) != 2 {
		t.Fatalf("refs = %+v, want files and half", got)
	}
	if got[0].Tag != "files" || got[0].CertPath != "/etc/ssl/b.pem" || got[0].KeyPath != "/etc/ssl/b.key" {
		t.Fatalf("files ref = %+v", got[0])
	}
	if got[1].Tag != "half" || got[1].KeyPath != "" {
		t.Fatalf("half ref = %+v", got[1])
	}
}

func TestSNILiteralStripsBracketedIPOnly(t *testing.T) {
	cases := map[string]string{
		"2001:db8::1":      "2001:db8::1",
		"[2001:db8::1]":    "2001:db8::1",
		"  [2001:db8::1] ": "2001:db8::1",
		"192.0.2.1":        "192.0.2.1",
		"[192.0.2.1]":      "192.0.2.1",
		"a.example":        "a.example",
		"[not-an-ip]":      "[not-an-ip]",
		"":                 "",
	}
	for in, want := range cases {
		if got := SNILiteral(in); got != want {
			t.Errorf("SNILiteral(%q) = %q, want %q", in, got, want)
		}
	}
}
