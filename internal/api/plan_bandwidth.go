package api

import (
	"encoding/json"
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

func (a *API) handlePlanPreference(w http.ResponseWriter, r *http.Request) {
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
	var rate *store.Bandwidth
	var token string
	var userToken string
	if r.Method == http.MethodPut {
		var input struct {
			Up   *int `json:"upload_mbps"`
			Down *int `json:"download_mbps"`
		}
		if json.NewDecoder(r.Body).Decode(&input) != nil || input.Up == nil || input.Down == nil {
			fail(w, 400, "请填写上传和下载限速")
			return
		}
		rate = &store.Bandwidth{Upload: *input.Up, Download: *input.Down}
	} else {
		t, err := idgen.RandToken(24)
		if err != nil {
			fail(w, 500, "生成地址失败")
			return
		}
		token = "p_" + t
		// A reset must revoke every old subscription address on the account.
		// Mint the new aggregate token before changing anything so random
		// generation failures cannot leave a half-applied reset.
		userToken, err = idgen.RandToken(24)
		if err != nil {
			fail(w, 500, "生成订阅地址失败")
			return
		}
	}
	if a.subRL != nil && !a.subRL.allow(fmt.Sprintf("preference:%s:%d", r.Method, u.ID)) {
		fail(w, 429, "操作频繁，请稍后再试")
		return
	}
	if rate != nil && *rate != (store.Bandwidth{}) {
		buckets, err := a.st.ListBuckets(u.ID)
		if err != nil {
			fail(w, 500, "读取套餐失败")
			return
		}
		for _, b := range buckets {
			if b.ID == id && b.PackageID > 0 && b.Kind == "plan" {
				if err := a.st.CheckPlanBandwidth(b.PackageID, nil); err != nil {
					fail(w, 409, store.ErrBandwidthCore.Error())
					return
				}
			}
		}
	}
	if err := a.st.UpdatePlanPreference(u.ID, id, rate, token); err != nil {
		switch {
		case errors.Is(err, store.ErrBucketNotFound):
			fail(w, 404, "未找到生效中的套餐")
		case errors.Is(err, store.ErrPlanBandwidth):
			fail(w, 400, err.Error())
		default:
			fail(w, 500, "套餐设置保存失败")
		}
		return
	}
	if rate == nil {
		if err := a.st.RotateSubTokens(u.ID, userToken, token); err != nil {
			fail(w, 500, "套餐设置保存失败")
			return
		}
	}
	a.sbRebuildLog()
	w.Header().Set("Cache-Control", "no-store")
	ok(w, J{"id": id})
}
