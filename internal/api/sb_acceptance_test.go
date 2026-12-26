package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestManagedAcceptanceRejectsArbitraryAddressesAndPartialJSON(t *testing.T) {
	a := &API{}
	for _, handler := range []http.HandlerFunc{a.handleAdminSbCanary, a.handleAdminSbListenerCheck} {
		for _, body := range []string{
			`{"server_id":2,"host":"127.0.0.1","port":22}`,
			`{"server_id":2,"target":"https://example.invalid"}`,
			`{"server_id":2} {"server_id":3}`,
			`{"server_id":2`,
		} {
			w := httptest.NewRecorder()
			handler(w, httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body)))
			if w.Code != 400 {
				t.Fatalf("accepted request %q: %d", body, w.Code)
			}
		}
	}
}
