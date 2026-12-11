package themes

import (
	"strings"
	"testing"
)

func TestCapabilityGate(t *testing.T) {
	old := Manifest{
		ManifestVersion: 1, ID: "old-theme", Name: "旧主题", Version: "1.0.0",
		APIContract: SupportedAPIContract, Entry: "index.html",
		Pages: []string{"public", "user", "admin"},
	}
	if err := ValidateManifest(&old); err != nil {
		t.Fatal(err)
	}
	compat := EvaluateCompat(nil, nil, "")
	if compat.RoutingRules != "missing" || compat.Blocked || len(compat.Warnings) == 0 {
		t.Fatalf("old theme %+v", compat)
	}

	adapted := old
	adapted.ID = "adapted-theme"
	adapted.Capabilities = map[string]int{"routing_rules": 1}
	if err := ValidateManifest(&adapted); err != nil {
		t.Fatal(err)
	}
	okCompat := EvaluateCompat(adapted.Capabilities, nil, "")
	if okCompat.RoutingRules != "ok" || okCompat.Blocked {
		t.Fatalf("adapted %+v", okCompat)
	}

	needy := old
	needy.ID = "needy-theme"
	needy.RequiresCapabilities = map[string]int{"routing_rules": PanelCapabilities["routing_rules"] + 1}
	err := ValidateManifest(&needy)
	if err == nil || !strings.Contains(err.Error(), "routing_rules") || !strings.Contains(err.Error(), "请先升级轻舟") {
		t.Fatalf("expected Chinese rejection, got %v", err)
	}
	unknown := old
	unknown.ID = "unknown-theme"
	unknown.RequiresCapabilities = map[string]int{"time_travel": 1}
	if err := ValidateManifest(&unknown); err == nil || !strings.Contains(err.Error(), "不提供") {
		t.Fatalf("unknown capability: %v", err)
	}
}
