package api

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/go-chi/chi/v5"
)

func TestAdminOrdersRejectsInvalidFilterAndUnscopedUserID(t *testing.T) {
	a, _ := newUserEditAPI(t)
	r := chi.NewRouter()
	r.Get("/api/admin/orders", a.handleAdminListOrders)
	r.Get("/api/admin/users/{id}/orders", a.handleAdminUserOrders)
	for _, path := range []string{
		"/api/admin/orders?page=1&page_size=10&sort=arbitrary",
		"/api/admin/orders?page=1&page_size=10&status=bogus",
		"/api/admin/orders?page=1&page_size=10&direction=wrong",
		"/api/admin/users/0/orders",
		"/api/admin/users/unknown/orders",
	} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
		if w.Code != http.StatusBadRequest {
			t.Fatalf("%s: status %d, body %s", path, w.Code, w.Body)
		}
	}
}
