package subconv

import (
	"encoding/base64"
	"net/url"
	"testing"
)

func TestClashShadowsocksHTTPObfsExport(t *testing.T) {
	creds := base64.StdEncoding.EncodeToString([]byte("aes-128-gcm:secret"))
	link := "ss://" + creds + "@1.2.3.4:8388?plugin=" + url.QueryEscape("obfs-local;obfs=http;obfs-host=cdn.example.com") + "#ss-obfs"
	p, err := ParseLink(link)
	if err != nil {
		t.Fatalf("ParseLink: %v", err)
	}
	m := clashProxy(p, ClashOptions{})
	if m["plugin"] != "obfs" {
		t.Fatalf("plugin = %v, want obfs", m["plugin"])
	}
	opts, ok := m["plugin-opts"].(map[string]any)
	if !ok {
		t.Fatalf("plugin-opts missing or wrong type: %T", m["plugin-opts"])
	}
	if opts["mode"] != "http" || opts["host"] != "cdn.example.com" {
		t.Fatalf("plugin-opts = %#v, want mode=http host=cdn.example.com", opts)
	}
}
