package api

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"

	"qingzhou/internal/store"
)

func normalizeProfile(p *store.UserProfilePatch) error {
	for _, f := range []struct {
		value *string
		label string
		limit int
	}{
		{p.Nickname, "昵称", 32},
		{p.ContactQQ, "QQ", 80},
		{p.ContactWeChat, "微信", 80},
		{p.ContactTelegram, "Telegram", 80},
	} {
		if f.value == nil {
			continue
		}
		for _, r := range *f.value {
			if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) || unicode.Is(unicode.Zl, r) || unicode.Is(unicode.Zp, r) || r == utf8.RuneError {
				return fmt.Errorf("%s不能包含控制字符或换行", f.label)
			}
		}
		value := strings.TrimSpace(*f.value)
		if utf8.RuneCountInString(value) > f.limit {
			return fmt.Errorf("%s最多 %d 个字符", f.label, f.limit)
		}
		*f.value = value
	}
	return nil
}

func privateProfileView(u *store.User) J {
	return J{
		"nickname": u.Nickname, "contact_qq": u.ContactQQ,
		"contact_wechat": u.ContactWeChat, "contact_telegram": u.ContactTelegram,
	}
}

func (a *API) writeProfileView(w http.ResponseWriter, uid int64, admin bool) {
	u, err := a.st.UserByID(uid)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取账号资料失败")
		return
	}
	if u == nil {
		fail(w, http.StatusNotFound, "用户不存在")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	view := privateProfileView(u)
	if admin {
		// Read the bot binding record, not the optional Telegram contact text.
		// A failed query is unknown, never incorrectly reported as unbound.
		view["telegram_bot_bound"] = nil
		if binding, err := a.st.TelegramBindByUser(uid); err == nil {
			view["telegram_bot_bound"] = binding != nil
		}
	}
	ok(w, view)
}

func (a *API) handleAdminGetUserProfile(w http.ResponseWriter, r *http.Request) {
	a.writeProfileView(w, atoi(chi.URLParam(r, "id")), true)
}

func (a *API) handleGetProfile(w http.ResponseWriter, r *http.Request) {
	uid, _ := r.Context().Value(ctxUserID).(int64)
	a.writeProfileView(w, uid, false)
}

// The self endpoint uses the session identity, never a user id from the body.
func (a *API) handleUpdateProfile(w http.ResponseWriter, r *http.Request) {
	uid, _ := r.Context().Value(ctxUserID).(int64)
	if uid <= 0 {
		fail(w, http.StatusUnauthorized, "未登录")
		return
	}
	var patch store.UserProfilePatch
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&patch); err != nil || patch.Empty() || dec.Decode(new(any)) != io.EOF {
		fail(w, http.StatusBadRequest, "请提供要修改的账号资料")
		return
	}
	if err := normalizeProfile(&patch); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := a.st.SetUserProfile(uid, patch); err != nil {
		fail(w, http.StatusInternalServerError, "保存账号资料失败")
		return
	}
	a.writeProfileView(w, uid, false)
}
