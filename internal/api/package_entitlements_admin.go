package api

import (
	"net/http"
	"strconv"
)

func (a *API) handleAdminPackageEntitlements(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	page, _ := strconv.Atoi(q.Get("page"))
	size, _ := strconv.Atoi(q.Get("page_size"))
	if size < 1 || size > 100 {
		size = 20
	}
	items, total, page, err := a.st.ListPackageEntitlements(r.Context(), q.Get("q"), page, size)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取已开通权益失败")
		return
	}
	ok(w, map[string]any{"items": items, "total": total, "page": page, "page_size": size})
}
