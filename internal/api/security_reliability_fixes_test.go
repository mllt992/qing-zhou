package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"gopkg.in/yaml.v3"

	"qingzhou/internal/auth"
	"qingzhou/internal/config"
	"qingzhou/internal/intervalcfg"
	"qingzhou/internal/routing"
	"qingzhou/internal/store"
)

func newTestAPIAndAdmin(t *testing.T) (*API, *store.Store, http.Handler, string) {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	st.SetSecretKey([]byte("test-secret-key-32-bytes-long!!!"))
	if _, err := st.Seed(&config.Config{AdminUsername: "admin", AdminPassword: "adminpassword123"}); err != nil {
		t.Fatal(err)
	}
	secret, _ := st.GetSetting("jwt_secret")
	a := New(st, []byte(secret), nil)
	t.Cleanup(a.Close)
	h := a.Router()

	req := httptest.NewRequest(http.MethodPost, "/api/auth/login",
		strings.NewReader(`{"username":"admin","password":"adminpassword123"}`))
	req.RemoteAddr = "127.0.0.1:12345"
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("admin login failed: %d %s", rec.Code, rec.Body.String())
	}
	var env struct {
		Data struct {
			Token string `json:"token"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil || env.Data.Token == "" {
		t.Fatalf("decode token: %v %s", err, rec.Body.String())
	}
	return a, st, h, env.Data.Token
}

func doAuthedJSON(t *testing.T, h http.Handler, method, target, token string, body any) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatal(err)
		}
	}
	req := httptest.NewRequest(method, target, &buf)
	req.RemoteAddr = "127.0.0.1:12345"
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestTrustedProxiesAndSettingsOptimisticVersion(t *testing.T) {
	a, st, h, tok := newTestAPIAndAdmin(t)

	// 1. Untrusted LAN peer cannot spoof X-Forwarded-For or X-Forwarded-Host.
	untrusted := httptest.NewRequest(http.MethodGet, "/api/health", nil)
	untrusted.RemoteAddr = "10.20.30.40:54321"
	untrusted.Header.Set("X-Forwarded-For", "198.51.100.7")
	untrusted.Header.Set("X-Forwarded-Host", "evil.example")
	untrusted.Header.Set("X-Forwarded-Proto", "https")
	if got := a.clientIP(untrusted); got != "10.20.30.40" {
		t.Fatalf("untrusted peer spoofed clientIP: got %q", got)
	}
	if got := a.publicBase(untrusted); strings.Contains(got, "evil.example") {
		t.Fatalf("untrusted peer spoofed publicBase: got %q", got)
	}

	// 2. Loopback peer is always trusted.
	loopback := httptest.NewRequest(http.MethodGet, "/api/health", nil)
	loopback.RemoteAddr = "127.0.0.1:54321"
	loopback.Header.Set("X-Forwarded-For", "203.0.113.9")
	if got := a.clientIP(loopback); got != "203.0.113.9" {
		t.Fatalf("loopback peer should be trusted: got %q", got)
	}

	// 3. Invalid trusted_proxies value is rejected.
	bad := doAuthedJSON(t, h, http.MethodPut, "/api/admin/settings", tok, map[string]string{
		"trusted_proxies": "not-an-ip",
	})
	if bad.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid trusted_proxies, got %d %s", bad.Code, bad.Body.String())
	}

	// 4. Read current settings version, save valid trusted_proxies, verify live trust.
	g1 := doAuthedJSON(t, h, http.MethodGet, "/api/admin/settings", tok, nil)
	var s1 struct {
		Data map[string]string `json:"data"`
	}
	_ = json.Unmarshal(g1.Body.Bytes(), &s1)
	ver0 := s1.Data["_settings_version"]
	if ver0 == "" {
		t.Fatal("missing _settings_version in GET /api/admin/settings")
	}

	okSave := doAuthedJSON(t, h, http.MethodPut, "/api/admin/settings", tok, map[string]string{
		"_settings_version": ver0,
		"trusted_proxies":   "10.20.30.0/24",
		"site_name":         "轻舟新站",
	})
	if okSave.Code != http.StatusOK {
		t.Fatalf("expected 200 on fresh version save, got %d %s", okSave.Code, okSave.Body.String())
	}
	if got := a.clientIP(untrusted); got != "198.51.100.7" {
		t.Fatalf("configured trusted proxy should now be honored: got %q", got)
	}

	// 5. Stale page using ver0 must fail with 409 Conflict and NOT overwrite site_name.
	stale := doAuthedJSON(t, h, http.MethodPut, "/api/admin/settings", tok, map[string]string{
		"_settings_version": ver0,
		"site_name":         "旧页面覆盖",
	})
	if stale.Code != http.StatusConflict {
		t.Fatalf("expected 409 on stale _settings_version, got %d %s", stale.Code, stale.Body.String())
	}
	if cur, _ := st.GetSetting("site_name"); cur != "轻舟新站" {
		t.Fatalf("stale write mutated site_name to %q", cur)
	}
}

func TestBackupSecretIsolationAndMCPAuditRetentionControls(t *testing.T) {
	_, st, h, tok := newTestAPIAndAdmin(t)

	// Store S3 backup config directly; generic settings API must mask it and refuse writes.
	if err := st.SetSetting("backup_s3_config", `{"endpoint":"https://s3.example","bucket":"b","access_key_id":"ak","secret_access_key":"super-secret"}`); err != nil {
		t.Fatal(err)
	}
	g := doAuthedJSON(t, h, http.MethodGet, "/api/admin/settings", tok, nil)
	if strings.Contains(g.Body.String(), "super-secret") || strings.Contains(g.Body.String(), "enc:v1:") {
		t.Fatalf("GET /api/admin/settings leaked backup_s3_config: %s", g.Body.String())
	}
	_ = doAuthedJSON(t, h, http.MethodPut, "/api/admin/settings", tok, map[string]string{
		"backup_s3_config": "tampered",
	})
	if got, _ := st.GetSetting("backup_s3_config"); !strings.Contains(got, "super-secret") {
		t.Fatalf("PUT /api/admin/settings overwrote immutable backup_s3_config: %q", got)
	}

	// MCP audit log enable/retention/clear controls.
	now := time.Now()
	if err := st.InsertMCPAuditLog(store.MCPAuditLog{
		ToolName:  "diagnose_panel",
		CreatedAt: now.AddDate(0, 0, -45).Unix(),
	}); err != nil {
		t.Fatal(err)
	}
	if err := st.InsertMCPAuditLog(store.MCPAuditLog{
		ToolName:  "list_routing_policies",
		CreatedAt: now.Unix(),
	}); err != nil {
		t.Fatal(err)
	}
	if err := st.PruneMCPAuditLogs(now); err != nil {
		t.Fatal(err)
	}
	rows, total, err := st.ListMCPAuditLogs(50, 0, "")
	if err != nil || total != 1 || len(rows) != 1 || rows[0].ToolName != "list_routing_policies" {
		t.Fatalf("expected 1 recent audit row after 30d prune, got total=%d rows=%+v err=%v", total, rows, err)
	}

	// Disable logging -> new inserts are ignored.
	_ = st.SetSetting(store.SettingMCPAuditEnabled, "false")
	_ = st.InsertMCPAuditLog(store.MCPAuditLog{ToolName: "should_not_log"})
	_, total, _ = st.ListMCPAuditLogs(50, 0, "")
	if total != 1 {
		t.Fatalf("expected disabled audit log to skip insert, got total=%d", total)
	}

	// API token must NOT be allowed to clear audit logs.
	adminUser, _ := st.UserByUsername("admin")
	plainTok, _, err := st.CreateAPIToken("ops", []string{"mcp:read", "mcp:settings"}, adminUser.ID, 0)
	if err != nil {
		t.Fatal(err)
	}
	denied := doAuthedJSON(t, h, http.MethodDelete, "/api/admin/mcp/audit-logs", plainTok, nil)
	if denied.Code != http.StatusForbidden {
		t.Fatalf("expected API token DELETE /api/admin/mcp/audit-logs to be 403, got %d", denied.Code)
	}

	// JWT admin CAN clear audit logs.
	cleared := doAuthedJSON(t, h, http.MethodDelete, "/api/admin/mcp/audit-logs", tok, nil)
	if cleared.Code != http.StatusOK {
		t.Fatalf("expected JWT admin clear 200, got %d %s", cleared.Code, cleared.Body.String())
	}
	_, total, _ = st.ListMCPAuditLogs(50, 0, "")
	if total != 0 {
		t.Fatalf("expected 0 audit rows after clear, got %d", total)
	}
}

func TestAlertScheduleDecoupledFromHourlyPrune(t *testing.T) {
	a, st, _, _ := newTestAPIAndAdmin(t)
	if got := alertCheckInterval(st); got != time.Minute {
		t.Fatalf("default alertCheckInterval = %v, want 1m", got)
	}
	_ = st.SetSetting(intervalcfg.SettingProbeSeconds, "1800")
	if got := alertCheckInterval(st); got != maxAlertCheckInterval {
		t.Fatalf("clamped alertCheckInterval = %v, want %v", got, maxAlertCheckInterval)
	}
	_ = st.SetSetting(intervalcfg.SettingProbeSeconds, "60")

	// Create an offline server and verify 2 consecutive fast alert checks raise the alert.
	svID, err := st.CreateServer(store.Server{
		Name: "edge-1", Host: "198.51.100.2", Port: 22, SSHUser: "root",
		Enabled: true, ProbeEnabled: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	_, _ = st.DB().Exec(`UPDATE servers SET last_seen=? WHERE id=?`, time.Now().Add(-30*time.Minute).Unix(), svID)

	a.runAlertCheckPass(time.Now())
	alerts1, _ := st.ListAlerts(true)
	if len(alerts1) != 0 {
		t.Fatalf("streak=2 should debounce first check, got %+v", alerts1)
	}
	a.runAlertCheckPass(time.Now())
	alerts2, _ := st.ListAlerts(true)
	if len(alerts2) != 1 || alerts2[0].Type != "offline" {
		t.Fatalf("second consecutive check should raise offline alert, got %+v", alerts2)
	}
}

func TestPurchaseEntitlementStatusAndOrdersSummaryOver100(t *testing.T) {
	_, st, h, _ := newTestAPIAndAdmin(t)

	// Create user with plenty of points.
	pwHash, err := auth.HashPassword("pass123456")
	if err != nil {
		t.Fatal(err)
	}
	uid, err := st.CreateUser(store.NewUser{
		Username:      "buyer1",
		Email:         "buyer1@example.com",
		PasswordHash:  pwHash,
		EmailVerified: true,
		Points:        50000,
	})
	if err != nil {
		t.Fatal(err)
	}
	loginRec := doAuthedJSON(t, h, http.MethodPost, "/api/auth/login", "", map[string]string{
		"username": "buyer1", "password": "pass123456",
	})
	var loginEnv struct {
		Data struct {
			Token string `json:"token"`
		} `json:"data"`
	}
	_ = json.Unmarshal(loginRec.Body.Bytes(), &loginEnv)
	userTok := loginEnv.Data.Token

	// Create a plan package and a traffic package.
	planPkgID, err := st.CreatePackage(store.Package{
		Name: "Pro 月付", Type: "plan", PricePoints: 100, TrafficBytes: 10 << 30, DurationDays: 30, Enabled: true, Stock: -1,
	})
	if err != nil {
		t.Fatal(err)
	}
	trafficPkgID, err := st.CreatePackage(store.Package{
		Name: "流量加油包", Type: "traffic", PricePoints: 50, TrafficBytes: 5 << 30, Enabled: true, Stock: -1,
	})
	if err != nil {
		t.Fatal(err)
	}

	plan, err := st.GetPackage(planPkgID)
	if err != nil {
		t.Fatal(err)
	}
	traffic, err := st.GetPackage(trafficPkgID)
	if err != nil {
		t.Fatal(err)
	}
	planQuote := plan.Offer().QuoteVersions[plan.DurationDays]

	// First plan purchase -> active.
	p1 := doAuthedJSON(t, h, http.MethodPost, "/api/user/purchase", userTok, map[string]any{
		"package_id": planPkgID, "idempotency_key": "k-first", "quote_version": planQuote,
	})
	if p1.Code != http.StatusOK {
		t.Fatalf("purchase 1 failed: %d %s", p1.Code, p1.Body.String())
	}
	var r1 struct {
		Data struct {
			OrderID           int64  `json:"order_id"`
			EntitlementStatus string `json:"entitlement_status"`
		} `json:"data"`
	}
	_ = json.Unmarshal(p1.Body.Bytes(), &r1)
	if r1.Data.EntitlementStatus != "active" {
		t.Fatalf("first plan purchase entitlement_status = %q, want active", r1.Data.EntitlementStatus)
	}

	// Repeat purchase of same plan -> queued.
	p2 := doAuthedJSON(t, h, http.MethodPost, "/api/user/purchase", userTok, map[string]any{
		"package_id": planPkgID, "idempotency_key": "k-second", "quote_version": planQuote,
	})
	var r2 struct {
		Data struct {
			OrderID           int64  `json:"order_id"`
			EntitlementStatus string `json:"entitlement_status"`
		} `json:"data"`
	}
	_ = json.Unmarshal(p2.Body.Bytes(), &r2)
	if r2.Data.EntitlementStatus != "queued" {
		t.Fatalf("repeat plan purchase entitlement_status = %q, want queued", r2.Data.EntitlementStatus)
	}

	// Idempotent retry of second purchase still reports queued.
	p2Retry := doAuthedJSON(t, h, http.MethodPost, "/api/user/purchase", userTok, map[string]any{
		"package_id": planPkgID, "idempotency_key": "k-second",
	})
	var r2Retry struct {
		Data struct {
			EntitlementStatus string `json:"entitlement_status"`
		} `json:"data"`
	}
	_ = json.Unmarshal(p2Retry.Body.Bytes(), &r2Retry)
	if r2Retry.Data.EntitlementStatus != "queued" {
		t.Fatalf("idempotent retry entitlement_status = %q, want queued", r2Retry.Data.EntitlementStatus)
	}

	// Traffic purchase -> pool.
	p3 := doAuthedJSON(t, h, http.MethodPost, "/api/user/purchase", userTok, map[string]any{
		"package_id": trafficPkgID, "idempotency_key": "k-pool", "quote_version": traffic.Offer().QuoteVersions[0],
	})
	var r3 struct {
		Data struct {
			EntitlementStatus string `json:"entitlement_status"`
		} `json:"data"`
	}
	_ = json.Unmarshal(p3.Body.Bytes(), &r3)
	if r3.Data.EntitlementStatus != "pool" {
		t.Fatalf("traffic purchase entitlement_status = %q, want pool", r3.Data.EntitlementStatus)
	}

	// Seed 102 additional synthetic orders (total 105: 103 paid + 2 refunded) spanning >100 boundary.
	now := time.Now().Unix()
	for i := 0; i < 100; i++ {
		_, err := st.DB().Exec(`INSERT INTO orders (user_id, package_id, package_snapshot, price_points, status, created_at)
			VALUES (?, ?, '{"name":"历史包","type":"traffic"}', 10, 'success', ?)`, uid, trafficPkgID, now-40*86400)
		if err != nil {
			t.Fatal(err)
		}
	}
	for i := 0; i < 2; i++ {
		_, err := st.DB().Exec(`INSERT INTO orders (user_id, package_id, package_snapshot, price_points, status, refunded_points, created_at)
			VALUES (?, ?, '{"name":"已退包","type":"plan"}', 80, 'refunded', 60, ?)`, uid, planPkgID, now-5*86400)
		if err != nil {
			t.Fatal(err)
		}
	}

	// Summary + pagination endpoint returns full-history aggregates (105 total, spend = 100+100+50 + 100*10 = 1250).
	ordRec := doAuthedJSON(t, h, http.MethodGet, "/api/user/orders?summary=1&page=6&page_size=20", userTok, nil)
	if ordRec.Code != http.StatusOK {
		t.Fatalf("orders summary failed: %d %s", ordRec.Code, ordRec.Body.String())
	}
	var ordEnv struct {
		Data struct {
			Orders  []store.Order          `json:"orders"`
			Total   int                    `json:"total"`
			Summary store.UserOrderSummary `json:"summary"`
		} `json:"data"`
	}
	if err := json.Unmarshal(ordRec.Body.Bytes(), &ordEnv); err != nil {
		t.Fatal(err)
	}
	if ordEnv.Data.Total != 105 || len(ordEnv.Data.Orders) != 5 {
		t.Fatalf("expected total=105 and 5 items on page 6, got total=%d len=%d", ordEnv.Data.Total, len(ordEnv.Data.Orders))
	}
	if ordEnv.Data.Summary.TotalOrders != 105 || ordEnv.Data.Summary.TotalSpend != 1250 ||
		ordEnv.Data.Summary.RefundedOrders != 2 || ordEnv.Data.Summary.TotalRefunded != 120 {
		t.Fatalf("unexpected full-history summary: %+v", ordEnv.Data.Summary)
	}
}

func TestAdminUsersPaginationFindsOldAccountBeyond200(t *testing.T) {
	_, st, h, tok := newTestAPIAndAdmin(t)
	now := time.Now().Unix()
	for i := 1; i <= 205; i++ {
		name := fmt.Sprintf("member_%03d", i)
		_, err := st.DB().Exec(`INSERT INTO users (username, email, password_hash, role, status, email_verified, points, created_at, updated_at)
			VALUES (?, ?, 'x', 'user', 'active', 1, ?, ?, ?)`, name, name+"@example.com", i, now+int64(i), now+int64(i))
		if err != nil {
			t.Fatal(err)
		}
	}

	// member_001 is older than the top 200 accounts by ID, yet server-side search must find it.
	rec := doAuthedJSON(t, h, http.MethodGet, "/api/admin/users?page=1&page_size=20&q=member_001", tok, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("paginated admin users failed: %d %s", rec.Code, rec.Body.String())
	}
	var env struct {
		Data struct {
			Items  []map[string]any `json:"items"`
			Total  int              `json:"total"`
			Counts map[string]int   `json:"counts"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatal(err)
	}
	if env.Data.Total != 1 || len(env.Data.Items) != 1 || env.Data.Items[0]["username"] != "member_001" {
		t.Fatalf("expected to find member_001 beyond 200 cap, got total=%d items=%+v", env.Data.Total, env.Data.Items)
	}
	if env.Data.Counts["all"] != 206 { // 205 + admin
		t.Fatalf("expected global count 206, got %+v", env.Data.Counts)
	}
}

func TestRenderHostedFormatsForSurgeClashAndSingbox(t *testing.T) {
	doc := routing.Document{
		Version: 1,
		Rules: []routing.Rule{
			{DomainSuffix: []string{"example.com"}},
			{DomainRegex: []string{"^foo:bar$"}},
			{IPCIDR: []string{"91.108.4.0/22", "2001:db8::/32"}},
			{GeoIP: []string{"cn"}},
			{Geosite: []string{"google"}},
			{Port: []int{443}},
		},
		AdminEntries: []routing.AdminEntry{{Type: "domain_suffix", Value: "example.com"}},
	}
	set := store.HostedRuleSet{Document: doc}

	// Surge .list must emit valid RULE-SET lines with no-resolve.
	surgeRaw, _ := renderHosted(set, "list")
	surgeText := string(surgeRaw)
	for _, want := range []string{
		"DOMAIN-SUFFIX,example.com",
		"IP-CIDR,91.108.4.0/22,no-resolve",
		"IP-CIDR6,2001:db8::/32,no-resolve",
		"GEOIP,cn,no-resolve",
	} {
		if !strings.Contains(surgeText, want) {
			t.Fatalf("hosted Surge .list missing %q:\n%s", want, surgeText)
		}
	}

	// Clash .yaml must parse as valid YAML even with regex containing ':' and emit IP-CIDR6 + no-resolve.
	clashRaw, _ := renderHosted(set, "yaml")
	var parsed struct {
		Payload []string `yaml:"payload"`
	}
	if err := yaml.Unmarshal(clashRaw, &parsed); err != nil {
		t.Fatalf("hosted Clash .yaml is invalid YAML: %v\n%s", err, string(clashRaw))
	}
	joined := strings.Join(parsed.Payload, "\n")
	for _, want := range []string{
		"DOMAIN-REGEX,^foo:bar$",
		"IP-CIDR,91.108.4.0/22,no-resolve",
		"IP-CIDR6,2001:db8::/32,no-resolve",
		"DST-PORT,443",
	} {
		if !strings.Contains(joined, want) {
			t.Fatalf("hosted Clash .yaml missing %q:\n%s", want, joined)
		}
	}

	// sing-box .json must emit clean v2 source rule-set without admin_entries or geosite/geoip fields,
	// and split domain/ip/port into separate ORed rules.
	sbRaw, _ := renderHosted(set, "json")
	var sbDoc map[string]any
	if err := json.Unmarshal(sbRaw, &sbDoc); err != nil {
		t.Fatalf("hosted sing-box .json invalid: %v", err)
	}
	if sbDoc["admin_entries"] != nil {
		t.Fatalf("hosted sing-box .json leaked admin_entries: %s", string(sbRaw))
	}
	if strings.Contains(string(sbRaw), `"geosite"`) || strings.Contains(string(sbRaw), `"geoip"`) {
		t.Fatalf("hosted sing-box .json emitted deprecated geosite/geoip fields: %s", string(sbRaw))
	}
	rules, _ := sbDoc["rules"].([]any)
	if len(rules) != 3 {
		t.Fatalf("expected 3 separate headless rules (domain*, ip_cidr, port), got %d: %s", len(rules), string(sbRaw))
	}
}

func TestSubscriptionETagAnd304AndRevocationSafety(t *testing.T) {
	a, st := newResetSubAPI(t)
	uid, err := st.CreateUser(store.NewUser{Username: "etag-user", PasswordHash: "x", SubToken: "ETAG_TOKEN_1"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := parseSubCustomHeaders("ETag: \"spoof\""); err == nil {
		t.Fatalf("expected custom ETag header to be rejected")
	}

	// 1. First fetch returns 200 with ETag and Cache-Control: no-store.
	r1 := httptest.NewRequest(http.MethodGet, "/sub/ETAG_TOKEN_1?format=clash", nil)
	r1.Header.Set("User-Agent", "mihomo/1.19.0")
	w1 := httptest.NewRecorder()
	a.Router().ServeHTTP(w1, r1)
	if w1.Code != http.StatusOK {
		t.Fatalf("first fetch status = %d, body = %s", w1.Code, w1.Body.String())
	}
	etag1 := w1.Header().Get("ETag")
	if etag1 == "" || !strings.HasPrefix(etag1, `"`) {
		t.Fatalf("expected quoted ETag header, got %q", etag1)
	}
	if got := w1.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q, want no-store", got)
	}

	// 2. Conditional fetch with matching If-None-Match (including W/ weak form) returns 304 and empty body.
	r2 := httptest.NewRequest(http.MethodGet, "/sub/ETAG_TOKEN_1?format=clash", nil)
	r2.Header.Set("User-Agent", "mihomo/1.19.0")
	r2.Header.Set("If-None-Match", "W/"+etag1)
	w2 := httptest.NewRecorder()
	a.Router().ServeHTTP(w2, r2)
	if w2.Code != http.StatusNotModified {
		t.Fatalf("conditional fetch status = %d, want 304", w2.Code)
	}
	if w2.Body.Len() != 0 {
		t.Fatalf("expected empty body on 304, got %d bytes", w2.Body.Len())
	}
	if got := w2.Header().Get("ETag"); got != etag1 {
		t.Fatalf("304 ETag = %q, want %q", got, etag1)
	}
	if got := w2.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("304 Cache-Control = %q, want no-store", got)
	}
	if got := w2.Header().Get("Subscription-Userinfo"); !strings.HasPrefix(got, "upload=") {
		t.Fatalf("304 missing Subscription-Userinfo: %q", got)
	}

	// 3. Changing a template invalidates the cache key and produces a new ETag with 200.
	if err := st.SetSetting("sub_clash_template", "mixed-port: 7899\n"); err != nil {
		t.Fatal(err)
	}
	r3 := httptest.NewRequest(http.MethodGet, "/sub/ETAG_TOKEN_1?format=clash", nil)
	r3.Header.Set("User-Agent", "mihomo/1.19.0")
	r3.Header.Set("If-None-Match", etag1)
	w3 := httptest.NewRecorder()
	a.Router().ServeHTTP(w3, r3)
	if w3.Code != http.StatusOK {
		t.Fatalf("after template change status = %d, want 200", w3.Code)
	}
	etag2 := w3.Header().Get("ETag")
	if etag2 == "" || etag2 == etag1 {
		t.Fatalf("expected new ETag after template change, got %q (old %q)", etag2, etag1)
	}

	// 4. Banned user or invalid token with matching If-None-Match must still return 403/404.
	if _, err := st.DB().Exec(`UPDATE users SET status='banned' WHERE id=?`, uid); err != nil {
		t.Fatal(err)
	}
	rBan := httptest.NewRequest(http.MethodGet, "/sub/ETAG_TOKEN_1?format=clash", nil)
	rBan.Header.Set("If-None-Match", etag2)
	wBan := httptest.NewRecorder()
	a.Router().ServeHTTP(wBan, rBan)
	if wBan.Code != http.StatusForbidden {
		t.Fatalf("banned user with ETag status = %d, want 403", wBan.Code)
	}
	rMissing := httptest.NewRequest(http.MethodGet, "/sub/UNKNOWN_TOKEN?format=clash", nil)
	rMissing.Header.Set("If-None-Match", etag2)
	wMissing := httptest.NewRecorder()
	a.Router().ServeHTTP(wMissing, rMissing)
	if wMissing.Code != http.StatusNotFound {
		t.Fatalf("unknown token with ETag status = %d, want 404", wMissing.Code)
	}
}
