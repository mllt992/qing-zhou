package store

import (
	"database/sql"
	"testing"
)

func TestRelayAuthHashRekeyedWithoutDroppingActive(t *testing.T) {
	protocol := meteringProtocolCase{name: "vless", protocol: "vless"}
	f := newProtocolMeteringFixture(t, protocol, protocol)
	f.apply(t, 1)
	source := f.apply(t, 0)
	before := protocolAssertState(t, f, "active")
	oldKey := append([]byte(nil), f.st.secretKey...)
	f.st.SetSecretKey([]byte("rotated-independent-key-for-metering"))
	if err := f.st.migrationTransaction(func(tx *sql.Tx) error {
		_, err := f.st.rewrapFrom(tx, &Store{secretKey: oldKey}, false)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	after := protocolAssertState(t, f, "active")
	changed := false
	for i := range before {
		if before[i].SourceAuthHashes != after[i].SourceAuthHashes {
			changed = true
		}
		if before[i].State != "active" || after[i].State != "active" {
			t.Fatalf("state %s -> %s", before[i].State, after[i].State)
		}
	}
	if !changed {
		t.Fatal("source auth hashes were not recomputed")
	}
	if err := f.st.RecordRelayConfigApplied(f.servers[0], source); err != nil {
		t.Fatal(err)
	}
	protocolAssertState(t, f, "active")
}
