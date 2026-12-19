package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"qingzhou/internal/auth"
	"qingzhou/internal/store"
)

func TestOAuthUnbindVerifiesLocalLoginAndPreservesAccount(t *testing.T) {
	a, st := newUserEditAPI(t)
	const provider = "https://issuer.example"
	cfg, _ := json.Marshal(oauthConfig{Enabled: true, Name: "认证中心", Issuer: provider, ClientID: "panel", RedirectURL: "https://panel.example/api/auth/oauth2/callback"})
	if err := st.SetSetting("oauth2_config", string(cfg)); err != nil {
		t.Fatal(err)
	}
	pw := "fixture strong password"
	hash, err := auth.HashPassword(pw)
	if err != nil {
		t.Fatal(err)
	}
	fx := func(username, phash string) int64 {
		t.Helper()
		id, err := st.CreateUser(store.NewUser{Username: username, Email: username + "@example.test", PasswordHash: phash, Points: 23})
		if err != nil {
			t.Fatal(err)
		}
		if err := st.BindOAuthIdentity(context.Background(), id, provider, username+"-subject"); err != nil {
			t.Fatal(err)
		}
		return id
	}
	owner := fx("local-owner", hash)
	externalOnly := fx("oauth-only", "!oauth2")
	another := fx("different-user", hash)
	if err := st.BindOAuthIdentity(context.Background(), owner, "https://legacy.example", "second-link"); err != nil {
		t.Fatal(err)
	}
	router := a.Router()
	call := func(uid int64, method, path, body, media, fetchSite string, want int) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if media != "" {
			req.Header.Set("Content-Type", media)
		}
		if fetchSite != "" {
			req.Header.Set("Sec-Fetch-Site", fetchSite)
		}
		if uid != 0 {
			jti := fmt.Sprintf("oauth-unbind-%d", uid)
			if !st.SessionValid(jti) {
				if err := st.CreateSession(uid, jti, "fake", "oauth-test"); err != nil {
					t.Fatal(err)
				}
			}
			token, err := auth.Issue(a.secret, uid, "user", jti, time.Hour)
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("%s %s got %d want %d; %s", method, path, w.Code, want, w.Body.String())
		}
		return w
	}
	const unbind = "/api/user/oauth2/unbind"
	confirm := `{"confirm":true,"password":"` + pw + `"}`
	call(0, "POST", unbind, confirm, "application/json", "", 401)
	call(owner, "POST", unbind, confirm, "application/x-www-form-urlencoded", "", 415)
	call(owner, "POST", unbind, confirm, "application/json", "cross-site", 403)
	call(owner, "POST", unbind, `{"confirm":false,"password":"`+pw+`"}`, "application/json", "same-origin", 400)
	call(owner, "POST", unbind, `{"confirm":true,"password":"wrong"}`, "application/json", "same-origin", 403)
	call(another, "POST", unbind, `{"user_id":`+fmt.Sprint(owner)+`,"confirm":true,"password":"`+pw+`"}`, "application/json", "same-origin", 400)
	call(externalOnly, "POST", unbind, confirm, "application/json", "same-origin", 409)
	w := call(externalOnly, "GET", "/api/user/oauth2", "", "", "", 200)
	if !strings.Contains(w.Body.String(), `"can_unbind":false`) {
		t.Fatal(w.Body.String())
	}

	pending := store.OAuthState{StateHash: "old", BrowserHash: "browser", Nonce: "nonce", Verifier: "proof", ConfigHash: "old-cfg", UserID: owner,
		SessionID: fmt.Sprintf("oauth-unbind-%d", owner), ExpiresAt: time.Now().Add(time.Minute).Unix()}
	if err := st.CreateOAuthState(context.Background(), pending); err != nil {
		t.Fatal(err)
	}
	w = call(owner, "POST", unbind+"?user_id="+fmt.Sprint(another), confirm, "application/json", "same-origin", 200)
	if !strings.Contains(w.Body.String(), `"bound":false`) {
		t.Fatal(w.Body.String())
	}

	for _, tc := range []struct {
		id     int64
		issuer string
		want   bool
	}{
		{owner, provider, false}, {owner, "https://legacy.example", true}, {externalOnly, provider, true}, {another, provider, true},
	} {
		binding, err := st.OAuthIdentityForUser(tc.id, tc.issuer)
		if err != nil || (binding != nil) != tc.want {
			t.Fatalf("binding %d %s = %v, err=%v", tc.id, tc.issuer, binding, err)
		}
	}
	if _, err := st.ConsumeOAuthState(context.Background(), pending.StateHash, pending.BrowserHash); err == nil {
		t.Fatal("pending bind not revoked")
	}
	if err := st.BindOAuthIdentityAtRevision(context.Background(), owner, provider, "local-owner-subject", 0); err == nil {
		t.Fatal("in-flight callback rebound account")
	}
	user, err := st.UserByID(owner)
	if err != nil || user == nil || user.Username != "local-owner" || user.Points != 23 || user.Email.String != "local-owner@example.test" ||
		user.PasswordHash != hash || user.OAuthBindRevision != 1 || !st.SessionValid(pending.SessionID) {
		t.Fatalf("account or current session changed: %v", err)
	}
	call(0, "POST", "/api/auth/login", `{"username":"local-owner","password":"`+pw+`"}`, "application/json", "same-origin", 200)
	call(owner, "POST", unbind, confirm, "application/json", "same-origin", 409)
}
