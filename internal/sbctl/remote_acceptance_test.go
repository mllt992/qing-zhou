package sbctl

import (
	"errors"
	"fmt"
	"testing"

	"qingzhou/internal/sshctl"
	"qingzhou/internal/store"
)

type listenerStore struct {
	rows []*store.SbInbound
}

func (st listenerStore) ListSbInboundsByServer(int64) ([]*store.SbInbound, error) {
	return st.rows, nil
}
func (listenerStore) GetSbTls(id int64) (*store.SbTls, error) {
	if id == 1 {
		return &store.SbTls{ClientJSON: `{"server_name":"service.invalid"}`}, nil
	}
	return nil, errors.New("missing profile")
}

func TestRemoteListenersRequireRegisteredEnabledMatchingTarget(t *testing.T) {
	st := listenerStore{[]*store.SbInbound{
		{ServerID: 1, Enabled: true, ID: 5, Tag: "service", Type: "mixed", Listen: "::", ListenPort: 1080, TlsID: 1},
		{ServerID: 2, Enabled: true, ID: 6, Tag: "other", Type: "mixed", Listen: "::", ListenPort: 1080},
		{ServerID: 1, Enabled: false, ID: 7, Tag: "disabled", Type: "mixed", Listen: "::", ListenPort: 1080},
		{ServerID: 1, Enabled: true, ID: 8, Tag: "explicit", Type: "mixed", Listen: "192.0.2.1", ListenPort: 1080},
	}}
	listeners, err := registeredListeners(st, 1, []byte(`{"inbounds":[
      {"tag":"service","type":"mixed","listen":"::","listen_port":1080,"tls":{"enabled":true}},
      {"tag":"other","type":"mixed","listen":"::","listen_port":1080},
      {"tag":"disabled","type":"mixed","listen":"::","listen_port":1080},
      {"tag":"base","type":"mixed","listen":"127.0.0.1","listen_port":1099},
      {"tag":"explicit","type":"mixed","listen":"192.0.2.1","listen_port":1080}
    ]}`))
	if err != nil || len(listeners) != 1 || listeners[0].ID != 5 || !listeners[0].TLS || listeners[0].Name != "service.invalid" {
		t.Fatalf("targets %+v error %v", listeners, err)
	}
	for _, bad := range []string{
		`{"tag":"service","type":"mixed","listen":"::","listen_port":22}`,
		`{"tag":"service","type":"mixed","listen":"192.0.2.1","listen_port":1080}`,
		`{"tag":"service","type":"http","listen":"::","listen_port":1080}`,
	} {
		raw := []byte(fmt.Sprintf(`{"inbounds":[%s]}`, bad))
		if _, err := registeredListeners(st, 1, raw); err == nil {
			t.Fatalf("accepted override %s", bad)
		}
	}
}

func TestBusinessRejectionNotRestartedOnNextTimer(t *testing.T) {
	c := New(schedFakeStore{}, &countingApplier{}, nil, "{}", "")
	c.rememberRejectedConfig(1, []byte("new"), fmt.Errorf("wrapped: %w", sshctl.ErrRejectedBusiness))
	if !c.periodicRejectedConfig(1, []byte("new"), true) || c.periodicRejectedConfig(1, []byte("new"), false) ||
		c.periodicRejectedConfig(1, []byte("changed"), true) {
		t.Fatal("incorrect retry scope")
	}
}
