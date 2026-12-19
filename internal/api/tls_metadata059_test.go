package api

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"

	"qingzhou/internal/store"
)

func TestTLSMetadata059RenamesWithoutRewritingProfile(t *testing.T) {
	a, st := newUserEditAPI(t)
	original := &store.SbTls{Name: "original", Mode: "tls", ServerJSON: `{"enabled":true,"server_name":"test.invalid","unknown":{"keep":true}}`, ClientJSON: `{"insecure":false,"custom":"keep"}`}
	id, err := st.SaveSbTls(original)
	if err != nil {
		t.Fatal(err)
	}
	r := chi.NewRouter()
	r.Put("/tls/{id}/name", a.handleAdminRenameSbTls)
	path := "/tls/" + strconv.FormatInt(id, 10) + "/name"
	call := func(body string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodPut, path, strings.NewReader(body)))
		return w
	}
	if w := call(`{"name":"no","server_json":"{}"}`); w.Code != http.StatusBadRequest {
		t.Fatalf("unexpected write accepted: %d %s", w.Code, w.Body)
	}
	if w := call(`{"name":" renamed "}`); w.Code != http.StatusOK || strings.Contains(w.Body.String(), "unknown") {
		t.Fatalf("rename result: %d %s", w.Code, w.Body)
	}
	saved, err := st.GetSbTls(id)
	if err != nil || saved.Name != "renamed" || saved.ServerJSON != original.ServerJSON || saved.ClientJSON != original.ClientJSON {
		t.Fatalf("stored profile changed unexpectedly: %+v, %v", saved, err)
	}
}
