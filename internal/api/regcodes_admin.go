package api

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/go-chi/chi/v5"
	"qingzhou/internal/store"
)

func regCodePagination(r *http.Request) (int64, int64) {
	q := r.URL.Query()
	page, size := int64(1), int64(20)
	if q.Has("page") {
		page = atoi(q.Get("page"))
	}
	if q.Has("page_size") {
		size = atoi(q.Get("page_size"))
	}
	return page, size
}

func respondRegCodePage(w http.ResponseWriter, data any, err error) {
	if errors.Is(err, store.ErrInvalidRegPage) {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取注册码失败")
		return
	}
	ok(w, data)
}

func (a *API) handleAdminListRegCodes(w http.ResponseWriter, r *http.Request) {
	page, size := regCodePagination(r)
	q := r.URL.Query()
	data, err := a.st.ListRegCodesPage(r.Context(), q.Get("status"), q.Get("q"), page, size)
	respondRegCodePage(w, data, err)
}

func (a *API) handleAdminRegCodeUses(w http.ResponseWriter, r *http.Request) {
	page, size := regCodePagination(r)
	data, err := a.st.RegCodeUsesPage(r.Context(), atoi(chi.URLParam(r, "id")), page, size)
	respondRegCodePage(w, data, err)
}

// POST /api/admin/reg-codes/generate {count, max_uses, note}
func (a *API) handleAdminGenerateRegCodes(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Count    int     `json:"count"`
		MaxUses  int64   `json:"max_uses"`
		Note     string  `json:"note"`
		GroupIDs []int64 `json:"group_ids"` // user groups granted on redemption
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	if req.Count <= 0 {
		req.Count = 1
	}
	codes, err := a.st.GenerateRegCodes(req.Count, req.MaxUses, req.Note, req.GroupIDs)
	if errors.Is(err, store.ErrRegCodeGroupMissing) {
		fail(w, http.StatusConflict, err.Error())
		return
	}
	if err != nil {
		fail(w, http.StatusInternalServerError, "生成失败")
		return
	}
	ok(w, J{"codes": codes})
}

// PUT /api/admin/reg-codes/{id} {enabled}
func (a *API) handleAdminUpdateRegCode(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Enabled bool `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	if err := a.st.SetRegCodeEnabled(atoi(chi.URLParam(r, "id")), req.Enabled); err != nil {
		fail(w, http.StatusInternalServerError, "更新失败")
		return
	}
	ok(w, nil)
}

func (a *API) handleAdminDeleteRegCode(w http.ResponseWriter, r *http.Request) {
	if err := a.st.DeleteRegCode(atoi(chi.URLParam(r, "id"))); err != nil {
		fail(w, http.StatusInternalServerError, "删除失败")
		return
	}
	ok(w, nil)
}
