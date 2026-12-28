package api

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"mime/multipart"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"

	"qingzhou/internal/routing"
	"qingzhou/internal/store"
)

const previewTTL = 10 * time.Minute

type heldPreview struct {
	ID        string
	UserID    int64
	Admin     bool
	Expires   time.Time
	Doc       routing.Document
	Opaque    bool
	Raw       []byte
	Format    string
	SourceURL string
	Result    *routing.ParseResult
}

var importPreviews = struct {
	sync.Mutex
	byUser map[int64][]*heldPreview
}{byUser: map[int64][]*heldPreview{}}

var urlImportTimes = struct {
	sync.Mutex
	byUser map[int64][]time.Time
}{byUser: map[int64][]time.Time{}}

func rememberPreview(userID int64, item *heldPreview) {
	importPreviews.Lock()
	defer importPreviews.Unlock()
	if importPreviews.byUser == nil {
		importPreviews.byUser = map[int64][]*heldPreview{}
	}
	now := time.Now()
	var kept []*heldPreview
	for _, old := range importPreviews.byUser[userID] {
		if old.Expires.After(now) && old.ID != item.ID {
			kept = append(kept, old)
		}
	}
	kept = append(kept, item)
	if len(kept) > 3 {
		kept = kept[len(kept)-3:]
	}
	importPreviews.byUser[userID] = kept
}

func takePreview(userID int64, id string, admin bool) (*heldPreview, error) {
	importPreviews.Lock()
	defer importPreviews.Unlock()
	list := importPreviews.byUser[userID]
	now := time.Now()
	for i, item := range list {
		if item.ID != id || item.Admin != admin {
			continue
		}
		importPreviews.byUser[userID] = append(list[:i], list[i+1:]...)
		if !item.Expires.After(now) {
			return nil, &store.RoutingError{Status: http.StatusGone, Msg: "预览已过期，请重新导入"}
		}
		return item, nil
	}
	return nil, &store.RoutingError{Status: http.StatusGone, Msg: "预览已过期，请重新导入"}
}

func (a *API) handleAdminRoutingImport(w http.ResponseWriter, r *http.Request) {
	a.handleRoutingImport(w, r, true)
}

func (a *API) handleUserRoutingImport(w http.ResponseWriter, r *http.Request) {
	a.handleRoutingImport(w, r, false)
}

func (a *API) handleAdminRoutingImportURL(w http.ResponseWriter, r *http.Request) {
	a.handleRoutingImportURL(w, r, true)
}

func (a *API) handleUserRoutingImportURL(w http.ResponseWriter, r *http.Request) {
	a.handleRoutingImportURL(w, r, false)
}

func (a *API) handleRoutingImport(w http.ResponseWriter, r *http.Request, admin bool) {
	uid := a.routingActor(w, r, admin)
	if uid == 0 {
		return
	}
	if !admin {
		settings, err := a.st.LoadRoutingSettings()
		if err != nil {
			writeRoutingErr(w, err)
			return
		}
		if !settings.UserRulesEnabled {
			fail(w, http.StatusBadRequest, "管理员已关闭自建规则")
			return
		}
		if !settings.UserImportEnabled {
			fail(w, http.StatusBadRequest, "管理员未开启导入")
			return
		}
	}
	body, format, fields, errMsg := readImportBody(r)
	if errMsg != "" {
		fail(w, http.StatusBadRequest, errMsg)
		return
	}
	dry := r.URL.Query().Get("dry_run") == "1" || fields["dry_run"] == "1" || fields["dry_run"] == "true"
	if !dry && fields["preview_id"] != "" {
		a.confirmImport(w, r, uid, admin, fields)
		return
	}
	a.previewImport(w, uid, admin, body, format, "", fields)
}

func (a *API) handleRoutingImportURL(w http.ResponseWriter, r *http.Request, admin bool) {
	uid := a.routingActor(w, r, admin)
	if uid == 0 {
		return
	}
	var req struct {
		Audience json.RawMessage `json:"audience"`
		URL      string          `json:"url"`
		Format   string          `json:"format"`
		DryRun   bool            `json:"dry_run"`
		Preview  string          `json:"preview_id"`
		Name     string          `json:"name"`
		Action   string          `json:"action"`
		Version  int64           `json:"version"`
		Interval int             `json:"refresh_interval"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	settings, err := a.st.LoadRoutingSettings()
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	if !admin {
		if !settings.UserRulesEnabled {
			fail(w, http.StatusBadRequest, "管理员已关闭自建规则")
			return
		}
		if !settings.UserURLImportEnabled {
			fail(w, http.StatusBadRequest, "管理员未开启 URL 导入")
			return
		}
	}
	if req.Preview != "" && !req.DryRun && r.URL.Query().Get("dry_run") != "1" {
		fields := map[string]string{
			"audience": string(req.Audience), "preview_id": req.Preview, "name": req.Name, "action": req.Action,
			"version":          strconv.FormatInt(req.Version, 10),
			"refresh_interval": strconv.Itoa(req.Interval),
		}
		a.confirmImport(w, r, uid, admin, fields)
		return
	}
	maxBytes := settings.Limits.Admin.MaxImportBytes
	perHour := 0
	if !admin {
		maxBytes = settings.Limits.User.MaxImportBytes
		perHour = settings.Limits.User.URLImportsPerHour
		if !allowURLImport(uid, perHour) {
			fail(w, http.StatusTooManyRequests, "URL 导入次数已用完，请一小时后再试")
			return
		}
	}
	body, msg := a.fetchRuleURL(r.Context(), req.URL, maxBytes)
	if msg != "" {
		fail(w, http.StatusBadRequest, msg)
		return
	}
	fields := map[string]string{"name": req.Name, "action": req.Action, "version": strconv.FormatInt(req.Version, 10), "refresh_interval": strconv.Itoa(req.Interval)}
	if r.URL.Query().Get("dry_run") == "1" || req.DryRun {
		a.previewImport(w, uid, admin, body, req.Format, req.URL, fields)
		return
	}
	a.previewImport(w, uid, admin, body, req.Format, req.URL, fields)
}

func (a *API) previewImport(w http.ResponseWriter, uid int64, admin bool, body []byte, format, sourceURL string, fields map[string]string) {
	res := parseImportBytes(body, format)
	id := newPreviewID()
	item := &heldPreview{
		ID: id, UserID: uid, Admin: admin, Expires: time.Now().Add(previewTTL),
		Doc: res.Document, Opaque: res.Opaque, Raw: append([]byte(nil), body...),
		Format: res.Format, SourceURL: sourceURL, Result: res,
	}
	rememberPreview(uid, item)
	dup := map[string]any{}
	if !res.Opaque && !res.Rejected {
		// Duplicate is reported, not blocking, until confirm.
	}
	_ = dup
	_ = fields
	payload := previewPayload(item)
	ok(w, payload)
}

func previewPayload(item *heldPreview) J {
	res := item.Result
	if res == nil {
		res = &routing.ParseResult{}
	}
	return J{
		"preview_id": item.ID, "expires_in": int(time.Until(item.Expires).Seconds()),
		"format": res.Format, "format_confidence": res.FormatConfidence,
		"stats": res.Stats, "by_type": res.ByType, "sample": res.Sample,
		"issues": res.Issues, "warnings": res.Warnings,
		"opaque": item.Opaque, "duplicate_of": nil, "truncated": res.Truncated,
		"rejected": res.Rejected, "reject_reason": res.RejectReason,
	}
}

func (a *API) confirmImport(w http.ResponseWriter, r *http.Request, uid int64, admin bool, fields map[string]string) {
	item, err := takePreview(uid, fields["preview_id"], admin)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	if item.Result != nil && item.Result.Rejected {
		failData(w, http.StatusBadRequest, item.Result.RejectReason, J{"issues": item.Result.Issues})
		return
	}
	version, _ := strconv.ParseInt(fields["version"], 10, 64)
	interval, _ := strconv.Atoi(fields["refresh_interval"])
	in := store.RoutingImport{
		Version: version, Name: fields["name"], Description: fields["description"],
		Action: firstImport(fields["action"], "proxy"), Format: item.Format,
		SourceKind: importKind(item.SourceURL, fields), SourceURL: item.SourceURL,
		RefreshInterval: interval, Document: item.Doc, Opaque: item.Opaque, Raw: item.Raw,
		AllowDuplicate: fields["allow_duplicate"] == "1" || fields["allow_duplicate"] == "true",
	}
	if admin && fields["audience"] != "" {
		var target routing.Audience
		if err := json.Unmarshal([]byte(fields["audience"]), &target); err != nil {
			fail(w, http.StatusBadRequest, "策略适用范围无效")
			return
		}
		in.Audience = &target
	}
	if fields["user_can_toggle"] != "" {
		v := fields["user_can_toggle"] == "1" || fields["user_can_toggle"] == "true"
		in.UserCanToggle = &v
	}
	if fields["default_on"] != "" {
		v := fields["default_on"] != "0" && fields["default_on"] != "false"
		in.DefaultOn = &v
	}
	if !admin {
		in.UserID = uid
	} else {
		in.CreatorUserID = uid
	}
	if in.UserControl == "" && fields["user_control"] != "" {
		in.UserControl = fields["user_control"]
	}
	id, next, err := a.st.ImportRoutingRule(in)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, J{"id": id, "version": next})
}

func importKind(sourceURL string, fields map[string]string) string {
	if sourceURL != "" {
		return "url"
	}
	if fields["filename"] != "" {
		return "file"
	}
	return "text"
}

func firstImport(v, def string) string {
	if strings.TrimSpace(v) == "" {
		return def
	}
	return v
}

func (a *API) handleAdminRoutingRefresh(w http.ResponseWriter, r *http.Request) {
	id, okID := routingID(w, r, "id")
	if !okID {
		return
	}
	item, err := a.st.RoutingURLSet(id)
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	body, msg := a.fetchRuleURL(r.Context(), item.URL, item.MaxBytes)
	if msg != "" {
		_ = a.st.ApplyRoutingFetch(id, nil, item.Format, msg)
		fail(w, http.StatusBadGateway, msg)
		return
	}
	if err := a.st.ApplyRoutingFetch(id, body, item.Format, ""); err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, J{"id": id})
}

func (a *API) fetchRuleURL(ctx context.Context, raw string, maxBytes int) ([]byte, string) {
	if msg := routingURLError(raw); msg != "" {
		return nil, msg
	}
	if maxBytes <= 0 {
		maxBytes = 1 << 20
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, raw, nil)
	if err != nil {
		return nil, "请输入 http:// 或 https:// 开头的地址"
	}
	resp, err := a.sourceClient.Do(req)
	if err != nil {
		if strings.Contains(err.Error(), "拒绝连接到内网地址") {
			return nil, "该地址指向内部网络，不允许导入"
		}
		if errors.Is(err, context.DeadlineExceeded) || strings.Contains(strings.ToLower(err.Error()), "timeout") || strings.Contains(err.Error(), "deadline") {
			return nil, "下载超时（20 秒）"
		}
		return nil, "下载失败：" + err.Error()
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, "下载失败：HTTP " + strconv.Itoa(resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, int64(maxBytes)+1))
	if err != nil {
		return nil, "下载失败：" + err.Error()
	}
	if len(body) > maxBytes {
		mib := maxBytes >> 20
		if mib < 1 {
			return nil, "文件超过 1 MiB"
		}
		return nil, "文件超过 " + strconv.Itoa(mib) + " MiB"
	}
	if strings.HasPrefix(http.DetectContentType(body), "text/html") {
		return nil, "内容看起来是网页，不是规则文件"
	}
	return body, ""
}

func routingURLError(raw string) string {
	raw = strings.TrimSpace(raw)
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return "请输入 http:// 或 https:// 开头的地址"
	}
	host := u.Hostname()
	if strings.EqualFold(host, "localhost") {
		return "该地址指向内部网络，不允许导入"
	}
	if ip := net.ParseIP(host); ip != nil && isInternalIP(ip) {
		return "该地址指向内部网络，不允许导入"
	}
	return ""
}

func allowURLImport(userID int64, perHour int) bool {
	if perHour <= 0 {
		perHour = 10
	}
	urlImportTimes.Lock()
	defer urlImportTimes.Unlock()
	if urlImportTimes.byUser == nil {
		urlImportTimes.byUser = map[int64][]time.Time{}
	}
	now := time.Now()
	cut := now.Add(-time.Hour)
	kept := urlImportTimes.byUser[userID][:0]
	for _, at := range urlImportTimes.byUser[userID] {
		if at.After(cut) {
			kept = append(kept, at)
		}
	}
	if len(kept) >= perHour {
		urlImportTimes.byUser[userID] = kept
		return false
	}
	urlImportTimes.byUser[userID] = append(kept, now)
	return true
}

func parseImportBytes(body []byte, format string) *routing.ParseResult {
	if routing.IsSRS(body) || format == "singbox-srs" || format == "srs" {
		return &routing.ParseResult{
			Format: "singbox-srs", FormatConfidence: "high",
			ByType: map[string]int{}, Sample: []routing.Sample{}, Issues: []routing.Issue{}, Warnings: []routing.Warning{},
			Opaque: true, Stats: routing.Stats{Total: 1, Accepted: 1},
		}
	}
	return routing.Parse(string(body), format)
}

func readImportBody(r *http.Request) ([]byte, string, map[string]string, string) {
	fields := map[string]string{}
	mediaType, params, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err == nil && strings.HasPrefix(mediaType, "multipart/") {
		mr := multipart.NewReader(r.Body, params["boundary"])
		var body []byte
		format := ""
		for {
			part, err := mr.NextPart()
			if errors.Is(err, io.EOF) {
				break
			}
			if err != nil {
				return nil, "", nil, "请求格式错误"
			}
			data, err := io.ReadAll(io.LimitReader(part, (8<<20)+1))
			if err != nil {
				return nil, "", nil, "请求格式错误"
			}
			if len(data) > 8<<20 {
				return nil, "", nil, "文件超过 8 MiB"
			}
			name := part.FormName()
			if name == "file" || name == "text" {
				body = data
				if part.FileName() != "" {
					fields["filename"] = part.FileName()
				}
				continue
			}
			fields[name] = strings.TrimSpace(string(data))
			if name == "format" {
				format = fields[name]
			}
		}
		if format == "" {
			format = fields["format"]
		}
		return body, format, fields, ""
	}
	var req struct {
		Text            string          `json:"text"`
		Format          string          `json:"format"`
		DryRun          bool            `json:"dry_run"`
		Audience        json.RawMessage `json:"audience"`
		PreviewID       string          `json:"preview_id"`
		Name            string          `json:"name"`
		Action          string          `json:"action"`
		Version         int64           `json:"version"`
		Description     string          `json:"description"`
		UserControl     string          `json:"user_control"`
		AllowDuplicate  bool            `json:"allow_duplicate"`
		RefreshInterval int             `json:"refresh_interval"`
		UserCanToggle   *bool           `json:"user_can_toggle"`
		DefaultOn       *bool           `json:"default_on"`
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, (8<<20)+1))
	if err != nil {
		return nil, "", nil, "请求格式错误"
	}
	if err := json.Unmarshal(raw, &req); err != nil {
		return nil, "", nil, "请求格式错误"
	}
	fields["preview_id"] = req.PreviewID
	fields["name"] = req.Name
	fields["action"] = req.Action
	fields["version"] = strconv.FormatInt(req.Version, 10)
	fields["description"] = req.Description
	fields["user_control"] = req.UserControl
	fields["audience"] = string(req.Audience)
	fields["refresh_interval"] = strconv.Itoa(req.RefreshInterval)
	if req.DryRun {
		fields["dry_run"] = "1"
	}
	if req.AllowDuplicate {
		fields["allow_duplicate"] = "1"
	}
	if req.UserCanToggle != nil {
		if *req.UserCanToggle {
			fields["user_can_toggle"] = "true"
		} else {
			fields["user_can_toggle"] = "false"
		}
	}
	if req.DefaultOn != nil {
		if *req.DefaultOn {
			fields["default_on"] = "true"
		} else {
			fields["default_on"] = "false"
		}
	}
	return []byte(req.Text), req.Format, fields, ""
}

func newPreviewID() string {
	var buf [16]byte
	_, _ = rand.Read(buf[:])
	return "pv_" + hex.EncodeToString(buf[:])
}

func (a *API) routingActor(w http.ResponseWriter, r *http.Request, admin bool) int64 {
	if admin {
		uid, _ := r.Context().Value(ctxUserID).(int64)
		if uid <= 0 {
			fail(w, http.StatusUnauthorized, "未登录")
			return 0
		}
		return uid
	}
	u, ok := a.routingUser(w, r)
	if !ok {
		return 0
	}
	return u.ID
}

// StartRoutingRefresh re-fetches URL snapshots whose interval has elapsed.
func (a *API) StartRoutingRefresh(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = time.Hour
	}
	go func() {
		t := time.NewTicker(interval)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				due, err := a.st.ListDueRoutingRefreshes(time.Now().Unix())
				if err != nil {
					continue
				}
				for _, item := range due {
					if ctx.Err() != nil {
						return
					}
					body, msg := a.fetchRuleURL(ctx, item.URL, item.MaxBytes)
					if msg != "" {
						_ = a.st.ApplyRoutingFetch(item.ID, nil, item.Format, msg)
						continue
					}
					_ = a.st.ApplyRoutingFetch(item.ID, body, item.Format, "")
				}
			}
		}
	}()
}

func (a *API) handleAdminRoutingEntries(w http.ResponseWriter, r *http.Request) {
	id, okID := routingID(w, r, "id")
	if !okID {
		return
	}
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	page, err := a.st.RoutingRuleEntries(id, offset, limit, r.URL.Query().Get("q"))
	if err != nil {
		writeRoutingErr(w, err)
		return
	}
	ok(w, page)
}

func (a *API) handleHostedRuleSet(w http.ResponseWriter, r *http.Request) {
	token := chi.URLParam(r, "token")
	file := chi.URLParam(r, "file")
	setID, ext, okFile := splitRuleFile(file)
	if !okFile {
		http.NotFound(w, r)
		return
	}
	u, pid, err := a.st.SubscriptionOwner(token)
	if err != nil || u == nil || u.Status == "banned" {
		http.NotFound(w, r)
		return
	}
	if pid > 0 {
		buckets, err := a.st.ListBuckets(u.ID)
		b := activeLine(buckets, pid)
		if err != nil || b == nil || b.PlanToken != token || !a.userMayReadNodes(u) {
			http.NotFound(w, r)
			return
		}
	}
	set, err := a.st.HostedRuleSetFor(u.ID, setID)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	body, ctype := renderHosted(set, ext)
	if body == nil {
		http.NotFound(w, r)
		return
	}
	sum := set.SHA
	if sum == "" {
		sum = "0"
	}
	etag := `"` + sum + `"`
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "private, max-age=3600")
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("Content-Type", ctype)
	_, _ = w.Write(body)
}

func splitRuleFile(file string) (int64, string, bool) {
	dot := strings.LastIndex(file, ".")
	if dot <= 0 {
		return 0, "", false
	}
	id, err := strconv.ParseInt(file[:dot], 10, 64)
	ext := strings.ToLower(file[dot+1:])
	switch ext {
	case "json", "yaml", "yml", "srs", "txt", "list":
	default:
		return 0, "", false
	}
	if err != nil || id <= 0 {
		return 0, "", false
	}
	return id, ext, true
}

func renderHosted(set store.HostedRuleSet, ext string) ([]byte, string) {
	switch ext {
	case "srs":
		if !set.Opaque || len(set.Raw) == 0 {
			return nil, ""
		}
		return set.Raw, "application/octet-stream"
	case "json":
		if set.Opaque {
			return nil, ""
		}
		if raw := singboxSourceRuleSet(set.Document); len(raw) > 0 {
			return raw, "application/json; charset=utf-8"
		}
		return nil, ""
	case "yaml", "yml":
		if set.Opaque {
			return nil, ""
		}
		return []byte(clashPayload(set.Document)), "text/yaml; charset=utf-8"
	case "txt", "list":
		if set.Opaque {
			return nil, ""
		}
		return []byte(surgeRuleSet(set.Document)), "text/plain; charset=utf-8"
	default:
		return nil, ""
	}
}

func singboxSourceRuleSet(doc routing.Document) []byte {
	var dom, domSuffix, domKeyword, domRegex, ipCIDR, portRange, network []string
	var ports []int
	var extraRules []any
	for _, r := range doc.Rules {
		if r.Type == "logical" || r.Invert {
			if obj := headlessRuleJSON(r); obj != nil {
				extraRules = append(extraRules, obj)
			}
			continue
		}
		// Only group single-family plain rules; keep multi-field rules intact.
		families := 0
		if len(r.Domain)+len(r.DomainSuffix)+len(r.DomainKeyword)+len(r.DomainRegex) > 0 {
			families++
		}
		if len(r.IPCIDR) > 0 {
			families++
		}
		if len(r.Port) > 0 {
			families++
		}
		if len(r.PortRange) > 0 {
			families++
		}
		if len(r.Network) > 0 {
			families++
		}
		if families > 1 {
			if obj := headlessRuleJSON(r); obj != nil {
				extraRules = append(extraRules, obj)
			}
			continue
		}
		dom = append(dom, r.Domain...)
		domSuffix = append(domSuffix, r.DomainSuffix...)
		domKeyword = append(domKeyword, r.DomainKeyword...)
		domRegex = append(domRegex, r.DomainRegex...)
		ipCIDR = append(ipCIDR, r.IPCIDR...)
		ports = append(ports, r.Port...)
		portRange = append(portRange, r.PortRange...)
		network = append(network, r.Network...)
	}
	var rules []any
	domObj := map[string]any{}
	if len(dom) > 0 {
		domObj["domain"] = dom
	}
	if len(domSuffix) > 0 {
		domObj["domain_suffix"] = domSuffix
	}
	if len(domKeyword) > 0 {
		domObj["domain_keyword"] = domKeyword
	}
	if len(domRegex) > 0 {
		domObj["domain_regex"] = domRegex
	}
	if len(domObj) > 0 {
		rules = append(rules, domObj)
	}
	if len(ipCIDR) > 0 {
		rules = append(rules, map[string]any{"ip_cidr": ipCIDR})
	}
	if len(ports) == 1 {
		rules = append(rules, map[string]any{"port": ports[0]})
	} else if len(ports) > 1 {
		rules = append(rules, map[string]any{"port": ports})
	}
	if len(portRange) > 0 {
		rules = append(rules, map[string]any{"port_range": portRange})
	}
	if len(network) > 0 {
		rules = append(rules, map[string]any{"network": network})
	}
	rules = append(rules, extraRules...)
	if len(rules) == 0 {
		return nil
	}
	raw, err := json.Marshal(map[string]any{"version": 2, "rules": rules})
	if err != nil {
		return nil
	}
	return raw
}

func headlessRuleJSON(r routing.Rule) map[string]any {
	if r.Type == "logical" {
		var children []any
		for _, c := range r.Rules {
			if obj := headlessRuleJSON(c); obj != nil {
				children = append(children, obj)
			}
		}
		if len(children) == 0 {
			return nil
		}
		out := map[string]any{"type": "logical", "mode": r.Mode, "rules": children}
		if r.Invert {
			out["invert"] = true
		}
		return out
	}
	obj := map[string]any{}
	if len(r.Domain) > 0 {
		obj["domain"] = r.Domain
	}
	if len(r.DomainSuffix) > 0 {
		obj["domain_suffix"] = r.DomainSuffix
	}
	if len(r.DomainKeyword) > 0 {
		obj["domain_keyword"] = r.DomainKeyword
	}
	if len(r.DomainRegex) > 0 {
		obj["domain_regex"] = r.DomainRegex
	}
	if len(r.IPCIDR) > 0 {
		obj["ip_cidr"] = r.IPCIDR
	}
	if len(r.Port) == 1 {
		obj["port"] = r.Port[0]
	} else if len(r.Port) > 1 {
		obj["port"] = r.Port
	}
	if len(r.PortRange) > 0 {
		obj["port_range"] = r.PortRange
	}
	if len(r.Network) > 0 {
		obj["network"] = r.Network
	}
	if len(obj) == 0 {
		return nil
	}
	if r.Invert {
		obj["invert"] = true
	}
	return obj
}

func surgeRuleSet(doc routing.Document) string {
	var b bytes.Buffer
	for _, sample := range routing.Flatten(doc) {
		val := strings.TrimSpace(sample.Value)
		if val == "" || strings.ContainsAny(val, ",=\n\r#;") {
			continue
		}
		switch sample.Type {
		case "domain":
			b.WriteString("DOMAIN," + val + "\n")
		case "domain_suffix":
			b.WriteString("DOMAIN-SUFFIX," + val + "\n")
		case "domain_keyword":
			b.WriteString("DOMAIN-KEYWORD," + val + "\n")
		case "ip_cidr":
			if strings.Contains(val, ":") {
				b.WriteString("IP-CIDR6," + val + ",no-resolve\n")
			} else {
				b.WriteString("IP-CIDR," + val + ",no-resolve\n")
			}
		case "geoip":
			b.WriteString("GEOIP," + val + ",no-resolve\n")
		}
	}
	return b.String()
}

func clashPayload(doc routing.Document) string {
	var b strings.Builder
	b.WriteString("payload:\n")
	for _, sample := range routing.Flatten(doc) {
		kind, noResolve := clashPayloadKind(sample.Type, sample.Value)
		if kind == "" || strings.ContainsAny(sample.Value, "\r\n,") {
			continue
		}
		val := sample.Value
		if sample.Type == "port_range" {
			val = strings.ReplaceAll(val, ":", "-")
		} else if sample.Type == "network" {
			val = strings.ToUpper(val)
		}
		entry := kind + "," + val
		if noResolve {
			entry += ",no-resolve"
		}
		b.WriteString("  - ")
		b.WriteString(yamlQuoteLine(entry))
		b.WriteByte('\n')
	}
	return b.String()
}

func yamlQuoteLine(s string) string {
	return "'" + strings.ReplaceAll(s, "'", "''") + "'"
}

func clashPayloadKind(kind, value string) (string, bool) {
	switch kind {
	case "domain":
		return "DOMAIN", false
	case "domain_suffix":
		return "DOMAIN-SUFFIX", false
	case "domain_keyword":
		return "DOMAIN-KEYWORD", false
	case "domain_regex":
		return "DOMAIN-REGEX", false
	case "ip_cidr":
		if strings.Contains(value, ":") {
			return "IP-CIDR6", true
		}
		return "IP-CIDR", true
	case "geosite":
		return "GEOSITE", false
	case "geoip":
		return "GEOIP", true
	case "port", "port_range":
		return "DST-PORT", false
	case "network":
		return "NETWORK", false
	default:
		return "", false
	}
}
