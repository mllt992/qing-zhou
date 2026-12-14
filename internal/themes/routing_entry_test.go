package themes

import (
	"strings"
	"testing"
)

func TestRoutingEntryInjection(t *testing.T) {
	raw := []byte(`<!DOCTYPE html><html><head><title>t</title></head><body>hi</body></html>`)
	missing := InjectRoutingEntry(raw, nil)
	if !strings.Contains(string(missing), `href="/_qz/routing"`) || !strings.Contains(string(missing), "分流规则") {
		t.Fatalf("missing theme was not given an entry: %s", missing)
	}
	if strings.Contains(string(missing), "innerHTML") {
		t.Fatal("entry script uses innerHTML")
	}
	adapted := InjectRoutingEntry(raw, map[string]int{"routing_rules": 1})
	if strings.Contains(string(adapted), "qz-routing-entry") {
		t.Fatal("adapted theme still received the fallback entry")
	}
}
