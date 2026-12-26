package api

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestOpsOverridesAndNoSecretLeak(t *testing.T) {
	a, st, inbox := newTelegramAPI(t)
	bindOps(t, st, "ops_test", "admin", 54, true)
	event := opsAlert{kind: "offline", text: "node<one>"}
	a.routeOpsAlert(context.Background(), event)
	if len(*inbox) != 0 {
		t.Fatal("new type must be opt-in")
	}
	for k, v := range map[string]string{"alert_routes": `{"critical":["telegram"],"restart_loop":[]}`, "alert_webhook_url": "https://example.org/secret"} {
		if err := st.SetSetting(k, v); err != nil {
			t.Fatal(err)
		}
	}
	a.routeOpsAlert(context.Background(), event)
	a.routeOpsAlert(context.Background(), opsAlert{kind: "restart_loop", text: "muted"})
	if len(*inbox) != 1 {
		t.Fatalf("dispatches = %d", len(*inbox))
	}
	if err := st.SetSetting("alert_email", "ops@example.org"); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting("alert_routes", `{"warning":["email"]}`); err != nil {
		t.Fatal(err)
	}
	mailCalls := 0
	a.mailSendFn = func(to []string, subject, body string) error {
		mailCalls++
		if len(to) != 1 || to[0] != "ops@example.org" || !strings.Contains(subject, "high_cpu") || body != "node&lt;two&gt;" {
			t.Fatal("incorrect email")
		}
		return nil
	}
	a.routeOpsAlert(context.Background(), opsAlert{kind: "high_cpu", text: "node<two>"})
	if mailCalls != 1 || len(*inbox) != 1 {
		t.Fatal("email-only route")
	}
	settings, err := a.buildSafeSettingsMap()
	if err != nil || settings["settings"].(map[string]string)["alert_webhook_url"] != "***" || !isMCPSecretKey("alert_webhook_url") {
		t.Fatal("webhook URL must be masked")
	}
}

type opsTransport func(*http.Request) (*http.Response, error)

func (f opsTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestOpsWebhookEscapesAndNeverFollowsRedirects(t *testing.T) {
	calls := 0
	event := opsAlert{kind: "high_mem", text: "节点\"\n{{level}}"}
	client := &http.Client{Transport: opsTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		var got struct {
			Data  struct{ Value string }
			Level string
		}
		if req.Method != "POST" || json.NewDecoder(req.Body).Decode(&got) != nil || got.Data.Value != event.text || got.Level != "warning" {
			t.Fatal("incorrect payload")
		}
		return &http.Response{StatusCode: 307, Header: http.Header{"Location": []string{"https://elsewhere.example/"}}, Body: io.NopCloser(strings.NewReader(""))}, nil
	})}
	if postOpsWebhook(context.Background(), "https://api.example/test", `{"data":{"value":"{{message}}"},"level":"{{level}}"}`, event, client) || calls != 1 {
		t.Fatal("redirect must fail closed")
	}
}
func TestOpsRejectsInvalidSettings(t *testing.T) {
	for _, in := range []map[string]string{
		{"alert_routes": `{"high_cpu":["unknown"]}`}, {"alert_routes": `{"critical":["email","email"]}`},
		{"alert_webhook_url": "http://example.org/"}, {"alert_webhook_url": "https://127.0.0.1/"}, {"alert_webhook_url": "https://[::1]/"},
		{"alert_webhook_url": "https://user:pw@example.org/"}, {"alert_webhook_template": "[]"}, {"alert_email": "someone@example.org\nx: bad"},
	} {
		if validateOpsSettings(in) == nil {
			t.Fatal("invalid setting accepted")
		}
	}
	if err := validateOpsSettings(map[string]string{"alert_webhook_url": "***", "alert_email": "ops@example.org", "alert_routes": `{"critical":["email","webhook"],"offline":[]}`}); err != nil {
		t.Fatal(err)
	}
}
