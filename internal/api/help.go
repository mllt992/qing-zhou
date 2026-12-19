package api

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
)

// GET /api/help — published help docs (any logged-in user).
func (a *API) handleHelpDocs(w http.ResponseWriter, r *http.Request) {
	docs, err := a.st.ListHelpDocs(true)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取失败")
		return
	}
	ok(w, docs)
}

// GET /api/admin/help — all help docs.
func (a *API) handleAdminHelpDocs(w http.ResponseWriter, r *http.Request) {
	docs, err := a.st.ListHelpDocs(false)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取失败")
		return
	}
	ok(w, docs)
}

type helpDocReq struct {
	Title     string  `json:"title"`
	Category  *string `json:"category"`
	Content   string  `json:"content"`
	SortOrder int     `json:"sort_order"`
	Published bool    `json:"published"`
}

func (a *API) handleAdminCreateHelpDoc(w http.ResponseWriter, r *http.Request) {
	var req helpDocReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	req.Title = strings.TrimSpace(req.Title)
	if req.Title == "" {
		fail(w, http.StatusBadRequest, "请填写标题")
		return
	}
	category := ""
	if req.Category != nil {
		category = strings.TrimSpace(*req.Category)
	}
	if utf8.RuneCountInString(category) > 80 {
		fail(w, http.StatusBadRequest, "章节名不能超过 80 个字符")
		return
	}
	id, err := a.st.CreateHelpDoc(req.Title, req.Content, req.SortOrder, req.Published, category)
	if err != nil {
		fail(w, http.StatusInternalServerError, "保存失败")
		return
	}
	ok(w, J{"id": id})
}

func (a *API) handleAdminUpdateHelpDoc(w http.ResponseWriter, r *http.Request) {
	id := atoi(chi.URLParam(r, "id"))
	var req helpDocReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	req.Title = strings.TrimSpace(req.Title)
	if req.Title == "" {
		fail(w, http.StatusBadRequest, "请填写标题")
		return
	}
	if req.Category != nil {
		category := strings.TrimSpace(*req.Category)
		if utf8.RuneCountInString(category) > 80 {
			fail(w, http.StatusBadRequest, "章节名不能超过 80 个字符")
			return
		}
		req.Category = &category
	}
	if err := a.st.UpdateHelpDoc(id, req.Title, req.Content, req.SortOrder, req.Published, req.Category); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			fail(w, http.StatusNotFound, "文档不存在")
			return
		}
		fail(w, http.StatusInternalServerError, "保存失败")
		return
	}
	ok(w, J{"ok": true})
}

func (a *API) handleAdminDeleteHelpDoc(w http.ResponseWriter, r *http.Request) {
	if err := a.st.DeleteHelpDoc(atoi(chi.URLParam(r, "id"))); err != nil {
		fail(w, http.StatusInternalServerError, "删除失败")
		return
	}
	ok(w, J{"ok": true})
}

func (a *API) handleAdminHelpRevisions(w http.ResponseWriter, r *http.Request) {
	docs, next, err := a.st.ListHelpRevisions(atoi(chi.URLParam(r, "id")), atoi(r.URL.Query().Get("before")))
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取版本历史失败")
		return
	}
	ok(w, J{"items": docs, "next_before": next})
}

func (a *API) handleAdminHelpRevision(w http.ResponseWriter, r *http.Request) {
	doc, err := a.st.GetHelpRevision(atoi(chi.URLParam(r, "id")), atoi(chi.URLParam(r, "revisionID")))
	if errors.Is(err, sql.ErrNoRows) {
		fail(w, http.StatusNotFound, "版本不存在")
		return
	}
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取版本失败")
		return
	}
	ok(w, doc)
}
