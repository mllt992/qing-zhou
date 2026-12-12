package store

import "testing"

func TestQuarantineInboundDisablesAndClearsOnEnable(t *testing.T) {
	st := newRefundStore(t)
	id, err := st.SaveSbInbound(&SbInbound{Type: "trojan", Tag: "broken-tls", Listen: "::", ListenPort: 443, Options: `{}`, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	if err := st.QuarantineInbounds(0, []string{"broken-tls"}, "证书路径无法加载"); err != nil {
		t.Fatal(err)
	}
	got, err := st.GetSbInbound(id)
	if err != nil || got == nil || got.Enabled {
		t.Fatalf("inbound still enabled: %+v %v", got, err)
	}
	notes, err := st.InboundRepairNotes()
	if err != nil || notes[id] != "证书路径无法加载" {
		t.Fatalf("notes = %v %v", notes, err)
	}
	got.Enabled = true
	if _, err := st.SaveSbInbound(got); err != nil {
		t.Fatal(err)
	}
	notes, err = st.InboundRepairNotes()
	if err != nil || notes[id] != "" {
		t.Fatalf("note survived re-enable: %v %v", notes, err)
	}
	got, _ = st.GetSbInbound(id)
	if got == nil || !got.Enabled {
		t.Fatalf("re-enable did not stick: %+v", got)
	}
}
