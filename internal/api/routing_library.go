package api

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
)

// Return one extra row so clients can show a next page without counting the catalog.
func libraryListQuery(w http.ResponseWriter, r *http.Request) (search string, offset int, valid bool) {
	search = strings.TrimSpace(r.URL.Query().Get("q"))
	if len(search) > 320 {
		fail(w, http.StatusBadRequest, "搜索内容过长")
		return "", 0, false
	}
	if raw := r.URL.Query().Get("page"); raw != "" {
		page, err := strconv.Atoi(raw)
		if err != nil || page < 0 || page > 1_000_000 {
			fail(w, http.StatusBadRequest, "分页参数无效")
			return "", 0, false
		}
		offset = page * 25
	}
	return search, offset, true
}

func (a *API) handleUserRoutingLibraryList(w http.ResponseWriter, r *http.Request) {
	a.userRoutingLibraryList(w, r, false)
}
func (a *API) handleUserRoutingLibraryOwn(w http.ResponseWriter, r *http.Request) {
	a.userRoutingLibraryList(w, r, true)
}
func (a *API) userRoutingLibraryList(w http.ResponseWriter, r *http.Request, own bool) {
	u, valid := a.routingUser(w, r)
	if !valid {
		return
	}
	search, offset, valid := libraryListQuery(w, r)
	if !valid {
		return
	}
	out, err := a.st.ListRoutingLibraryPage(u.ID, own, false, "", search, 26, offset)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, out)
}
func (a *API) handleUserRoutingLibraryDetail(w http.ResponseWriter, r *http.Request) {
	u, valid := a.routingUser(w, r)
	if !valid {
		return
	}
	id, valid := routingID(w, r, "id")
	if !valid {
		return
	}
	out, err := a.st.GetRoutingLibrary(u.ID, id, false)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, out)
}
func (a *API) handleUserRoutingLibrarySubmit(w http.ResponseWriter, r *http.Request) {
	u, valid := a.routingUser(w, r)
	if !valid {
		return
	}
	var in struct {
		RuleID      int64  `json:"rule_id"`
		PreviousID  int64  `json:"previous_id"`
		Name        string `json:"name"`
		Description string `json:"description"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&in) != nil || in.RuleID <= 0 || in.PreviousID < 0 {
		fail(w, http.StatusBadRequest, "请选择要提交的规则")
		return
	}
	id, err := a.st.SubmitRoutingLibrary(u.ID, in.RuleID, in.PreviousID, in.Name, in.Description)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	out, err := a.st.GetRoutingLibrary(u.ID, id, false)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, out)
}
func (a *API) handleUserRoutingLibraryInstall(w http.ResponseWriter, r *http.Request) {
	u, valid := a.routingUser(w, r)
	if !valid {
		return
	}
	id, valid := routingID(w, r, "id")
	if !valid {
		return
	}
	var in struct {
		Version *int64 `json:"version"`
		Upgrade bool   `json:"upgrade"`
		AsCopy  bool   `json:"as_copy"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&in) != nil || in.Version == nil {
		fail(w, http.StatusBadRequest, "缺少版本号")
		return
	}
	policyID, ver, err := a.st.InstallRoutingLibrary(u.ID, id, *in.Version, in.Upgrade, in.AsCopy)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	a.writeUserRule(w, u.ID, policyID, ver)
}
func (a *API) handleAdminRoutingLibraryList(w http.ResponseWriter, r *http.Request) {
	search, offset, valid := libraryListQuery(w, r)
	if !valid {
		return
	}
	out, err := a.st.ListRoutingLibraryPage(0, false, true, r.URL.Query().Get("status"), search, 26, offset)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, out)
}
func (a *API) handleAdminRoutingLibraryDetail(w http.ResponseWriter, r *http.Request) {
	id, valid := routingID(w, r, "id")
	if !valid {
		return
	}
	out, err := a.st.GetRoutingLibrary(0, id, true)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, out)
}
func (a *API) handleAdminRoutingLibraryReview(w http.ResponseWriter, r *http.Request) {
	id, valid := routingID(w, r, "id")
	if !valid {
		return
	}
	var in struct {
		Decision string `json:"decision"`
		Note     string `json:"note"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&in) != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	if err := a.st.ReviewRoutingLibrary(id, in.Decision, in.Note); err != nil {
		writeRoutingErr(w, err)
		return
	}
	out, err := a.st.GetRoutingLibrary(0, id, true)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, out)
}

func (a *API) handleUserRoutingLibraryChanges(w http.ResponseWriter, r *http.Request) {
	u, valid := a.routingUser(w, r)
	if !valid {
		return
	}
	id, valid := routingID(w, r, "id")
	if !valid {
		return
	}
	out, err := a.st.RoutingLibraryChanges(u.ID, id)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, out)
}
