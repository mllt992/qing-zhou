package sbver

import "testing"

// #87: the Trojan handshake capability is an exact, independent marker.
func TestTrojanHandshakeCapabilityUsesExactMarker(t *testing.T) {
	for _, version := range []string{"", "1.14.2", "1.14.3", "1.14.4", "1.14.5", "1.14.8", "1.14.10", "2.0.0", VisionFramingFixVersion, TransportReadBufferFixVersion,
		TrojanHandshakeFixVersion + "-extra", PreviousReleaseVersion + "-extra", Release1145Version + "-extra", Release1144Version + "-extra", TransportReadBufferFixVersion + "-trojan.00000000",
		"1.14.3+qz-vmess.9b95ab8c9478-transport.07512b10-trojan.b85be9da"} {
		info := Parse("sing-box version " + version + "\nTags: with_v2ray_api\nRevision: " + TrojanHandshakeFixVersion)
		if info.HasTrojanHandshakeFix || HasTrojanHandshakeFix(version) {
			t.Fatalf("%q must not prove the Trojan handshake fix", version)
		}
	}
	info := Parse("sing-box version " + TrojanHandshakeFixVersion + "\nTags: with_v2ray_api")
	if info.Version != TrojanHandshakeFixVersion || !info.HasTrojanHandshakeFix || !info.HasTransportReadBufferFix || !info.HasVisionFramingFix || !info.HasV2RayAPI {
		t.Fatalf("current core marker must carry all reviewed fixes: %+v", info)
	}
	legacy := Parse("sing-box version " + LegacyTrojanHandshakeFixVersion + "\nTags: with_v2ray_api")
	if legacy.Version != LegacyTrojanHandshakeFixVersion || !legacy.HasTrojanHandshakeFix || !legacy.HasTransportReadBufferFix || !legacy.HasVisionFramingFix {
		t.Fatalf("legacy 1.14.2 trojan marker must still prove all reviewed fixes: %+v", legacy)
	}
	previous := Parse("sing-box version " + PreviousReleaseVersion + "\nTags: with_v2ray_api")
	if previous.Version != PreviousReleaseVersion || !previous.HasTrojanHandshakeFix || !previous.HasTransportReadBufferFix || !previous.HasVisionFramingFix {
		t.Fatalf("previous 1.14.8 release marker must still prove all reviewed fixes: %+v", previous)
	}
	retained1145 := Parse("sing-box version " + Release1145Version + "\nTags: with_v2ray_api")
	if retained1145.Version != Release1145Version || !retained1145.HasTrojanHandshakeFix || !retained1145.HasTransportReadBufferFix || !retained1145.HasVisionFramingFix {
		t.Fatalf("1.14.5 release marker must still prove all reviewed fixes: %+v", retained1145)
	}
	retained := Parse("sing-box version " + Release1144Version + "\nTags: with_v2ray_api")
	if retained.Version != Release1144Version || !retained.HasTrojanHandshakeFix || !retained.HasTransportReadBufferFix || !retained.HasVisionFramingFix {
		t.Fatalf("1.14.4 release marker must still prove all reviewed fixes: %+v", retained)
	}
	if Compare(TrojanHandshakeFixVersion, "1.14.10") != 0 {
		t.Fatal("current build marker must compare as 1.14.10, ignoring the +qz suffix")
	}
	if Compare(PreviousReleaseVersion, "1.14.8") != 0 {
		t.Fatal("previous build marker must still compare as 1.14.8")
	}
	if Compare(Release1145Version, "1.14.5") != 0 {
		t.Fatal("1.14.5 build marker must still compare as 1.14.5")
	}
	if Compare(Release1144Version, "1.14.4") != 0 {
		t.Fatal("1.14.4 build marker must still compare as 1.14.4")
	}
	if Compare(LegacyTrojanHandshakeFixVersion, "1.14.2") != 0 {
		t.Fatal("legacy build marker must still compare as 1.14.2")
	}
}
