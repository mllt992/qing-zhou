package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"html"
	"log"
	"net"
	"net/http"
	"net/mail"
	"net/url"
	"slices"
	"strings"
	"time"

	"qingzhou/internal/store"
	"qingzhou/internal/telegram"
)

// Specific types override severity, including an explicit empty (panel only)
// list. An absent rule preserves the site's pre-routing notification policy.
var opsLevels = map[string]string{
	"sub_frequent": "warning", "sub_diverse": "critical",
	"offline": "critical", "expired": "critical", store.AlertRestartLoop: "critical",
	"high_cpu": "warning", "high_mem": "warning", "disk_full": "warning", "expiring": "warning", "traffic_threshold": "warning",
}

type opsAlert struct{ kind, text, telegram string }
type opsRules map[string][]string

func (r opsRules) channels(kind string, legacy bool) []string {
	if c, ok := r[kind]; ok {
		return c
	}
	if c, ok := r[opsLevels[kind]]; ok {
		return c
	}
	if legacy {
		return []string{"telegram"}
	}
	return nil
}

func parseOpsRules(raw string) (opsRules, error) {
	if strings.TrimSpace(raw) == "" {
		return opsRules{}, nil
	}
	var rules opsRules
	if len(raw) > 4096 || json.Unmarshal([]byte(raw), &rules) != nil || rules == nil {
		return nil, errors.New("告警分流须为 JSON 对象")
	}
	for name, channels := range rules {
		if (opsLevels[name] == "" && name != "critical" && name != "warning") || channels == nil {
			return nil, errors.New("告警规则的类型或渠道列表无效")
		}
		seen := map[string]bool{}
		for _, c := range channels {
			if (c != "telegram" && c != "email" && c != "webhook") || seen[c] {
				return nil, errors.New("告警渠道未知或重复")
			}
			seen[c] = true
		}
	}
	return rules, nil
}

func validOpsHook(raw string) bool {
	u, err := url.Parse(raw)
	if len(raw) > 2048 || err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Fragment != "" {
		return false
	}
	host := strings.ToLower(strings.TrimSuffix(u.Hostname(), "."))
	if host == "localhost" || strings.HasSuffix(host, ".localhost") {
		return false
	}
	ip := net.ParseIP(host)
	return ip == nil || !isInternalIP(ip)
}
func validateOpsSettings(in map[string]string) error {
	if _, err := parseOpsRules(in["alert_routes"]); err != nil {
		return err
	}
	if v := in["alert_webhook_url"]; v != "" && v != "***" && !validOpsHook(v) {
		return errors.New("告警 Webhook 需要公网 HTTPS 地址，不可包含用户信息或片段")
	}
	if v := in["alert_email"]; v != "" {
		addr, err := mail.ParseAddress(v)
		if err != nil || addr.Address != v || !validEmail(v) {
			return errors.New("请填写一个有效的运维邮箱地址")
		}
	}
	if _, err := opsPayload(in["alert_webhook_template"], opsAlert{}); err != nil {
		return err
	}
	return nil
}

// Substitute *after* parsing, in string values only. A node name can contain
// quotes and JSON syntax but cannot inject new fields or trigger a second pass.
func opsPayload(template string, event opsAlert) ([]byte, error) {
	if strings.TrimSpace(template) == "" {
		template = `{"type":"{{type}}","level":"{{level}}","message":"{{message}}"}`
	}
	var body map[string]any
	if len(template) > 8192 || json.Unmarshal([]byte(template), &body) != nil || len(body) == 0 {
		return nil, errors.New("Webhook 模板须为非空 JSON 对象，最多 8192 字节")
	}
	replace := strings.NewReplacer("{{type}}", event.kind, "{{level}}", opsLevels[event.kind], "{{message}}", event.text)
	var expand func(any) any
	expand = func(v any) any {
		switch x := v.(type) {
		case string:
			return replace.Replace(x)
		case []any:
			for i, item := range x {
				x[i] = expand(item)
			}
		case map[string]any:
			for k, item := range x {
				x[k] = expand(item)
			}
		}
		return v
	}
	return json.Marshal(expand(body))
}

func (a *API) opsRules() opsRules {
	raw, readErr := a.st.GetSetting("alert_routes")
	if readErr != nil {
		return nil
	}
	rules, err := parseOpsRules(raw)
	if err != nil {
		log.Print("ops alert: 分流设置无效，停止推送")
		return nil
	}
	return rules
}
func (a *API) opsTelegramEnabled(kind string, legacy bool) bool {
	r := a.opsRules()
	return r != nil && slices.Contains(r.channels(kind, legacy), "telegram")
}
func (a *API) routeOpsAlert(ctx context.Context, event opsAlert) {
	r := a.opsRules()
	if r == nil || opsLevels[event.kind] == "" {
		return
	}
	for _, channel := range r.channels(event.kind, event.kind == store.AlertRestartLoop) {
		if ctx.Err() != nil {
			return
		}
		switch channel {
		case "telegram":
			// Device-specific Telegram expiry schedules and billing-cycle receipts
			// are sent independently by sweepDeviceNotifications.
			if event.kind == "expiring" || event.kind == "traffic_threshold" {
				continue
			}
			body := event.telegram
			if body == "" {
				body = telegram.Escape(event.text)
			}
			a.deliverOpsMessage(body)
		case "email":
			address, _ := a.st.GetSetting("alert_email")
			if !validEmail(address) || a.sendManualEmail([]string{address}, "轻舟运维告警 · "+event.kind, html.EscapeString(event.text)) != nil {
				log.Printf("ops alert: 邮件未发送，请检查 SMTP 和收件人（%s）", event.kind)
			}
		case "webhook":
			dest, _ := a.st.GetSetting("alert_webhook_url")
			template, _ := a.st.GetSetting("alert_webhook_template")
			if !postOpsWebhook(ctx, dest, template, event, safeFetchClient()) {
				// Never log a transport error: it can contain a provider's secret URL.
				log.Printf("ops alert: Webhook 未送达（%s）", event.kind)
			}
		}
	}
}
func postOpsWebhook(ctx context.Context, dest, template string, event opsAlert, client *http.Client) bool {
	if !validOpsHook(dest) {
		return false
	}
	body, err := opsPayload(template, event)
	if err != nil || len(body) > 128*1024 {
		return false
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, dest, bytes.NewReader(body))
	if err != nil {
		return false
	}
	req.Header.Set("Content-Type", "application/json")
	bounded := *client
	bounded.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	defer bounded.CloseIdleConnections()
	resp, err := bounded.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	return resp.StatusCode >= 200 && resp.StatusCode < 300
}
