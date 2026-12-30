package api

import (
	"context"
	"io"
	"net"
	"net/http"
	"os"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"

	"qingzhou/frontend"
	"qingzhou/internal/assets"
	"qingzhou/internal/backup"
	"qingzhou/internal/cfdns"
	"qingzhou/internal/mailer"
	"qingzhou/internal/sbctl"
	"qingzhou/internal/sshctl"
	"qingzhou/internal/store"
	"qingzhou/internal/telegram"
	"qingzhou/internal/themes"
	"qingzhou/internal/updater"
)

// RequestTimeout is cooperative: network handlers must honor r.Context().
// ServerWriteTimeout leaves time to return the middleware's 504 and flush gzip,
// including request body reads and TLS setup covered by the server deadline.
const RequestTimeout = 30 * time.Second
const ServerWriteTimeout = RequestTimeout + 15*time.Second

type API struct {
	localInboundHealth inboundHealthState
	sourceClient       *http.Client
	upstreamClient     *http.Client
	pingSlots          chan struct{}
	serverTCPSlots     chan struct{}
	serverTCPRate      *rateLimiter
	serverTCPPerOrigin *rateLimiter
	serverTCPLookup    func(context.Context, string) ([]net.IPAddr, error)
	serverTCPDial      func(context.Context, string, string) (net.Conn, error)
	oauthSlots         chan struct{}
	oauthFinalize      chan struct{}

	st       *store.Store
	secret   []byte
	mailer   *mailer.Mailer // may be nil if SMTP is not configured
	authRL   *rateLimiter
	resendRL *rateLimiter
	probeRL  *rateLimiter // rate limit for agent report endpoint
	subRL    *rateLimiter // subscription-address swaps, per user
	// Old-password attempts on 修改密码, per user. That check is the
	// re-authentication gate in front of a takeover: a stolen session already
	// authenticates the request, so whoever holds it only needs the old password
	// to seize the account permanently — the change kicks every other session,
	// including the real owner's. Unthrottled it was an online brute force with
	// no cost and no trace. See handleChangePassword.
	pwRL *rateLimiter
	// Rebind mail is limited per user and per target address, on its own bucket
	// so it does not share the password-change p<id> key.
	rebindRL   *rateLimiter
	redeemRL   *rateLimiter
	redeemIPRL *rateLimiter

	sbctl *sbctl.Controller // native sing-box orchestrator; nil if not enabled
	// complianceRun overrides how 合规检测 lists sockets on a machine (tests).
	complianceRun   func(ctx context.Context, serverID int64, cmd string) (string, error)
	updater         *updater.Manager // GitHub-release self-updater
	remoteBackup    *backup.Manager
	themes          *themes.Manager
	themeState      *themes.StateStore
	themeHTTPClient *http.Client // optional test override for catalog/ZIP HTTP requests

	linkMu    sync.Mutex
	linkCache map[int64]linkCacheEntry

	// Bounded cache for rendered subscription configs (#222), keyed by a hash
	// of all rendering inputs (links, templates, profile, format, routing bundle).
	subRenderMu    sync.Mutex
	subRenderCache map[string]subRenderCacheEntry

	// In-flight per-node sing-box reinstalls; see nodever_admin.go.
	upgradeMu   sync.Mutex
	upgradeJobs map[int64]*nodeUpgradeJob
	// In-flight remote probe installs/upgrades. Kept separate from sing-box jobs:
	// they manage different services and expose their state on different pages.
	probeUpgradeMu   sync.Mutex
	probeUpgradeJobs map[int64]*nodeUpgradeJob

	// Per-Telegram-user command limiter. The bind token is already gated by
	// resendRL; this one stops a bound chat from hammering /sub.
	tgRL *rateLimiter
	// Per-IP rate limiter for built-in Remote MCP (/mcp).
	mcpRL *rateLimiter
	// Tests observe outbound mail without SMTP. Production leaves this nil.
	outboundMail func(to, subject, html string)
	// Tests replace Telegram I/O; production leaves these nil.
	tgSendFn   func(chatID int64, html string) error
	tgClientFn func(token string) *telegram.Client
	cfClientFn func(token string) *cfdns.Client
	// Tests replace SMTP I/O for manual email broadcasts; production leaves this nil.
	mailSendFn func(to []string, subject, html string) error

	// Where server rows may keep SSH private keys as files. Empty disables the
	// feature; see sshctl/keyfile.go.
	sshKeyDir string
	sshPool   sshctl.Pool

	// Node restart-loop watching (restartalert.go). Both are buffered and both
	// are written to with a non-blocking send, so neither config deployment nor
	// the watcher can ever wait on the one behind it.
	restartCh chan restartEvent
	opsCh     chan opsAlert
	subWatch  subscriptionWatch
	// monitorIntervalCh resets the panel host's local sampler when an admin
	// changes the same cadence remote probes receive. Coalesced and non-blocking.
	monitorIntervalCh chan struct{}
	// alertIntervalCh wakes the fast probe/resource alert evaluator independently
	// of StartLocalMetrics so neither loop consumes the other's wakeup signal.
	alertIntervalCh chan struct{}

	// Runtime trusted-proxy networks (loopback + env + DB trusted_proxies).
	trustedProxyMu   sync.RWMutex
	trustedProxyNets []*net.IPNet
	// Serializes settings optimistic-version checks and writes.
	settingsMu sync.Mutex
}

// SetSSHKeyDir points the panel at the directory holding SSH private key files.
func (a *API) SetSSHKeyDir(dir string) { a.sshKeyDir = dir }

// SetThemesDir attaches the on-disk frontend theme bundle manager.
func (a *API) SetThemesDir(dir, catalogURL string) {
	a.themes = themes.NewManager(dir, catalogURL, func() string {
		if v := os.Getenv("QZ_UPDATE_GITHUB_TOKEN"); v != "" {
			return v
		}
		v, _ := a.st.GetSetting("update_github_token")
		return v
	})
	if a.themeState == nil {
		a.themeState = themes.NewStateStore(a.st)
	}
}

// SetSbController attaches the native sing-box controller so admin changes to
// inbounds/TLS/users can trigger a config rebuild. Safe to leave unset.
func (a *API) SetSbController(c *sbctl.Controller) { a.sbctl = c }

// sbRebuild regenerates and applies the sing-box config if the native
// controller is attached; a no-op otherwise. Errors are returned to the caller.
func (a *API) sbRebuild() error {
	if a.sbctl == nil {
		return nil
	}
	return a.sbctl.Rebuild()
}

// sbRebuildLog triggers a rebuild after an already-committed change, without
// blocking the HTTP response. A full rebuild pushes config to every server over
// SSH (up to 90s per unreachable machine); holding the response open that long
// got cut off by the reverse proxy (「无法加载响应数据」) even though the save
// succeeded. The scheduler coalesces bursts and records a per-target status the
// admin UI can poll; a failed push self-heals on the next controller tick.
func (a *API) sbRebuildLog() {
	// Node / inbound / server changes also affect subscriptions. Flush the
	// 30s link cache even when the sing-box controller is not attached.
	a.invalidateAllLinks()
	if a.sbctl == nil {
		return
	}
	a.sbctl.ScheduleRebuild()
}

// sbSyncInterval is the worst-case delay before a change that doesn't force its
// own rebuild reaches the nodes. Falls back to the controller's own default when
// no controller is attached.
func (a *API) sbSyncInterval() time.Duration {
	if a.sbctl == nil {
		return 10 * time.Minute
	}
	return a.sbctl.SyncInterval()
}

// sbScheduleServer queues an async rebuild of specific servers (0 = local panel),
// deduplicating and invalidating the subscription link cache.
func (a *API) sbScheduleServer(serverIDs ...int64) {
	a.invalidateAllLinks()
	if a.sbctl == nil {
		return
	}
	seen := map[int64]bool{}
	for _, id := range serverIDs {
		if seen[id] {
			continue
		}
		seen[id] = true
		a.sbctl.ScheduleRebuildServer(id)
	}
}

// sbScheduleMixedServers schedules rebuilds only for servers that host enabled
// mixed (HTTP/SOCKS5) inbounds, avoiding restarts on unrelated proxy servers.
func (a *API) sbScheduleMixedServers() {
	inbounds, err := a.st.ListSbInbounds()
	if err != nil {
		a.sbRebuildLog()
		return
	}
	var ids []int64
	for _, ib := range inbounds {
		if ib.Enabled && ib.Type == "mixed" {
			ids = append(ids, ib.ServerID)
		}
	}
	if len(ids) == 0 {
		a.invalidateAllLinks()
		return
	}
	a.sbScheduleServer(ids...)
}

func New(st *store.Store, secret []byte, mail *mailer.Mailer) *API {
	a := &API{
		st: st, secret: secret, mailer: mail,
		sourceClient:       safeFetchClient(),
		upstreamClient:     &http.Client{Timeout: 20 * time.Second},
		pingSlots:          make(chan struct{}, 64),
		serverTCPSlots:     make(chan struct{}, 2),
		serverTCPRate:      newRateLimiter(60, time.Minute),
		serverTCPPerOrigin: newRateLimiter(1, 5*time.Second),
		serverTCPLookup:    net.DefaultResolver.LookupIPAddr,
		serverTCPDial:      (&net.Dialer{}).DialContext,
		oauthSlots:         make(chan struct{}, 8),
		oauthFinalize:      make(chan struct{}, 1),
		authRL:             newRateLimiter(20, time.Minute),   // 20 auth attempts / IP / min
		resendRL:           newRateLimiter(3, 10*time.Minute), // 3 verify resends / user / 10min
		probeRL:            newRateLimiter(60, time.Minute),   // 60 probe reports / IP / min
		redeemRL:           newRateLimiter(10, time.Minute),
		redeemIPRL:         newRateLimiter(100, 10*time.Minute),
		pwRL:               newRateLimiter(5, 10*time.Minute), // 5 修改密码 attempts / user / 10min
		rebindRL:           newRateLimiter(3, 10*time.Minute), // 3 rebind mails / address or user / 10min
		// Each address swap revokes the previous one, so a loop of them — a stuck
		// retry, a double-click, a misbehaving script — leaves the user with a
		// subscription that never stays valid long enough to import. Generous
		// enough that nobody swapping addresses on purpose will notice.
		subRL:             newRateLimiter(5, 10*time.Minute), // 5 address swaps / user / 10min
		tgRL:              newRateLimiter(20, time.Minute),   // 20 bot commands / telegram user / min
		mcpRL:             newRateLimiter(120, time.Minute),  // 120 MCP calls / IP / min
		remoteBackup:      backup.New(st),
		themeState:        themes.NewStateStore(st),
		linkCache:         make(map[int64]linkCacheEntry),
		subRenderCache:    make(map[string]subRenderCacheEntry),
		restartCh:         make(chan restartEvent, restartEventQueue),
		opsCh:             make(chan opsAlert, opsMessageQueue),
		monitorIntervalCh: make(chan struct{}, 1),
		alertIntervalCh:   make(chan struct{}, 1),
	}
	a.refreshTrustedProxies()
	// Self-updater: repo + optional GitHub token come from env or DB settings,
	// falling back to the project's canonical repo.
	a.updater = updater.New(
		func() string {
			// Host-controlled only. The stored setting is read as a legacy
			// fallback but can no longer be written through the settings API
			// (see immutableSettings) — repointing the update source is
			// equivalent to arbitrary code execution on this host.
			if v := os.Getenv("QZ_UPDATE_REPO"); v != "" {
				return v
			}
			v, _ := st.GetSetting("update_repo")
			return v
		},
		func() string {
			if v := os.Getenv("QZ_UPDATE_GITHUB_TOKEN"); v != "" {
				return v
			}
			v, _ := st.GetSetting("update_github_token")
			return v
		},
		st,
	)
	return a
}

func (a *API) notifyRuntimeIntervalsChanged() {
	if a.sbctl != nil {
		a.sbctl.NotifyIntervalsChanged()
	}
	select {
	case a.monitorIntervalCh <- struct{}{}:
	default:
	}
	select {
	case a.alertIntervalCh <- struct{}{}:
	default:
	}
}

// StartRemoteBackups starts the optional R2/S3-compatible scheduled backup loop.
func (a *API) StartRemoteBackups(ctx context.Context) {
	if a.remoteBackup != nil {
		a.remoteBackup.Start(ctx)
	}
}

func (a *API) Router() http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.RequestID)
	// NOTE: middleware.RealIP is intentionally NOT used — it trusts client
	// X-Forwarded-For/X-Real-IP unconditionally, which would let any client spoof
	// its source IP and bypass the per-IP rate limiters. clientIP() honors those
	// headers only from a trusted proxy peer (see trustedproxy.go).
	r.Use(middleware.Recoverer)
	// gzip responses (JSON API + the embedded JS/CSS bundle). Cheap CPU for a large
	// bandwidth win on the small boxes this targets; skips already-compressed types.
	// /sub/ handles its own gzip negotiation so text/yaml (Clash), application/json
	// (sing-box), text/plain (base64/Surge), and q=0 are all handled consistently.
	r.Use(compressExceptSub(5))
	r.Use(requestTimeoutMiddleware(RequestTimeout, themeUploadTimeout))
	// Cap request bodies so an authenticated client can't drive the process into
	// memory pressure with a multi-GB POST. 8 MiB comfortably covers the largest
	// legitimate payload (pasted airport lists / sing-box config templates).
	r.Use(maxBodyMiddleware(8 << 20))

	// Public
	r.Get("/api/health", a.handleHealth)
	r.Get("/api/config", a.handleConfig)
	r.Get("/api/auth/verify", a.handleVerify)
	r.Get("/confirm-email", a.handleEmailChangeForm)
	r.Post("/confirm-email", a.handleVerify)
	r.Get(oauthCallbackPath, a.handleOAuthCallback)
	r.Get("/sub/{token}", a.handleSub)
	r.Get("/sub/{token}/rules/{file}", a.handleHostedRuleSet)

	// Auth POST endpoints — rate limited per IP (brute-force / email-bomb).
	r.Group(func(pub chi.Router) {
		pub.Use(a.limit(a.authRL))
		pub.Post("/api/auth/login", a.handleLogin)
		pub.Post("/api/auth/oauth2/start", a.handleOAuthStart)
		pub.Post("/api/auth/register", a.handleRegister)
		pub.Post("/api/auth/forgot", a.handleForgot)
		pub.Post("/api/auth/reset", a.handleReset)
	})

	// Probe agent endpoints — rate limited, token-authenticated (no JWT).
	r.Group(func(pub chi.Router) {
		pub.Use(a.limit(a.probeRL))
		pub.Post("/api/monitor/report", a.handleMonitorReport)
	})
	r.Get("/api/monitor/agent/{arch}", a.handleDownloadAgent)
	r.Get("/api/monitor/install.sh", a.handleDownloadInstallScript)

	// Public monitoring dashboard (no auth required).
	r.Get("/api/monitor/public", a.handleMonitorPublic)
	r.Get("/api/monitor/public/sparklines", a.handleMonitorPublicSparklines)
	r.Get("/api/monitor/heatmap", a.handleMonitorPublicHeatmap)
	r.Get("/api/monitor/public/health-timeline", a.handlePublicTrafficTimeline)

	// Authenticated (any logged-in user)
	r.Group(func(pr chi.Router) {
		pr.Use(a.authMiddleware)
		pr.Use(a.rejectAPIToken) // API tokens are admin-API only; never /api/user/*
		pr.Get("/api/auth/me", a.handleMe)
		pr.Get("/api/user/profile", a.handleGetProfile)
		pr.Put("/api/user/profile", a.handleUpdateProfile)
		pr.Post("/api/auth/logout", a.handleLogout)
		pr.Get("/api/user/dashboard", a.handleDashboard)
		pr.Get("/api/user/health-timeline", a.handleUserHealthTimeline)
		pr.Get("/api/user/oauth2", a.handleUserOAuth)
		pr.Post("/api/user/oauth2/bind", a.handleOAuthBind)
		pr.Post("/api/user/oauth2/unbind", a.handleOAuthUnbind)
		pr.Get("/api/user/plans", a.handleUserPlans)
		pr.Put("/api/user/plans/{id}/auto-renew", a.handleUserPlanAutoRenew)
		pr.Post("/api/user/plans/{id}/subscription", a.handlePlanPreference)
		pr.Get("/api/user/subscription", a.handleSubscription)
		pr.Get("/api/user/subscription/content", a.handleSubscriptionContent)
		pr.Get("/api/user/preferences", a.handleUserGetPreferences)
		pr.Put("/api/user/preferences", a.handleUserPutPreferences)
		pr.Get("/api/user/notifications", a.handleUserNotifications)
		pr.Post("/api/user/notifications/read", a.handleUserMarkNotificationsRead)
		pr.Get("/api/user/sidebar-indicators", a.handleUserSidebarIndicators)
		pr.Get("/api/user/tickets", a.handleUserListTickets)
		pr.Post("/api/user/tickets", a.handleUserCreateTicket)
		pr.Get("/api/user/tickets/{id}", a.handleUserGetTicket)
		pr.Post("/api/user/tickets/{id}/messages", a.handleUserReplyTicket)
		pr.Post("/api/user/tickets/{id}/close", a.handleUserCloseTicket)
		pr.Get("/api/user/orders/{id}/refund-preview", a.handleUserRefundPreview)
		pr.Post("/api/user/orders/{id}/refund-request", a.handleUserCreateRefundRequest)
		pr.Get("/api/user/refund-requests", a.handleUserListRefundRequests)
		pr.Get("/api/user/routing/library", a.handleUserRoutingLibraryList)
		pr.Get("/api/user/routing/library/submissions", a.handleUserRoutingLibraryOwn)
		pr.Post("/api/user/routing/library/submissions", a.handleUserRoutingLibrarySubmit)
		pr.Get("/api/user/routing/library/{id}/changes", a.handleUserRoutingLibraryChanges)
		pr.Get("/api/user/routing/library/{id}", a.handleUserRoutingLibraryDetail)
		pr.Post("/api/user/routing/library/{id}/install", a.handleUserRoutingLibraryInstall)
		pr.Get("/api/user/routing", a.handleUserRouting)
		pr.Put("/api/user/routing/policies/{id}/pref", a.handleUserRoutingPref)
		pr.Post("/api/user/routing/parse", a.handleAdminRoutingParse)
		pr.Post("/api/user/routing/rules", a.handleUserRoutingCreateRule)
		pr.Post("/api/user/routing/rules/reorder", a.handleUserRoutingReorder)
		pr.Post("/api/user/routing/rules/import", a.handleUserRoutingImport)
		pr.Post("/api/user/routing/rules/import-url", a.handleUserRoutingImportURL)
		pr.Get("/api/user/routing/rules/{id}", a.handleUserRoutingGetRule)
		pr.Put("/api/user/routing/rules/{id}", a.handleUserRoutingUpdateRule)
		pr.Delete("/api/user/routing/rules/{id}", a.handleUserRoutingDeleteRule)
		pr.Get("/api/user/routing/rule-sets/{id}/entries", a.handleUserRoutingEntries)
		pr.Get("/api/user/routing/effective", a.handleUserRoutingEffective)
		pr.Post("/api/user/routing/trace", a.handleUserRoutingTrace)
		pr.Get("/api/user/proxies", a.handleUserProxies)
		pr.Get("/api/user/proxy-account", a.handleUserProxyAccount)
		pr.Put("/api/user/proxy-account", a.handleUpdateUserProxyAccount)
		pr.Put("/api/user/proxies/{bucket}", a.handleUpdateUserProxy)
		pr.Post("/api/user/reset-sub", a.handleResetSub)
		pr.Post("/api/user/reset-node-creds", a.handleResetNodeCreds)
		pr.Get("/api/user/packages", a.handleUserPackages)
		pr.Post("/api/user/purchase", a.handlePurchase)
		pr.Get("/api/user/orders", a.handleUserOrders)
		pr.Get("/api/user/orders/export", a.handleUserOrdersCSV)
		pr.Get("/api/user/points", a.handleUserPoints)
		pr.Get("/api/user/stats/traffic", a.handleUserTrafficStats)
		pr.Post("/api/user/password", a.handleChangePassword)
		pr.Post("/api/user/resend-verify", a.handleResendVerify)
		pr.Post("/api/user/email", a.handleBindEmail)
		pr.Post("/api/user/points/redeem", a.handleRedeemPoints)
		pr.Get("/api/user/notifications/email", a.handleEmailNotifyPrefs)
		pr.Put("/api/user/notifications/email", a.handleEmailNotifyPrefs)
		pr.Get("/api/user/telegram", a.handleUserTelegram)
		pr.Post("/api/user/telegram/bind-token", a.handleTelegramBindToken)
		pr.Post("/api/user/telegram/unbind", a.handleTelegramUnbind)
		pr.Put("/api/user/telegram/notify", a.handleTelegramNotifyPrefs)
		pr.Get("/api/user/announcements", a.handleUserAnnouncements)
		pr.Post("/api/user/announcements/read", a.handleUserMarkAnnouncementsRead)
		pr.Get("/api/help", a.handleHelpDocs)
		pr.Get("/api/user/sessions", a.handleUserSessions)
		pr.Post("/api/user/sessions/{id}/revoke", a.handleUserRevokeSession)
		pr.Get("/api/user/nodes", a.handleUserNodes)
		pr.Get("/api/user/nodes/ping", a.handleUserNodesPing)
		pr.Post("/api/user/nodes/toggle", a.handleUserToggleNode)
		pr.Post("/api/user/nodes/bulk", a.handleUserBulkNodes)
		pr.Post("/api/user/nodes/disable-all", a.handleUserDisableAllNodes)
		pr.Post("/api/user/nodes/enable-all", a.handleUserEnableAllNodes)
	})

	// Admin only
	r.Group(func(ar chi.Router) {
		ar.Use(a.authMiddleware)
		ar.Use(a.resolveAdminSession)
		ar.Use(a.auditAdminWrites)
		ar.Use(a.requireAdmin)
		ar.Use(a.enforceAPITokenScope)
		ar.Get("/api/admin/staff", a.handleStaffAccounts)
		ar.Put("/api/admin/staff/{id}", a.handleSetStaffRole)
		ar.Put("/api/admin/nodes/{id}/enabled", a.handleNodeEnabled)
		ar.Get("/api/admin/tokens", a.handleAdminListAPITokens)
		ar.Post("/api/admin/tokens", a.handleAdminCreateAPIToken)
		ar.Put("/api/admin/tokens/{id}/mcp-scopes", a.handleAdminUpdateMCPTokenScopes)
		ar.Delete("/api/admin/tokens/{id}", a.handleAdminRevokeAPIToken)
		ar.Get("/api/admin/mcp/audit-logs", a.handleAdminMCPAuditLogs)
		ar.Delete("/api/admin/mcp/audit-logs", a.handleAdminClearMCPAuditLogs)
		ar.Get("/api/admin/onboarding", a.handleAdminOnboarding)
		a.registerSetupRoutes(ar)
		ar.Get("/api/admin/settings", a.handleGetSettings)
		ar.With(a.rejectAPIToken, a.requireOAuthAdmin).Get("/api/admin/oauth2", a.handleGetOAuth)
		ar.With(a.rejectAPIToken, a.requireOAuthAdmin).Put("/api/admin/oauth2", a.handlePutOAuth)
		ar.With(a.rejectAPIToken, a.requireOAuthAdmin).Post("/api/admin/oauth2/test", a.handleTestOAuth)
		ar.Put("/api/admin/settings", a.handlePutSettings)
		ar.Get("/api/admin/settings/default-templates", a.handleGetDefaultTemplates)
		ar.Post("/api/admin/settings/test-smtp", a.handleTestSMTP)
		ar.Post("/api/admin/settings/test-telegram", a.handleTestTelegram)
		ar.Post("/api/admin/settings/test-cf-token", a.handleTestCFToken)
		ar.Get("/api/admin/cf/zones", a.handleAdminCFZones)
		ar.Get("/api/admin/ops-recipients", a.handleListOpsRecipients)
		ar.Put("/api/admin/ops-recipients/{id}", a.handleSetOpsRecipient)
		ar.Post("/api/admin/ops-recipients/test", a.handleTestOpsAlert)
		ar.Get("/api/admin/settings/detect-node-host", a.handleDetectNodeHost)
		ar.Post("/api/admin/rebuild", a.handleAdminRebuild)
		ar.Get("/api/admin/backup", a.handleAdminBackup)
		ar.Get("/api/admin/backups/config", a.handleAdminGetBackupConfig)
		ar.Put("/api/admin/backups/config", a.handleAdminPutBackupConfig)
		ar.Post("/api/admin/backups/config/test", a.handleAdminTestBackupConfig)
		ar.Get("/api/admin/backups/schedule", a.handleAdminGetBackupSchedule)
		ar.Put("/api/admin/backups/schedule", a.handleAdminPutBackupSchedule)
		ar.Post("/api/admin/backups", a.handleAdminCreateRemoteBackup)
		ar.Get("/api/admin/backups", a.handleAdminListRemoteBackups)
		ar.Get("/api/admin/backups/{id}/download-url", a.handleAdminRemoteBackupDownload)
		ar.Delete("/api/admin/backups/{id}", a.handleAdminDeleteRemoteBackup)
		// Which sing-box each node runs, plus a per-node reinstall.
		ar.Get("/api/admin/nodes/singbox", a.handleAdminNodeVersions)
		ar.Put("/api/admin/nodes/singbox/local", a.handleLocalSingboxManagement)
		ar.Post("/api/admin/nodes/singbox/refresh", a.handleAdminNodeVersionRefresh)
		ar.Post("/api/admin/nodes/{id}/singbox/upgrade", a.handleAdminNodeSingboxUpgrade)
		ar.Get("/api/admin/update/check", a.handleUpdateCheck)
		ar.Get("/api/admin/update/status", a.handleUpdateStatus)
		ar.Get("/api/admin/update/releases", a.handleUpdateReleases)
		ar.Get("/api/admin/update/snapshots", a.handleUpdateSnapshots)
		ar.Get("/api/admin/update/snapshots/{id}/download", a.handleUpdateSnapshotDownload)
		ar.Get("/api/admin/update/rollback", a.handleUpdateRollbackState)
		ar.Post("/api/admin/update/rollback", a.handleUpdateRollback)
		ar.Post("/api/admin/update/apply", a.handleUpdateApply)
		ar.Get("/api/admin/help", a.handleAdminHelpDocs)
		ar.Get("/api/admin/help/{id}/revisions", a.handleAdminHelpRevisions)
		ar.Get("/api/admin/help/{id}/revisions/{revisionID}", a.handleAdminHelpRevision)
		ar.Post("/api/admin/help", a.handleAdminCreateHelpDoc)
		ar.Put("/api/admin/help/{id}", a.handleAdminUpdateHelpDoc)
		ar.Delete("/api/admin/help/{id}", a.handleAdminDeleteHelpDoc)
		ar.Delete("/api/admin/users/{id}", a.handleAdminDeleteUser)
		ar.Post("/api/admin/users/{id}/points", a.handleAdminRecharge)
		ar.Post("/api/admin/users/{id}/assign-plan", a.handleAdminAssignPlan)
		ar.Post("/api/admin/users/{id}/reset-node-creds", a.handleAdminResetNodeCreds)
		ar.Get("/api/admin/packages", a.handleAdminListPackages)
		ar.Get("/api/admin/package-entitlements", a.handleAdminPackageEntitlements)
		ar.Post("/api/admin/packages", a.handleAdminCreatePackage)
		ar.Post("/api/admin/packages/reorder", a.handleAdminReorderPackages)
		ar.Put("/api/admin/packages/{id}", a.handleAdminUpdatePackage)
		ar.Get("/api/admin/packages/{id}/retire-preview", a.handleAdminPackageRetirePreview)
		ar.Post("/api/admin/packages/{id}/retire", a.handleAdminRetirePackage)
		ar.Post("/api/admin/packages/{id}/enable", a.handleAdminEnablePackage)
		ar.Delete("/api/admin/packages/{id}", a.handleAdminDeletePackage)
		ar.Get("/api/admin/orders", a.handleAdminListOrders)
		ar.Get("/api/admin/users/{id}/orders", a.handleAdminUserOrders)
		ar.Get("/api/admin/users/{id}/plans", a.handleAdminUserPlans)
		ar.Post("/api/admin/users/{id}/plans/{planID}/change", a.handleAdminChangePlan)
		ar.Post("/api/admin/users/{id}/plans/{planID}/entitlement", a.handleAdminEditManualEntitlement)
		ar.Delete("/api/admin/users/{id}/plans/{planID}", a.handleAdminDeleteUserPlan)
		ar.Post("/api/admin/users/{id}/plans/{planID}/traffic", a.handleAdminAdjustUserPlanTraffic)
		ar.Put("/api/admin/users/{id}/plan-lines/advance", a.handleAdminSetLineAdvance)
		ar.Put("/api/admin/users/{id}/plan-lines/monthly", a.handleAdminSetLineMonthly)
		ar.Post("/api/admin/users/{id}/plan-lines/convert", a.handleAdminConvertLine)
		ar.Get("/api/admin/users/{id}/period-resets", a.handleAdminPeriodResets)
		ar.Get("/api/admin/orders/{id}/refund-preview", a.handleAdminRefundPreview)
		ar.Post("/api/admin/orders/{id}/refund", a.handleAdminRefundOrder)
		ar.Delete("/api/admin/orders/{id}", a.handleAdminDeleteOrder)
		ar.Get("/api/admin/refund-requests", a.handleAdminListRefundRequests)
		ar.Post("/api/admin/refund-requests/{id}/approve", a.handleAdminApproveRefundRequest)
		ar.Post("/api/admin/refund-requests/{id}/reject", a.handleAdminRejectRefundRequest)
		ar.With(a.rejectAPIToken).Get("/api/admin/sidebar-indicators", a.handleAdminSidebarIndicators)
		ar.Get("/api/admin/tickets", a.handleAdminListTickets)
		ar.Get("/api/admin/tickets/{id}", a.handleAdminGetTicket)
		ar.Post("/api/admin/tickets/{id}/reply", a.handleAdminReplyTicket)
		ar.Put("/api/admin/tickets/{id}/status", a.handleAdminSetTicketStatus)
		ar.Delete("/api/admin/tickets/{id}", a.handleAdminDeleteTicket)

		// native sing-box (B2): TLS/Reality profiles, inbounds, config preview
		ar.Post("/api/admin/sb/reality-keypair", a.handleAdminRealityKeypair)
		ar.Get("/api/admin/sb/sni-test", a.handleAdminSniTest)
		ar.Get("/api/admin/sb/tls", a.handleAdminListSbTls)
		ar.Post("/api/admin/sb/tls", a.handleAdminSaveSbTls)
		ar.Post("/api/admin/sb/tls/reality", a.handleAdminCreateRealityTls)
		ar.Put("/api/admin/sb/tls/reality/{id}", a.handleAdminUpdateRealityTls)
		ar.Post("/api/admin/sb/tls/self-signed", a.handleAdminSelfSignedCert)
		ar.Post("/api/admin/sb/tls/quick-selfsigned", a.handleAdminQuickSelfSignedTls)
		ar.Post("/api/admin/sb/tls/acme", a.handleAdminAcmeCert)
		ar.Post("/api/admin/sb/tls/cert", a.handleAdminSaveCertTls)
		ar.Post("/api/admin/sb/tls/ech-keygen", a.handleAdminGenerateECHKeypair)
		ar.Post("/api/admin/sb/tls/reorder", a.handleAdminReorderSbTls)
		ar.Put("/api/admin/sb/tls/cert/{id}", a.handleAdminSaveCertTls)
		ar.Put("/api/admin/sb/tls/{id}/name", a.handleAdminRenameSbTls)
		ar.Put("/api/admin/sb/tls/{id}", a.handleAdminSaveSbTls)
		ar.Delete("/api/admin/sb/tls/{id}", a.handleAdminDeleteSbTls)

		// Certificate center: managed, reusable certificates issued on the panel
		// host (DNS-01) and referenced by TLS profiles via cert_id.
		ar.Get("/api/admin/certs", a.handleAdminListCerts)
		ar.Post("/api/admin/certs/acme", a.handleAdminCertAcme)
		ar.Post("/api/admin/certs/paste", a.handleAdminCertPaste)
		ar.Post("/api/admin/certs/self-signed", a.handleAdminCertSelfSigned)
		ar.Post("/api/admin/certs/{id}/renew", a.handleAdminCertRenew)
		ar.Post("/api/admin/certs/{id}/reissue", a.handleAdminCertReissue)
		ar.Get("/api/admin/certs/{id}/export", a.handleAdminExportCert)
		ar.Put("/api/admin/certs/{id}", a.handleAdminUpdateCert)
		ar.Delete("/api/admin/certs/{id}", a.handleAdminDeleteCert)
		ar.Get("/api/admin/sb/egresses", a.handleAdminListSbEgresses)
		ar.Post("/api/admin/sb/egresses", a.handleAdminSaveSbEgress)
		// Before the /{id} routes: chi would otherwise read "parse" as an id.
		ar.Post("/api/admin/sb/egresses/parse", a.handleAdminParseEgressLink)
		ar.Post("/api/admin/sb/egresses/{id}/clone", a.handleAdminCloneSbEgress)
		ar.Put("/api/admin/sb/egresses/{id}", a.handleAdminSaveSbEgress)
		ar.Delete("/api/admin/sb/egresses/{id}", a.handleAdminDeleteSbEgress)
		ar.Post("/api/admin/sb/egresses/{id}/test", a.handleAdminTestSbEgress)
		ar.Get("/api/admin/sb/sync-status", a.handleAdminSbSyncStatus)
		// Re-push config to a machine whose last sync failed. Queued, not awaited.
		ar.Post("/api/admin/sb/resync", a.handleAdminSbResync)
		ar.Post("/api/admin/sb/canary", a.handleAdminSbCanary)
		ar.Post("/api/admin/sb/listener-check", a.handleAdminSbListenerCheck)
		ar.Get("/api/admin/sb/inbounds", a.handleAdminListSbInbounds)
		ar.Post("/api/admin/sb/inbounds", a.handleAdminSaveSbInbound)
		// Before the /{id} routes: chi would otherwise read "reorder" as an id.
		ar.Post("/api/admin/sb/inbounds/reorder", a.handleAdminReorderSbInbounds)
		ar.Put("/api/admin/sb/inbounds/{id}", a.handleAdminSaveSbInbound)
		ar.Put("/api/admin/sb/inbounds/{id}/landing", a.handleAdminAttachSbInboundLanding)
		ar.Delete("/api/admin/sb/inbounds/{id}", a.handleAdminDeleteSbInbound)
		ar.Post("/api/admin/sb/inbounds/{id}/ack-upstream", a.handleAdminAckUpstreamBroken)
		ar.Post("/api/admin/sb/inbounds/{id}/tls-check", a.handleAdminInboundTLSCheck)
		ar.Get("/api/admin/sb/preview", a.handleAdminSbPreview)
		ar.Get("/api/admin/sb/check", a.handleAdminSbCheck)
		ar.Post("/api/admin/compliance/check", a.handleAdminComplianceCheck)
		ar.Get("/api/admin/sb/port-check", a.handleAdminPortCheck)
		ar.Get("/api/admin/sb/import-remote/list-files", a.handleAdminImportRemoteListFiles)
		ar.Get("/api/admin/sb/import-remote/preview", a.handleAdminImportRemotePreview)

		// server management (multi-server sing-box orchestration)
		ar.Get("/api/admin/servers", a.handleAdminListServers)
		ar.Post("/api/admin/servers", a.handleAdminCreateServer)
		// Before /{id}: chi would otherwise parse "reorder" as a server id.
		ar.Post("/api/admin/servers/reorder", a.handleAdminReorderServers)
		ar.Put("/api/admin/servers/{id}", a.handleAdminUpdateServer)
		ar.Delete("/api/admin/servers/{id}", a.handleAdminDeleteServer)
		ar.Post("/api/admin/servers/{id}/test", a.handleAdminTestServer)
		ar.With(a.rejectAPIToken).Post("/api/admin/servers/{id}/tcp-check", a.handleAdminServerTCPCheck)
		ar.Post("/api/admin/servers/{id}/rebuild", a.handleAdminRebuildServer)
		ar.Post("/api/admin/servers/{id}/rebuild/retry", a.handleAdminRetryServerRebuild)
		// Recover from a legitimately changed host key (reinstalled/replaced node).
		ar.Post("/api/admin/servers/{id}/clear-host-key", a.handleAdminClearServerHostKey)
		ar.Post("/api/admin/servers/{id}/dns", a.handleAdminServerCFDNS)
		ar.Delete("/api/admin/servers/{id}/dns", a.handleAdminDeleteServerCFDNS)
		ar.Get("/api/admin/ssh-keys", a.handleAdminListSSHKeys)
		ar.Put("/api/admin/servers/{id}/monitor", a.handleUpdateServerMonitor)
		ar.Put("/api/admin/servers/{id}/traffic-calibration", a.handleCalibrateServerTraffic)

		// monitor probe
		ar.Get("/api/admin/monitor/dashboard", a.handleMonitorDashboard)
		ar.Get("/api/admin/monitor/servers", a.handleMonitorServers)
		ar.Get("/api/admin/monitor/servers/{id}/metrics", a.handleServerMetrics)
		ar.Get("/api/admin/monitor/servers/{id}/traffic-status", a.handleServerTrafficStatus)
		ar.Get("/api/admin/monitor/servers/{id}/traffic-analysis", a.handleServerTrafficAnalysis)
		ar.Get("/api/admin/relay-metering", a.handleGetRelayMetering)
		ar.Get("/api/admin/relay-metering/preflight", a.handleRelayMeteringPreflight)
		ar.Put("/api/admin/relay-metering", a.handlePutRelayMetering)
		ar.Post("/api/admin/relay-metering/credentials", a.handleRelayCredentialChange)
		ar.Post("/api/admin/monitor/servers/{id}/probe/upgrade", a.handleAdminProbeUpgrade)
		ar.Get("/api/admin/monitor/health-timeline", a.handleHealthTimeline)
		ar.Get("/api/admin/monitor/heatmap", a.handleMonitorHeatmap)
		ar.Get("/api/admin/monitor/subscriptions", a.handleSubscriptionWatch)
		ar.Get("/api/admin/monitor/alerts", a.handleMonitorAlerts)
		ar.Get("/api/admin/monitor/alerts/archive-preview", a.handleAlertArchivePreview)
		ar.Put("/api/admin/monitor/alerts/{id}/retention", a.handleAlertRetention)
		ar.Post("/api/admin/monitor/alerts/{id}/read", a.handleMarkAlertRead)
		ar.Post("/api/admin/monitor/alerts/read-all", a.handleMarkAllAlertsRead)

		// nodes / groups / sources (Phase 4.5)
		ar.Get("/api/admin/inbounds", a.handleAdminInbounds)
		ar.Get("/api/admin/routing/library/submissions", a.handleAdminRoutingLibraryList)
		ar.Get("/api/admin/routing/library/submissions/{id}", a.handleAdminRoutingLibraryDetail)
		ar.Post("/api/admin/routing/library/submissions/{id}/review", a.handleAdminRoutingLibraryReview)
		ar.Get("/api/admin/routing/policies", a.handleAdminRoutingPolicies)
		ar.Post("/api/admin/routing/policies", a.handleAdminRoutingCreatePolicy)
		ar.Put("/api/admin/routing/policies/{id}", a.handleAdminRoutingUpdatePolicy)
		ar.Delete("/api/admin/routing/policies/{id}", a.handleAdminRoutingDeletePolicy)
		ar.Post("/api/admin/routing/policies/reorder", a.handleAdminRoutingReorder)
		ar.Post("/api/admin/routing/parse", a.handleAdminRoutingParse)
		ar.Get("/api/admin/routing/rule-sets", a.handleAdminRoutingRuleSets)
		ar.Post("/api/admin/routing/rule-sets/import", a.handleAdminRoutingImport)
		ar.Post("/api/admin/routing/rule-sets/import-url", a.handleAdminRoutingImportURL)
		ar.Get("/api/admin/routing/rule-sets/{id}", a.handleAdminRoutingRuleSet)
		ar.Get("/api/admin/routing/rule-sets/{id}/entries", a.handleAdminRoutingEntries)
		ar.Post("/api/admin/routing/rule-sets/{id}/refresh", a.handleAdminRoutingRefresh)
		ar.Get("/api/admin/routing/presets", a.handleAdminRoutingPresets)
		ar.Post("/api/admin/routing/presets/{key}/enable", a.handleAdminRoutingEnablePreset)
		ar.Post("/api/admin/routing/preview", a.handleAdminRoutingPreview)
		ar.Post("/api/admin/routing/trace", a.handleAdminRoutingTrace)
		ar.Get("/api/admin/routing/settings", a.handleAdminRoutingGetSettings)
		ar.Put("/api/admin/routing/settings", a.handleAdminRoutingPutSettings)
		ar.Get("/api/admin/nodes", a.handleAdminListNodes)
		ar.Post("/api/admin/nodes", a.handleAdminCreateNode)
		ar.Post("/api/admin/nodes/reorder", a.handleAdminReorderNodes)
		ar.Post("/api/admin/nodes/import", a.handleAdminImportNodes)
		ar.Put("/api/admin/nodes/{id}", a.handleAdminUpdateNode)
		ar.Delete("/api/admin/nodes/{id}", a.handleAdminDeleteNode)
		ar.Get("/api/admin/node-groups", a.handleAdminListGroups)
		ar.Post("/api/admin/node-groups", a.handleAdminCreateGroup)
		ar.Post("/api/admin/node-groups/reorder", a.handleAdminReorderNodeGroups)
		ar.Put("/api/admin/node-groups/{id}", a.handleAdminUpdateGroup)
		ar.Delete("/api/admin/node-groups/{id}", a.handleAdminDeleteGroup)
		ar.Get("/api/admin/node-sources", a.handleAdminListSources)
		ar.Post("/api/admin/node-sources", a.handleAdminCreateSource)
		ar.Put("/api/admin/node-sources/{id}", a.handleAdminUpdateSource)
		ar.Post("/api/admin/node-sources/{id}/fetch", a.handleAdminFetchSource)
		ar.Delete("/api/admin/node-sources/{id}", a.handleAdminDeleteSource)

		// users + stats (Phase 5)
		ar.Get("/api/admin/users", a.handleAdminListUsers)
		ar.Post("/api/admin/users", a.handleAdminCreateUser)
		ar.Put("/api/admin/users/{id}", a.handleAdminUpdateUser)
		ar.With(a.rejectAPIToken).Get("/api/admin/users/{id}/profile", a.handleAdminGetUserProfile)

		// user groups — who may buy a package (≠ node-groups above)
		ar.Get("/api/admin/user-groups", a.handleAdminListUserGroups)
		ar.Post("/api/admin/user-groups", a.handleAdminCreateUserGroup)
		ar.Put("/api/admin/user-groups/{id}", a.handleAdminUpdateUserGroup)
		ar.Delete("/api/admin/user-groups/{id}", a.handleAdminDeleteUserGroup)
		ar.Get("/api/admin/user-groups/{id}/candidates", a.handleAdminUserGroupCandidates)
		ar.Get("/api/admin/user-groups/{id}/members", a.handleAdminUserGroupMembers)
		ar.Put("/api/admin/user-groups/{id}/members", a.handleAdminSetUserGroupMembers)
		ar.Get("/api/admin/stats/overview", a.handleAdminOverview)
		ar.Get("/api/admin/stats/traffic", a.handleAdminTrafficStats)
		ar.Get("/api/admin/stats/distribution", a.handleAdminDistribution)
		ar.Get("/api/admin/stats/packages", a.handleAdminPackageStats)
		ar.Get("/api/admin/stats/users", a.handleAdminUserStats)
		ar.Get("/api/admin/stats/user/{id}/traffic", a.handleAdminUserTraffic)
		// 用量分析：多选用户 × 任意时间范围 × 套餐维度
		ar.Get("/api/admin/stats/usage/machine", a.handleAdminMachineUsage)
		ar.Get("/api/admin/stats/usage/nodes", a.handleAdminLogicalNodeUsage)
		ar.Get("/api/admin/stats/audience", a.handleAdminAudience)
		ar.Get("/api/admin/stats/audience/counts", a.handleAdminAudienceCounts)
		ar.Get("/api/admin/stats/usage", a.handleAdminUsage)
		ar.Get("/api/admin/stats/usage/users", a.handleAdminUsageUsers)
		ar.Get("/api/admin/stats/usage/packages", a.handleAdminUsagePackages)

		// Upstream provider accounts are configured and queried only by an admin
		// session. These routes never expose stored credentials.
		ar.Get("/api/admin/upstreams", a.handleAdminGetUpstreams)
		ar.Put("/api/admin/upstreams/{provider}", a.handleAdminPutUpstream)
		ar.Delete("/api/admin/upstreams/{provider}", a.handleAdminDeleteUpstream)
		ar.Post("/api/admin/upstreams/{provider}/refresh", a.handleAdminRefreshUpstream)

		ar.Get("/api/admin/point-codes", a.handleListPointCodes)
		ar.Post("/api/admin/point-codes/generate", a.handleGeneratePointCodes)
		ar.Post("/api/admin/point-codes/disable", a.handleDisablePointCodes)
		ar.Get("/api/admin/code-batches/{kind}/{batch}/export", a.handleCodeBatchCSV)
		ar.Post("/api/admin/code-batches/{kind}/{batch}/disable", a.handleDisableCodeBatch)
		ar.Get("/api/admin/reg-codes", a.handleAdminListRegCodes)
		ar.Get("/api/admin/reg-codes/{id}/uses", a.handleAdminRegCodeUses)
		ar.Post("/api/admin/reg-codes/generate", a.handleAdminGenerateRegCodes)
		ar.Put("/api/admin/reg-codes/{id}", a.handleAdminUpdateRegCode)
		ar.Delete("/api/admin/reg-codes/{id}", a.handleAdminDeleteRegCode)

		ar.Get("/api/admin/announcements", a.handleAdminListAnnouncements)
		ar.Post("/api/admin/announcements", a.handleAdminCreateAnnouncement)
		ar.Put("/api/admin/announcements/{id}", a.handleAdminUpdateAnnouncement)
		ar.Delete("/api/admin/announcements/{id}", a.handleAdminDeleteAnnouncement)

		ar.Get("/api/admin/manual-notifications/users", a.handleAdminManualNotificationUsers)
		ar.Get("/api/admin/manual-notifications/vars", a.handleAdminManualNotificationVars)
		ar.Get("/api/admin/manual-notifications", a.handleAdminListManualNotifications)
		ar.Post("/api/admin/manual-notifications", a.handleAdminCreateManualNotification)
		ar.Get("/api/admin/manual-notifications/{id}", a.handleAdminManualNotificationDetail)

		// Pluggable frontend theme packages (install, trial, activate, rollback, delete)
		ar.Get("/api/admin/site-layout", a.handleAdminSiteLayout)
		ar.Put("/api/admin/site-layout", a.handleAdminSiteLayout)
		ar.Get("/api/admin/themes", a.handleAdminThemesList)
		ar.Get("/api/admin/themes/catalog", a.handleAdminThemesCatalog)
		ar.Post("/api/admin/themes/upload", a.handleAdminThemeUpload)
		ar.Post("/api/admin/themes/install", a.handleAdminThemeInstall)
		ar.Get("/api/admin/themes/install-status", a.handleAdminThemeInstallStatus)
		ar.Post("/api/admin/themes/trial", a.handleAdminThemeStartTrial)
		ar.Delete("/api/admin/themes/trial", a.handleAdminThemeStopTrial)
		ar.Post("/api/admin/themes/activate", a.handleAdminThemeActivate)
		ar.Post("/api/admin/themes/rollback", a.handleAdminThemeRollback)
		ar.Delete("/api/admin/themes/{id}/{version}", a.handleAdminThemeDelete)
	})

	// sing-box one-click install script. Registered explicitly above the SPA
	// catch-all, otherwise `curl https://<panel>/install-singbox.sh | bash` would
	// fall through and pipe index.html into a shell. It is embedded separately
	// from the SPA (internal/assets) so a frontend rebuild can't drop it.
	r.Get("/install-singbox.sh", serveInstallScript)

	// The password-reset link from the email. Registered here for the same
	// reason as the install script: the SPA catch-all below would otherwise
	// swallow it — and did, silently, which is what made 找回密码 a dead end.
	// See handleResetPage.
	r.Get("/reset", a.handleResetPage)

	// Go-embedded emergency theme recovery page (real HTTP path, independent of SPA).
	r.Get(themes.RecoveryPath, a.handleThemeRecoveryPage)
	r.Get("/_qz/routing", a.handleUserRoutingPage)
	r.Get("/_qz/admin/routing", a.handleAdminRoutingPage)
	r.Group(func(pub chi.Router) {
		pub.Use(a.limit(a.authRL))
		pub.Post(themes.RecoveryPath+"/action", a.handleThemeRecoveryAction)
	})

	// Built-in Remote MCP (Streamable HTTP) endpoint for AI ops clients.
	// Registered explicitly above the SPA catch-all.
	r.Handle("/mcp", a.mcpHTTPHandler())

	// Embedded SPA + pluggable versioned theme bundles (must be last).
	// The disguise wrapper only rewrites the HTML shell (tab title + favicon) for
	// anonymous visitors while 访客首页伪装 is on; it grants and blocks nothing.
	r.Handle("/*", a.stealthPageWrapper(themes.NewHTTPHandler(frontend.Handler(), a.themes, a.themeState, a.secret, a.themeTrialAllowed)))

	return r
}

// serveInstallScript serves the embedded sing-box install script.
func serveInstallScript(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/x-shellscript; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store, must-revalidate")
	_, _ = io.WriteString(w, assets.InstallScript())
}

// Close releases background backup workers and idle source connections after
// handlers and sync have drained.
func (a *API) Close() {
	a.sshPool.Close()
	if a.remoteBackup != nil {
		a.remoteBackup.Stop()
	}
	a.sourceClient.CloseIdleConnections()
}
