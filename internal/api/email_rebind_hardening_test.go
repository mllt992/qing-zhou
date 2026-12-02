package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"qingzhou/internal/auth"
	"qingzhou/internal/store"
)

func TestRegistrationEmailVerifiedPolicy(t *testing.T) {
	if registrationEmailVerified(true, "a@example.com") {
		t.Fatal("verification-required signup must stay unverified")
	}
	if !registrationEmailVerified(false, "a@example.com") {
		t.Fatal("signup without verification must treat the address as the recovery mailbox")
	}
	if registrationEmailVerified(false, "  ") {
		t.Fatal("blank address is not verified")
	}
}

func TestForgot_VerifiedAddressReceivesResetUnverifiedDoesNot(t *testing.T) {
	a, st := newUserEditAPI(t)
	if err := st.SetSetting("smtp_host", "smtp.example.com"); err != nil {
		t.Fatal(err)
	}
	legacy, err := st.CreateUser(store.NewUser{Username: "legacy", Email: "legacy@example.com", PasswordHash: "h", EmailVerified: true})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateUser(store.NewUser{Username: "fresh", Email: "fresh@example.com", PasswordHash: "h"}); err != nil {
		t.Fatal(err)
	}
	post := func(email string) {
		t.Helper()
		w := httptest.NewRecorder()
		a.handleForgot(w, httptest.NewRequest(http.MethodPost, "/api/auth/forgot", strings.NewReader(`{"email":"`+email+`"}`)))
		if w.Code != 200 {
			t.Fatalf("%s status %d: %s", email, w.Code, w.Body.String())
		}
	}
	post("legacy@example.com")
	post("fresh@example.com")
	var n int
	if err := st.DB().QueryRow(`SELECT COUNT(*) FROM email_tokens WHERE purpose='reset' AND user_id=?`, legacy).Scan(&n); err != nil || n != 1 {
		t.Fatalf("legacy reset tokens = %d (%v)", n, err)
	}
	if err := st.DB().QueryRow(`SELECT COUNT(*) FROM email_tokens WHERE purpose='reset' AND address='fresh@example.com'`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("unverified reset tokens = %d (%v)", n, err)
	}
}

func TestRebindNotifiesOldAddressAndLimitsTarget(t *testing.T) {
	a, st := newUserEditAPI(t)
	t.Setenv("QZ_SMTP_HOST", "smtp.example.com")
	var sent []string
	a.outboundMail = func(to, subject, body string) {
		sent = append(sent, to+"|"+subject)
	}
	hash, err := auth.HashPassword("existing-password")
	if err != nil {
		t.Fatal(err)
	}
	start := func(name, email, jti string) (int64, string) {
		t.Helper()
		uid, err := st.CreateUser(store.NewUser{Username: name, Email: email, PasswordHash: hash, EmailVerified: true})
		if err != nil {
			t.Fatal(err)
		}
		if err := st.CreateSession(uid, jti, "local", name); err != nil {
			t.Fatal(err)
		}
		tok, err := auth.Issue(a.secret, uid, "user", jti, time.Hour)
		if err != nil {
			t.Fatal(err)
		}
		return uid, tok
	}
	post := func(token, email string) int {
		t.Helper()
		req := httptest.NewRequest(http.MethodPost, "/api/user/email", strings.NewReader(`{"email":"`+email+`","password":"existing-password"}`))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		a.Router().ServeHTTP(w, req)
		return w.Code
	}
	uid, bearer := start("rita", "old@example.com", "session")
	if err := st.SetUserClient(uid, 0, "qz_rita", "existing-uuid", "existing-secret"); err != nil {
		t.Fatal(err)
	}
	if code := post(bearer, "new@example.com"); code != 200 {
		t.Fatalf("initiate = %d", code)
	}
	notified := false
	for _, line := range sent {
		if line == "old@example.com|找回邮箱更换申请 - 轻舟" {
			notified = true
		}
	}
	if !notified {
		t.Fatalf("old address was not notified: %v", sent)
	}
	var token string
	if err := st.DB().QueryRow(`SELECT token FROM email_tokens WHERE user_id=? AND purpose='rebind'`, uid).Scan(&token); err != nil {
		t.Fatal(err)
	}
	sent = nil
	req := httptest.NewRequest(http.MethodPost, "/confirm-email", strings.NewReader("token="+token))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	w := httptest.NewRecorder()
	a.Router().ServeHTTP(w, req)
	if w.Code != 200 {
		t.Fatalf("confirm = %d %s", w.Code, w.Body.String())
	}
	confirmed := false
	for _, line := range sent {
		if line == "old@example.com|找回邮箱已更换 - 轻舟" {
			confirmed = true
		}
	}
	if !confirmed {
		t.Fatalf("old address was not told the change completed: %v", sent)
	}

	// Per-target limit is independent of the password-change bucket.
	_, other := start("kai", "kai@example.com", "kai-session")
	victim := "victim@example.com"
	for i := 0; i < 3; i++ {
		if code := post(other, victim); code != 200 {
			t.Fatalf("send %d = %d", i+1, code)
		}
	}
	if code := post(other, victim); code != 429 {
		t.Fatalf("4th mail to the same address = %d, want 429", code)
	}
	_, third := start("nia", "nia@example.com", "nia-session")
	if code := post(third, victim); code != 429 {
		t.Fatalf("another account mailing the same address = %d, want 429", code)
	}
	if code := post(third, "elsewhere@example.com"); code != 200 {
		t.Fatalf("a different target = %d, want 200", code)
	}

	// Exhausting rebind mail must not consume the password-change limiter.
	pw := httptest.NewRequest(http.MethodPost, "/api/user/password", strings.NewReader(`{"old_password":"existing-password","new_password":"abcdef"}`))
	pw.Header.Set("Content-Type", "application/json")
	pw.Header.Set("Authorization", "Bearer "+bearer)
	w = httptest.NewRecorder()
	a.Router().ServeHTTP(w, pw)
	if w.Code != 200 {
		t.Fatalf("password change after rebind limiting = %d %s", w.Code, w.Body.String())
	}
}

func TestRebindDoesNotSharePasswordLimiter(t *testing.T) {
	a, st := newUserEditAPI(t)
	t.Setenv("QZ_SMTP_HOST", "smtp.example.com")
	a.outboundMail = func(string, string, string) {}
	hash, err := auth.HashPassword("existing-password")
	if err != nil {
		t.Fatal(err)
	}
	uid, err := st.CreateUser(store.NewUser{Username: "rita", Email: "old@example.com", PasswordHash: hash, EmailVerified: true})
	if err != nil {
		t.Fatal(err)
	}
	if err := st.CreateSession(uid, "session", "local", "test"); err != nil {
		t.Fatal(err)
	}
	bearer, err := auth.Issue(a.secret, uid, "user", "session", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 6; i++ {
		req := httptest.NewRequest(http.MethodPost, "/api/user/password", strings.NewReader(`{"old_password":"wrong","new_password":"abcdef"}`))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+bearer)
		w := httptest.NewRecorder()
		a.Router().ServeHTTP(w, req)
		if w.Code == 429 && i < 5 {
			t.Fatalf("password limiter tripped on attempt %d", i+1)
		}
	}
	req := httptest.NewRequest(http.MethodPost, "/api/user/email", strings.NewReader(`{"email":"new@example.com","password":"existing-password"}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+bearer)
	w := httptest.NewRecorder()
	a.Router().ServeHTTP(w, req)
	if w.Code != 200 {
		t.Fatalf("rebind after password guesses = %d %s", w.Code, w.Body.String())
	}
}
