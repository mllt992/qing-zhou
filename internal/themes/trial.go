package themes

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"strings"
	"time"
)

const (
	// TrialCookieName stores the signed admin browser trial theme selection.
	TrialCookieName = "qz_theme_trial"
	// DefaultTrialTTL bounds how long a single browser trial lasts before auto-reverting.
	DefaultTrialTTL = 2 * time.Hour
)

// TrialSelection is the verified payload inside a signed admin trial cookie.
type TrialSelection struct {
	ID        string `json:"id"`
	Version   string `json:"version"`
	UserID    int64  `json:"uid"`
	SessionID string `json:"sid,omitempty"`
	Exp       int64  `json:"exp"`
}

// Ref returns the ThemeRef selected by this trial cookie.
func (t TrialSelection) Ref() ThemeRef {
	return ThemeRef{ID: t.ID, Version: t.Version}
}

// SignTrial produces a tamper-evident cookie value bound to secret.
func SignTrial(secret []byte, sel TrialSelection) (string, error) {
	if err := ValidateID(sel.ID); err != nil {
		return "", err
	}
	if err := ValidateVersion(sel.Version); err != nil {
		return "", err
	}
	raw, err := json.Marshal(sel)
	if err != nil {
		return "", err
	}
	payload := base64.RawURLEncoding.EncodeToString(raw)
	mac := computeTrialMAC(secret, payload)
	return payload + "." + base64.RawURLEncoding.EncodeToString(mac), nil
}

// ParseTrial verifies signature, expiry, and ref safety of a raw trial cookie value.
func ParseTrial(secret []byte, value string, now time.Time) *TrialSelection {
	if len(secret) == 0 || value == "" {
		return nil
	}
	dot := strings.IndexByte(value, '.')
	if dot <= 0 || dot >= len(value)-1 {
		return nil
	}
	payload := value[:dot]
	sig, err := base64.RawURLEncoding.DecodeString(value[dot+1:])
	if err != nil {
		return nil
	}
	want := computeTrialMAC(secret, payload)
	if !hmac.Equal(sig, want) {
		return nil
	}
	raw, err := base64.RawURLEncoding.DecodeString(payload)
	if err != nil {
		return nil
	}
	var sel TrialSelection
	if err := json.Unmarshal(raw, &sel); err != nil {
		return nil
	}
	if sel.Exp <= now.Unix() {
		return nil
	}
	if ValidateID(sel.ID) != nil || ValidateVersion(sel.Version) != nil {
		return nil
	}
	return &sel
}

// ParseTrialCookie reads and verifies TrialCookieName from r.
func ParseTrialCookie(secret []byte, r *http.Request) *TrialSelection {
	if r == nil {
		return nil
	}
	c, err := r.Cookie(TrialCookieName)
	if err != nil || c == nil {
		return nil
	}
	return ParseTrial(secret, c.Value, time.Now())
}

// SetTrialCookie signs and attaches TrialCookieName to w.
// sessionID is the admin login session (JWT jti) that started the trial. The
// HTTP handler refuses the cookie once that session is gone or the user is no
// longer an active admin.
func SetTrialCookie(w http.ResponseWriter, secret []byte, ref ThemeRef, userID int64, sessionID string, ttl time.Duration, secure bool) (*TrialSelection, error) {
	if ttl <= 0 {
		ttl = DefaultTrialTTL
	}
	sel := TrialSelection{
		ID:        ref.ID,
		Version:   ref.Version,
		UserID:    userID,
		SessionID: strings.TrimSpace(sessionID),
		Exp:       time.Now().Add(ttl).Unix(),
	}
	val, err := SignTrial(secret, sel)
	if err != nil {
		return nil, err
	}
	http.SetCookie(w, &http.Cookie{
		Name:     TrialCookieName,
		Value:    val,
		Path:     "/",
		MaxAge:   int(ttl.Seconds()),
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
	})
	return &sel, nil
}

// Public returns a copy safe to put in an admin JSON response. The session id
// stays inside the cookie and is not echoed back to the page.
func (t TrialSelection) Public() TrialSelection {
	t.SessionID = ""
	return t
}

// ClearTrialCookie immediately expires TrialCookieName in the caller's browser.
func ClearTrialCookie(w http.ResponseWriter, secure bool) {
	http.SetCookie(w, &http.Cookie{
		Name:     TrialCookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
	})
}

func computeTrialMAC(secret []byte, payload string) []byte {
	mac := hmac.New(sha256.New, secret)
	mac.Write([]byte("qz-theme-trial-v1:"))
	mac.Write([]byte(payload))
	return mac.Sum(nil)
}
