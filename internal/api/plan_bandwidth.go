package api

import (
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"qingzhou/internal/idgen"
	"qingzhou/internal/store"
)

func activeLine(bs []*store.Bucket, pid int64) *store.Bucket {
	now := time.Now().Unix()
	for _, b := range bs {
		if pid > 0 && b.Kind == "plan" && b.PackageID == pid && b.Status == "active" && b.Active(now) {
			return b
		}
	}
	return nil
}

// handlePlanPreference manages the user's exclusive per-plan subscription URL.
// User self-service speed limits have been disabled to avoid per-user reloads.
func (a *API) handlePlanPreference(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		fail(w, http.StatusMethodNotAllowed, "已停用用户自设限速功能")
		return
	}
	u := a.currentUser(r)
	if !a.userMayReadNodes(u) {
		fail(w, 403, "无权访问套餐")
		return
	}
	id := atoi(chi.URLParam(r, "id"))
	if id <= 0 {
		fail(w, 400, "套餐编号无效")
		return
	}
	t, err := idgen.RandToken(24)
	if err != nil {
		fail(w, 500, "生成地址失败")
		return
	}
	token := "p_" + t
	// A reset must revoke every old subscription address on the account.
	// Mint the new aggregate token before changing anything so random
	// generation failures cannot leave a half-applied reset.
	userToken, err := idgen.RandToken(24)
	if err != nil {
		fail(w, 500, "生成订阅地址失败")
		return
	}
	if a.subRL != nil && !a.subRL.allow(fmt.Sprintf("preference:%s:%d", r.Method, u.ID)) {
		fail(w, 429, "操作频繁，请稍后再试")
		return
	}
	if err := a.st.UpdatePlanPreference(u.ID, id, nil, token); err != nil {
		switch {
		case errors.Is(err, store.ErrBucketNotFound):
			fail(w, 404, "未找到生效中的套餐")
		default:
			fail(w, 500, "套餐设置保存失败")
		}
		return
	}
	if err := a.st.RotateSubTokens(u.ID, userToken, token); err != nil {
		fail(w, 500, "套餐设置保存失败")
		return
	}
	a.sbRebuildLog()
	w.Header().Set("Cache-Control", "no-store")
	ok(w, J{"id": id})
}
