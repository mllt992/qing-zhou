// Package sbctl is the orchestration layer for 轻舟's native sing-box (B2). It
// ties the data layer, config generator, process manager and stats client
// together:
//
//   - Rebuild(): entitlement map → config → validate+reload (idempotent; call on
//     any change to users/inbounds/entitlement).
//   - CollectStats(): poll per-user traffic and accumulate it onto users; then
//     a Rebuild drops anyone who just went over quota.
//
// Dependencies are small interfaces so the controller is unit-testable with
// fakes; in production they are *store.Store, *sbproc.Manager and *sbstats.Client.
package sbctl

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"log"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"qingzhou/internal/sbproc"
	"qingzhou/internal/sbstats"
	"qingzhou/internal/sbver"
	"qingzhou/internal/singbox"
	"qingzhou/internal/sshctl"
	"qingzhou/internal/store"
)

// ConfigStore is the data layer the controller needs.
type ConfigStore interface {
	BuildUsersByTag(now int64) (map[string][]singbox.User, error)
	BuildSingboxConfig(base, v2rayListen string, usersByTag map[string][]singbox.User) ([]byte, error)
	BuildSingboxConfigForServer(serverID int64, base, v2rayListen string, usersByTag map[string][]singbox.User) ([]byte, error)
	AddUsageBatchesByServer(sources map[int64]map[string]store.UsageDelta) (int, error)
	ListServers() ([]*store.Server, error)
	GetServer(id int64) (*store.Server, error)
	// The capability probe already runs `sing-box version` on every node; these
	// let it keep what it learned instead of throwing the version away.
	SetNodeSingbox(serverID int64, info sbver.Info) error
	SetNodeSingboxError(serverID int64, msg string) error
}

// Applier validates and reloads a sing-box config (satisfied by *sbproc.Manager).
type Applier interface {
	Apply(config []byte) error
}

// StatsFetcher reads per-user traffic deltas (satisfied by *sbstats.Client).
type StatsFetcher interface {
	QueryUserTraffic(ctx context.Context) (map[string]*sbstats.Traffic, error)
}

// remoteManager keeps the SSH boundary testable without opening real sessions.
type remoteManager interface {
	SupportsStatsAPI(context.Context, *sshctl.ServerConfig) (bool, string, error)
	ForgetSingBoxBin(int64)
	ApplyConfig(context.Context, *sshctl.ServerConfig, []byte) (bool, error)
	DialTunnel(context.Context, *sshctl.ServerConfig, string) (net.Conn, error)
	RunCommand(context.Context, *sshctl.ServerConfig, string) (string, error)
}

// Controller orchestrates config regeneration and stats collection.
type Controller struct {
	st  ConfigStore
	mgr Applier

	// Cached timestamp of the local sing-box version probe; see version.go.
	localVerMu  sync.Mutex
	localVerAt  time.Time
	stats       StatsFetcher
	baseConfig  string
	v2rayListen string
	remoteMgr   remoteManager // SSH manager for remote servers; nil if not configured

	// restartObserver is told about every sing-box restart caused by the PERIODIC
	// sync pass — the ones nobody asked for. Restarts from an admin edit are
	// deliberate and are not reported, so a watcher downstream can treat what it
	// receives as unexplained by definition. nil disables the reporting.
	//
	// Written once during startup wiring, before Run and therefore before any
	// rebuild goroutine exists, so it needs no lock. Not a field to start
	// swapping at runtime.
	restartObserver func(serverID int64, name string)
	// restartPolicy supplies the live admin setting used by both the circuit and
	// the Telegram watcher. circuitOpenChecker restores an open circuit from the
	// persisted alert after a panel restart; circuitObserver reports recovery.
	restartPolicy      func() RestartCircuitPolicy
	circuitOpenChecker func(serverID int64) bool
	circuitObserver    func(RestartCircuitEvent)
	restartCircuit     *restartCircuit

	remoteSlots chan struct{} // shared SSH budget for applies, probes and stats

	// Immutable during each serialized rebuild, including its apply goroutines.
	coreRequirements  map[int64]store.RelayCoreRequirements
	coreDependencies  map[int64][]int64
	coreSnapshotKnown bool
	visionRequired    map[int64]*store.Server
	visionBlocked     map[int64]error

	mu      sync.Mutex // serializes Rebuild
	statsMu sync.Mutex // one authoritative collector per process

	// syncInterval is the period of the Run loop in nanoseconds, published for
	// callers that let a change ride that pass instead of forcing a rebuild. Zero
	// until Run starts.
	//
	// Deliberately NOT guarded by mu: mu is held for a whole rebuild, SSH pushes
	// to every server included, and a read of one int must not queue behind that
	// — the HTTP handler that quotes this interval would block for the length of
	// a rebuild and could outlive its own request timeout.
	syncInterval atomic.Int64
	// intervalWake lets the settings API reset the live timer immediately after
	// an administrator changes the cadence. Buffered/coalesced: the newest
	// database values are read when Run receives it, so ten rapid saves need one
	// wake-up rather than ten heavyweight passes.
	intervalWake chan struct{}

	// desiredHash makes the minute-level quota pass cheap: generated bytes that
	// are identical to the last successfully checked/applied bytes need no SSH.
	// A slower reconciliation pass deliberately bypasses this cache to verify
	// the remote file and systemd state.
	desiredMu            sync.Mutex
	desiredHash          map[int64][sha256.Size]byte
	restoredRejectedHash map[int64][sha256.Size]byte // guarded by desiredMu
	visionRetry          map[int64]bool              // guarded by desiredMu; recheck health after gate failure

	// restartFailed tracks servers whose last local systemctl restart errored, so
	// applyLocal retries instead of short-circuiting on the already-swapped config
	// file. Keyed by server id; guarded separately from mu because applyLocal also
	// runs from the per-server goroutines RebuildServer fans out.
	restartMu     sync.Mutex
	restartFailed map[int64]bool

	// statsCap caches whether each remote node's sing-box has the v2ray_api
	// plugin. A node without it must not receive an experimental.v2ray_api block
	// (`sing-box check` would reject the config and the panel would stop being
	// able to deploy to that node at all), and must be skipped when collecting
	// stats so it doesn't log a refused connection every minute.
	capMu    sync.Mutex
	statsCap map[int64]statsProbe

	// Async rebuild scheduler: admin-triggered saves push config over SSH (up to
	// 90s per unreachable node), too slow to hold an HTTP response open. The API
	// schedules a rebuild and returns immediately; this coalesces bursts (one
	// in-flight pass + at most one queued follow-up) and records a per-target
	// SyncStatus the UI can poll. See schedule.go.
	schedMu            sync.Mutex
	drainWG            sync.WaitGroup
	schedRunning       bool
	pendingAll         bool
	pendingCanary      int64
	pendingAllRevision uint64
	syncEpoch          string
	pendingServer      map[int64]bool
	pendingStrictRetry map[int64]bool
	syncStatus         map[int64]SyncStatus
	// statusSeq is a monotonic revision stamped onto every SyncStatus write. A
	// full rebuild reports each machine individually while it runs, so drain uses
	// the revision to tell "this machine already has its own result" from "this
	// machine was never reached" — timestamps can't, they share the same second.
	statusSeq uint64
}

// statsProbe is a cached capability answer plus when it was taken.
type statsProbe struct {
	ok bool
	at time.Time
}

// negativeProbeTTL re-probes nodes that answered "no". Upgrading a node's
// sing-box is exactly how an operator fixes an unmeterable node, and without
// an expiry the panel would keep ignoring that node until someone restarted the
// panel or hit 重建 on it — the fix would look like it did nothing.
// A positive answer is kept for the process lifetime: the plugin does not
// disappear from a binary on its own.
const negativeProbeTTL = 15 * time.Minute

// New builds a Controller. baseConfig is the log/dns/route/outbounds template
// JSON; v2rayListen is the gRPC stats listen address embedded into the config.
func New(st ConfigStore, mgr Applier, stats StatsFetcher, baseConfig, v2rayListen string) *Controller {
	return &Controller{
		st: st, mgr: mgr, stats: stats, baseConfig: baseConfig, v2rayListen: v2rayListen,
		restartFailed:  map[int64]bool{},
		remoteSlots:    make(chan struct{}, remoteConcurrency),
		statsCap:       map[int64]statsProbe{},
		pendingServer:  map[int64]bool{},
		syncStatus:     map[int64]SyncStatus{},
		desiredHash:    map[int64][sha256.Size]byte{},
		restartCircuit: newRestartCircuit(),
		intervalWake:   make(chan struct{}, 1),
	}
}

// NotifyIntervalsChanged asks Run to reload its interval provider and reset the
// timer. It is safe before Run starts and never blocks an HTTP settings save.
func (c *Controller) NotifyIntervalsChanged() {
	select {
	case c.intervalWake <- struct{}{}:
	default:
	}
}

// SetRestartObserver registers a callback for restarts caused by the periodic
// pass. It runs on the rebuild goroutine, so it must not block: the alert
// watcher behind it does its own bookkeeping in memory and hands anything
// slower (a DB write, a Telegram push) to its own worker.
func (c *Controller) SetRestartObserver(fn func(serverID int64, name string)) {
	c.restartObserver = fn
}

// SetRestartCircuit wires the live policy, persisted-open check and transition
// observer. The callbacks are installed once at startup.
func (c *Controller) SetRestartCircuit(policy func() RestartCircuitPolicy, open func(int64) bool, observer func(RestartCircuitEvent)) {
	c.restartPolicy = policy
	c.circuitOpenChecker = open
	c.circuitObserver = observer
}

func (c *Controller) currentRestartPolicy() RestartCircuitPolicy {
	if c.restartPolicy != nil {
		p := c.restartPolicy()
		if p.Window > 0 && p.Threshold > 0 {
			return p
		}
	}
	return RestartCircuitPolicy{Enabled: true, Window: 30 * time.Minute, Threshold: 5}
}

// notifyRestart reports one restart, if anyone is listening and this pass was
// the periodic one.
func (c *Controller) notifyRestart(periodic bool, serverID int64, name string) (opened bool, count int) {
	c.recordMeteringRestart(serverID)
	if !periodic {
		return false, 0
	}
	p := c.currentRestartPolicy()
	opened, count = c.restartCircuit.record(serverID, time.Now(), p)
	// Prioritize the state transition over the ordinary sample. Both callbacks
	// are non-blocking, but if the downstream queue has only one slot left the
	// durable circuit alert is more important than its fifth history sample.
	if opened && c.circuitObserver != nil {
		c.circuitObserver(RestartCircuitEvent{ServerID: serverID, Name: name, Open: true, Count: count, Window: p.Window})
	}
	if c.restartObserver != nil {
		c.restartObserver(serverID, name)
	}
	return opened, count
}

func (c *Controller) periodicCircuitError(periodic bool, serverID int64) error {
	if !periodic {
		return nil
	}
	p := c.currentRestartPolicy()
	if !p.Enabled {
		return nil
	}
	if c.restartCircuit.isOpen(serverID) || (c.circuitOpenChecker != nil && c.circuitOpenChecker(serverID)) {
		return circuitOpenError(p)
	}
	return nil
}

func (c *Controller) closeRestartCircuit(serverID int64, name string) {
	wasOpen := c.restartCircuit.close(serverID)
	if c.circuitOpenChecker != nil && c.circuitOpenChecker(serverID) {
		wasOpen = true
	}
	if wasOpen && c.circuitObserver != nil {
		c.circuitObserver(RestartCircuitEvent{ServerID: serverID, Name: name, Open: false})
	}
}

func (c *Controller) desiredNeedsApply(serverID int64, cfg []byte, force bool) bool {
	if force {
		return true
	}
	h := sha256.Sum256(cfg)
	c.desiredMu.Lock()
	defer c.desiredMu.Unlock()
	old, ok := c.desiredHash[serverID]
	return c.visionRetry[serverID] || !ok || old != h
}

func (c *Controller) rememberDesired(serverID int64, cfg []byte) {
	if metering, ok := c.st.(relayMeteringStore); ok {
		if err := metering.RecordRelayConfigApplied(serverID, cfg); err != nil {
			log.Printf("sbctl: could not persist relay readiness for server %d: %v", serverID, err)
			return
		}
	}
	c.desiredMu.Lock()
	c.desiredHash[serverID] = sha256.Sum256(cfg)
	delete(c.restoredRejectedHash, serverID)
	delete(c.visionRetry, serverID)
	c.desiredMu.Unlock()
}

// A failed candidate that had to be rolled back is not a transient polling
// error. The minute reconciler must not restart the working service again
// with the same bytes. Changed intent and explicit manual retries still run.
func (c *Controller) rememberRejectedConfig(serverID int64, cfg []byte, err error) {
	var apply *sbproc.ConfigApplyError
	if !errors.Is(err, sshctl.ErrRejectedBusiness) && (!errors.As(err, &apply) || !apply.Restored) {
		return
	}
	c.desiredMu.Lock()
	defer c.desiredMu.Unlock()
	if c.restoredRejectedHash == nil {
		c.restoredRejectedHash = make(map[int64][sha256.Size]byte)
	}
	c.restoredRejectedHash[serverID] = sha256.Sum256(cfg)
}

func (c *Controller) periodicRejectedConfig(serverID int64, cfg []byte, periodic bool) bool {
	if !periodic {
		return false
	}
	c.desiredMu.Lock()
	defer c.desiredMu.Unlock()
	last, rejected := c.restoredRejectedHash[serverID]
	return rejected && last == sha256.Sum256(cfg)
}

// SetRemoteManager attaches the SSH remote manager for multi-server support.
func (c *Controller) SetRemoteManager(rm *sshctl.RemoteManager) {
	if rm == nil {
		c.remoteMgr = nil
		return
	}
	c.remoteMgr = rm
}

// isLocalHost reports whether host refers to the local machine (loopback or
// an IP assigned to a local interface). This lets the controller apply config
// directly instead of SSH-ing to itself when a server entry happens to point
// at the panel's own host.
func isLocalHost(host string) bool { return isLocalHostContext(context.Background(), host) }

func isLocalHostContext(parent context.Context, host string) bool {
	if parent.Err() != nil {
		return false
	}
	if host == "" || host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	if ip == nil {
		// Bounded: this runs inside Rebuild, which holds c.mu, and before the
		// per-server goroutine fan-out — so an unbounded resolver lookup for one
		// server row stalls the whole rebuild and every admin-triggered
		// RebuildServer queued behind the mutex. The 90s per-server apply timeout
		// sits further down and does not cover this.
		ctx, cancel := context.WithTimeout(parent, 3*time.Second)
		defer cancel()
		addrs, err := net.DefaultResolver.LookupHost(ctx, host)
		if err != nil || len(addrs) == 0 {
			return false
		}
		ip = net.ParseIP(addrs[0])
		if ip == nil {
			return false
		}
	}
	if ip.IsLoopback() {
		return true
	}
	ifaces, err := net.InterfaceAddrs()
	if err != nil {
		return false
	}
	for _, addr := range ifaces {
		if ipnet, ok := addr.(*net.IPNet); ok && ipnet.IP.Equal(ip) {
			return true
		}
	}
	return false
}

// resolveSingBoxBin picks the sing-box binary to use for a local server entry.
// If the server's configured SingBoxBin exists on disk, use it; otherwise
// auto-detect via sbproc.FindSingBoxBin().
func resolveSingBoxBin(configured string) (string, error) {
	if configured != "" {
		if fi, err := os.Stat(configured); err == nil && !fi.IsDir() {
			return configured, nil
		}
	}
	if b := sbproc.FindSingBoxBin(); b != "" {
		return b, nil
	}
	return "", fmt.Errorf("sing-box binary not found; set sing_box_bin or install sing-box in PATH")
}

// applyPanel installs the panel machine's own config, reporting whether
// sing-box was reloaded. Applier itself only returns an error (the test fakes
// implement just that), so the richer answer is taken when the real manager is
// behind the interface.
func (c *Controller) applyPanel(cfg []byte) (bool, error) {
	if !c.LocalManaged() {
		return false, ErrLocalUnmanaged
	}
	return c.applyWithRelayNamespace(context.Background(), store.LocalNodeID, nil, cfg, func(force bool) (bool, error) {
		return c.applyPanelRaw(cfg, force)
	})
}

func (c *Controller) applyPanelRaw(cfg []byte, force bool) (bool, error) {
	if r, ok := c.mgr.(interface {
		ApplyChangedForce([]byte, bool) (bool, error)
	}); ok {
		return r.ApplyChangedForce(cfg, force)
	}
	if r, ok := c.mgr.(interface {
		ApplyChanged([]byte) (bool, error)
	}); ok {
		return r.ApplyChanged(cfg)
	}
	return false, c.mgr.Apply(cfg)
}

// localConfigPath is the file the panel's own sing-box config is installed at,
// or "" when the applier does not expose one (the fakes in tests).
func (c *Controller) localConfigPath() string {
	if p, ok := c.mgr.(interface{ ConfigPath() string }); ok {
		return p.ConfigPath()
	}
	return ""
}

// serverConfigPath is where a server row's config is installed, applying the
// same default the row itself leaves implicit.
func serverConfigPath(sv *store.Server) string {
	if sv.ConfigPath == "" {
		return "/etc/sing-box/config.json"
	}
	return sv.ConfigPath
}

// panelPathConflict rejects a server row that would fight the panel over one
// file.
//
// Rebuild always installs the panel's own config (server_id 0, every inbound)
// at the applier's path. A row that resolves to this same machine and points at
// that same file is a second writer with different content: each pass finds the
// other's bytes, calls that a change, rewrites and restarts sing-box. Both
// applies report success, the config on disk is valid either way, and nothing
// in the logs distinguishes it from ordinary deploys — while every connection on
// the box is cut twice a minute, forever.
//
// Identical bytes are fine and are the tidy shape of this setup (every inbound
// moved onto the row, nothing left at server_id 0), so this compares content
// rather than banning the path outright.
func panelPathConflict(panelPath string, sv *store.Server, serverCfg, panelCfg []byte) error {
	if panelPath == "" || panelCfg == nil {
		return nil
	}
	if filepath.Clean(serverConfigPath(sv)) != filepath.Clean(panelPath) {
		return nil
	}
	if bytes.Equal(serverCfg, panelCfg) {
		return nil
	}
	return fmt.Errorf("配置路径 %s 和面板本机（server_id=0）是同一个文件，但两边生成的配置不一样："+
		"下发后会互相覆盖，sing-box 每轮同步都要重启一次，这台机器上的连接会反复中断。"+
		"请把该机器的入站全部挂到这个节点下，或者给这个节点换一个 config_path", serverConfigPath(sv))
}

// applyLocal writes, validates, and applies a sing-box config on the local
// machine for a server entry that is on the local host (avoiding SSH to self).
// It mirrors sbproc.Manager.Apply but uses the server entry's own config_path
// and systemd_unit instead of the global defaults.
func (c *Controller) applyLocal(sv *store.Server, cfg []byte) (bool, error) {
	return c.applyWithRelayNamespace(context.Background(), sv.ID, sv, cfg, func(force bool) (bool, error) { return c.applyLocalRaw(sv, cfg, force) })
}

func (c *Controller) applyLocalRaw(sv *store.Server, cfg []byte, force bool) (bool, error) {
	bin, err := resolveSingBoxBin(sv.SingBoxBin)
	if err != nil {
		return false, err
	}
	configPath := serverConfigPath(sv)
	unit := sv.SystemdUnit
	if unit == "" {
		unit = "sing-box"
	}

	// No-op when config is byte-identical to what's already live — but not while a
	// restart for this server is still outstanding. The config is swapped before
	// systemctl runs, so matching bytes on disk prove the file landed, not that
	// sing-box came up on it; short-circuiting there would leave the unit down and
	// report success on every tick until an unrelated edit changed the config.
	c.restartMu.Lock()
	pending := c.restartFailed[sv.ID]
	c.restartMu.Unlock()
	previous, existed, err := sbproc.ReadPreviousConfig(configPath)
	if err != nil {
		return false, fmt.Errorf("读取原配置，无法建立回退副本：%w", err)
	}
	if !pending && !force && existed && bytes.Equal(previous, cfg) {
		return false, nil
	}

	// Validate a scratch copy first, then install. The scratch file goes to the
	// temp dir rather than next to the live config: this machine is the panel's
	// own, whose unit mounts /etc read-only for the service, and validating is
	// not worth failing on a directory we have a way to write anyway (see
	// sbproc.WriteConfig, which escapes that sandbox for the install itself).
	if _, err := sbproc.CheckConfig(context.Background(), bin, cfg); err != nil {
		return false, err
	}

	if err := sbproc.WriteConfig(configPath, cfg); err != nil {
		return false, fmt.Errorf("install config: %w", err)
	}

	// Same reason as the SSH path: a restart is the one thing users feel, so it
	// leaves a trace even when it succeeds.
	log.Printf("sbctl: server %d (%s) 配置有变化，已写入 %s 并重启 %s（该节点的连接会断一次）", sv.ID, sv.Name, configPath, unit)

	restart := sbproc.SystemdReload(unit)
	err = restart()
	c.restartMu.Lock()
	if err != nil {
		c.restartFailed[sv.ID] = true
	} else {
		delete(c.restartFailed, sv.ID)
	}
	c.restartMu.Unlock()
	if err != nil {
		return true, sbproc.RestoreAfterConfigFailure(configPath, previous, existed, err, restart)
	}
	return true, nil
}

// statsListenFor returns the v2ray_api listen address to bake into a server's
// config, or "" to omit the block entirely.
//
// The local instance always gets it. A remote node gets it only if its sing-box
// actually has the plugin: probing costs one SSH command, and the result is
// cached, because guessing wrong in the permissive direction breaks config
// deployment to that node permanently.
func (c *Controller) statsListenFor(sv *store.Server) string {
	return c.statsListenForContext(context.Background(), sv)
}

// effectiveBaseConfig reads sb_base_config live from the store so admin edits
// take effect immediately instead of staying pinned to the boot-time snapshot.
func (c *Controller) effectiveBaseConfig() string {
	if gs, ok := c.st.(interface{ GetSetting(string) (string, error) }); ok {
		if v, err := gs.GetSetting("sb_base_config"); err == nil && strings.TrimSpace(v) != "" {
			return v
		}
	}
	if strings.TrimSpace(c.baseConfig) != "" {
		return c.baseConfig
	}
	return singbox.DefaultBaseConfig
}

// ForgetServer purges all in-memory orchestration state for a deleted server so
// it stops appearing in sync-status or leaving stale caches behind.
func (c *Controller) ForgetServer(serverID int64) {
	c.desiredMu.Lock()
	delete(c.desiredHash, serverID)
	delete(c.restoredRejectedHash, serverID)
	delete(c.visionRetry, serverID)
	c.desiredMu.Unlock()

	c.restartMu.Lock()
	delete(c.restartFailed, serverID)
	c.restartMu.Unlock()

	c.capMu.Lock()
	delete(c.statsCap, serverID)
	c.capMu.Unlock()

	c.schedMu.Lock()
	delete(c.pendingServer, serverID)
	delete(c.pendingStrictRetry, serverID)
	delete(c.syncStatus, serverID)
	c.schedMu.Unlock()

	if c.remoteMgr != nil {
		c.remoteMgr.ForgetSingBoxBin(serverID)
	}
}

func (c *Controller) statsListenForContext(ctx context.Context, sv *store.Server) string {
	if sv.ID == 0 {
		return c.v2rayListen
	}
	if isLocalHostContext(ctx, sv.Host) {
		if listen := strings.TrimSpace(sv.V2rayListen); listen != "" {
			return listen
		}
		return c.v2rayListen
	}
	listen := sv.V2rayListen
	if listen == "" {
		return "" // no address configured for this node — nothing to expose
	}
	if !c.statsSupportedContext(ctx, sv) {
		return ""
	}
	return listen
}

// statsSupported reports (and caches) whether a remote node can serve the stats
// API. A probe failure is cached as "no" for this cycle rather than retried in
// line; the next Rebuild re-probes, so a node that was merely unreachable
// recovers on its own.
func (c *Controller) statsSupported(sv *store.Server) bool {
	return c.statsSupportedContext(context.Background(), sv)
}

func (c *Controller) statsSupportedContext(parent context.Context, sv *store.Server) bool {
	c.capMu.Lock()
	if p, seen := c.statsCap[sv.ID]; seen && (p.ok || time.Since(p.at) < negativeProbeTTL) {
		c.capMu.Unlock()
		return p.ok
	}
	c.capMu.Unlock()

	if c.remoteMgr == nil {
		return false
	}
	if err := c.acquireRemote(parent); err != nil {
		return false
	}
	defer c.releaseRemote()
	ctx, cancel := context.WithTimeout(parent, 20*time.Second)
	defer cancel()
	ok, version, err := c.remoteMgr.SupportsStatsAPI(ctx, SSHConfigFor(sv))
	if parent.Err() != nil {
		return false
	}
	// Record what the probe saw either way. This is the panel's only window onto
	// which sing-box a node actually ended up with after the one-line installer,
	// and an operator otherwise has to SSH in to find out.
	if err != nil {
		_ = c.st.SetNodeSingboxError(sv.ID, err.Error())
	} else {
		_ = c.st.SetNodeSingbox(sv.ID, sbver.Parse(version))
	}
	if err != nil {
		log.Printf("sbctl: server %d (%s) stats capability probe failed: %v", sv.ID, sv.Name, err)
		ok = false
	} else if !ok {
		// Include what the probe actually saw: an operator otherwise cannot tell a
		// build that genuinely lacks the plugin from a probe that resolved the
		// wrong binary (or none at all, which prints "unknown").
		log.Printf("sbctl: server %d (%s) sing-box has no v2ray_api plugin — traffic on this node will NOT be metered. `sing-box version` said: %s",
			sv.ID, sv.Name, strings.Join(strings.Fields(version), " "))
	}
	c.capMu.Lock()
	c.statsCap[sv.ID] = statsProbe{ok: ok, at: time.Now()}
	c.capMu.Unlock()
	return ok
}

// forgetStatsCap drops a cached probe result so the next Rebuild re-probes —
// used after a node is edited, since its binary or path may have changed.
func (c *Controller) forgetStatsCap(serverID int64) {
	c.capMu.Lock()
	delete(c.statsCap, serverID)
	c.capMu.Unlock()
}

// invalidateRemoteCaches forces the next operation on a server to rediscover
// both its capabilities and its sing-box path. The RemoteManager is long-lived;
// clearing a short-lived API manager after an upgrade does not touch this cache.
func (c *Controller) invalidateRemoteCaches(serverID int64) {
	c.forgetStatsCap(serverID)
	if c.remoteMgr != nil {
		c.remoteMgr.ForgetSingBoxBin(serverID)
	}
}

// Rebuild regenerates the sing-box config from the current entitlement and
// applies it (validate + reload). Safe to call on every change; serialized.
// When multi-server is configured, it iterates over all enabled remote servers
// in addition to the local instance.
func (c *Controller) Rebuild() error { return c.rebuildUntilStable(false, true) }

// rebuildPeriodic is the timer-driven pass. Restarts it causes are reported to
// the restart observer; restarts from an admin's own edit are not, because a
// node restarting right after someone changed it is the system working.
func (c *Controller) rebuildPeriodic() error { return c.rebuildUntilStable(true, false) }

// reconcilePeriodic bypasses the desired-config cache. It still performs an
// idempotent remote comparison, but verifies the node file and service instead
// of assuming that an unchanged desired hash means the node stayed healthy.
func (c *Controller) reconcilePeriodic() error { return c.rebuildUntilStable(true, true) }

func (c *Controller) rebuild(periodic, forceHealth bool) error {
	return c.rebuildWithCanary(periodic, forceHealth, 0)
}

func (c *Controller) rebuildWithCanary(periodic, forceHealth bool, canary int64) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if err := c.prepareVisionCapabilities(); err != nil {
		return err
	}
	if metering, ok := c.st.(relayMeteringStore); ok {
		if err := metering.PrepareRelayMetering(); err != nil {
			return err
		}
	}

	// Build the entitlement map once (shared across all servers).
	byTag, err := c.st.BuildUsersByTag(time.Now().Unix())
	if err != nil {
		return err
	}

	servers, err := c.st.ListServers()
	if err != nil {
		return fmt.Errorf("读取下发服务器失败: %w", err)
	}
	needs, err := deploymentDependencies(c.st)
	if err != nil {
		return err
	}

	// Apply to local server (server_id=0, the legacy path).
	var lastErr error
	for _, err := range c.visionBlocked {
		lastErr = errors.Join(lastErr, err)
	}
	// record keeps a per-machine outcome alongside the aggregate lastErr. Without
	// it a full rebuild reports one "下发失败" for the whole pass, and the admin
	// UI can only say that *something* failed — not which machine, nor why.
	var warnMu sync.Mutex
	warnings := map[int64]string{}
	setNote := func(id int64, note string) {
		if note == "" {
			return
		}
		warnMu.Lock()
		warnings[id] = note
		warnMu.Unlock()
	}
	record := func(id int64, err error) {
		warnMu.Lock()
		note := warnings[id]
		warnMu.Unlock()
		if err != nil {
			c.setApplyFailure(id, err, note)
			return
		}
		c.setStatusDetail(id, "ok", "", note)
	}
	// Kept for the conflict check below: a server row that lands on this machine
	// and shares this file is a second writer, and the two only coexist while
	// they generate the same bytes.
	var panelCfg []byte
	applyPanel := func() {}
	baseCfg := c.effectiveBaseConfig()
	if c.LocalManaged() {
		if err := c.visionBlocked[store.LocalNodeID]; err != nil {
			record(store.LocalNodeID, err)
		} else if cfg, err := c.st.BuildSingboxConfig(baseCfg, c.v2rayListen, byTag); err != nil {
			lastErr = fmt.Errorf("local build config: %w", err)
			log.Printf("sbctl: local rebuild error: %v", err)
			record(0, lastErr)
		} else {
			cfg, note, qerr := c.stabilizeCertPaths(store.LocalNodeID, nil, cfg, func() ([]byte, error) {
				return c.st.BuildSingboxConfig(baseCfg, c.v2rayListen, byTag)
			})
			if qerr != nil {
				lastErr = fmt.Errorf("local cert path: %w", qerr)
				log.Printf("sbctl: local cert path: %v", qerr)
				record(store.LocalNodeID, lastErr)
				cfg = nil
			} else {
				setNote(store.LocalNodeID, note)
			}
			panelCfg = cfg
			applyPanel = func() {
				if cfg == nil {
					// recorded above
				} else if err := c.periodicCircuitError(periodic, store.LocalNodeID); err != nil {
					lastErr = err
					record(store.LocalNodeID, err)
				} else if !c.desiredNeedsApply(store.LocalNodeID, cfg, forceHealth) {
					// Cached desired bytes are not a fresh health result. Preserve the
					// previous verified status, especially a failed full reconciliation.
				} else if !c.periodicRejectedConfig(store.LocalNodeID, cfg, periodic) {
					restarted, applyErr := c.applyPanel(cfg)
					c.rememberRejectedConfig(store.LocalNodeID, cfg, applyErr)
					opened := false
					if restarted {
						opened, _ = c.notifyRestart(periodic, store.LocalNodeID, store.LocalNodeName)
					}
					if applyErr != nil {
						lastErr = fmt.Errorf("local apply: %w", applyErr)
						if opened {
							lastErr = errors.Join(lastErr, circuitOpenError(c.currentRestartPolicy()))
						}
						log.Printf("sbctl: local apply error: %v", lastErr)
						record(store.LocalNodeID, lastErr)
					} else {
						c.rememberDesired(store.LocalNodeID, cfg)
						if opened {
							lastErr = circuitOpenError(c.currentRestartPolicy())
							record(store.LocalNodeID, lastErr)
						} else {
							record(store.LocalNodeID, nil)
						}
					}
				}
			}
		}
	}
	// Keep the local config available for same-path checks, but defer applying
	// it until any landing servers it depends on have passed verification.
	var wg sync.WaitGroup
	var remoteMu sync.Mutex
	setErr := func(err error) {
		remoteMu.Lock()
		lastErr = err
		remoteMu.Unlock()
	}
	applyServers := func(servers []*store.Server) {
		for _, sv := range servers {
			if !sv.Enabled {
				continue
			}
			if err := c.visionBlocked[sv.ID]; err != nil {
				record(sv.ID, err)
				continue
			}
			cfg, err := c.st.BuildSingboxConfigForServer(sv.ID, baseCfg, c.statsListenFor(sv), byTag)
			if err != nil {
				log.Printf("sbctl: server %d (%s) build config error: %v", sv.ID, sv.Name, err)
				e := fmt.Errorf("生成配置失败: %w", err)
				setErr(fmt.Errorf("server %d build config: %w", sv.ID, err))
				record(sv.ID, e)
				continue
			}
			sv := sv
			if err := c.periodicCircuitError(periodic, sv.ID); err != nil {
				setErr(fmt.Errorf("server %d apply: %w", sv.ID, err))
				record(sv.ID, err)
				continue
			}
			// Do not skip a server whose last status is still "failed" (unless this
			// exact candidate was already rejected on rollback during a periodic pass),
			// otherwise a recovered landing node stays stuck failed and blocks entries.
			staleFailure := c.status(sv.ID).State == "failed" && !c.periodicRejectedConfig(sv.ID, cfg, periodic)
			if !staleFailure && !c.desiredNeedsApply(sv.ID, cfg, forceHealth) {
				// Do not turn a previous health-check failure green merely because
				// this cheap minute pass intentionally skipped the node. Certificate
				// paths are checked only when a push is actually due, so a quiet
				// pass does not open SSH just to stat files.
				continue
			}
			cfg, note, qerr := c.stabilizeCertPaths(sv.ID, sv, cfg, func() ([]byte, error) {
				return c.st.BuildSingboxConfigForServer(sv.ID, baseCfg, c.statsListenFor(sv), byTag)
			})
			if qerr != nil {
				log.Printf("sbctl: server %d (%s) cert path: %v", sv.ID, sv.Name, qerr)
				e := fmt.Errorf("证书路径检查失败: %w", qerr)
				setErr(fmt.Errorf("server %d cert path: %w", sv.ID, qerr))
				record(sv.ID, e)
				continue
			}
			setNote(sv.ID, note)
			if c.periodicRejectedConfig(sv.ID, cfg, periodic) {
				continue
			}
			// Local server entry — apply directly without SSH.
			if isLocalHost(sv.Host) {
				if err := panelPathConflict(c.localConfigPath(), sv, cfg, panelCfg); err != nil {
					log.Printf("sbctl: server %d (%s) %v", sv.ID, sv.Name, err)
					setErr(fmt.Errorf("server %d apply: %w", sv.ID, err))
					record(sv.ID, err)
					continue
				}
				restarted, err := c.applyLocal(sv, cfg)
				c.rememberRejectedConfig(sv.ID, cfg, err)
				opened := false
				if restarted {
					opened, _ = c.notifyRestart(periodic, sv.ID, sv.Name)
				}
				if err != nil {
					e := fmt.Errorf("本机下发失败: %w", err)
					if opened {
						e = errors.Join(e, circuitOpenError(c.currentRestartPolicy()))
					}
					log.Printf("sbctl: server %d (%s) local apply error: %v", sv.ID, sv.Name, e)
					setErr(fmt.Errorf("server %d apply: %w", sv.ID, e))
					record(sv.ID, e)
				} else {
					c.rememberDesired(sv.ID, cfg)
					if opened {
						e := circuitOpenError(c.currentRestartPolicy())
						setErr(fmt.Errorf("server %d apply: %w", sv.ID, e))
						record(sv.ID, e)
						continue
					}
					record(sv.ID, nil)
				}
				continue
			}
			// Remote server — apply via SSH.
			if c.remoteMgr == nil {
				setErr(fmt.Errorf("server %d apply: remote manager not configured", sv.ID))
				record(sv.ID, fmt.Errorf("未配置远程管理器，无法通过 SSH 下发"))
				continue
			}
			// Acquire before spawning: waiting servers do not consume goroutines.
			_ = c.acquireRemote(context.Background())
			wg.Add(1)
			go func(sv *store.Server, cfg []byte) {
				defer wg.Done()
				defer c.releaseRemote()
				// Bound the apply so one unreachable / half-open node can't block on
				// session.Wait() indefinitely and wedge Rebuild (which holds c.mu).
				applyCtx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
				defer cancel()
				restarted, err := c.applyRemoteChecked(applyCtx, sv, cfg, canary == sv.ID)
				c.rememberRejectedConfig(sv.ID, cfg, err)
				opened := false
				if restarted {
					// Every connection on this node was just cut. Say so, once per
					// occurrence: a line that shows up on every pass is a restart loop,
					// and a silent one is how a node ends up cycling for a day before
					// anyone connects the disconnects to the panel.
					log.Printf("sbctl: server %d (%s) 配置有变化，已下发并重启 sing-box（该节点的连接会断一次）", sv.ID, sv.Name)
					opened, _ = c.notifyRestart(periodic, sv.ID, sv.Name)
				}
				if err != nil {
					e := fmt.Errorf("SSH 下发失败: %w", err)
					if opened {
						e = errors.Join(e, circuitOpenError(c.currentRestartPolicy()))
					}
					log.Printf("sbctl: server %d (%s) apply error: %v", sv.ID, sv.Name, e)
					setErr(fmt.Errorf("server %d apply: %w", sv.ID, e))
					record(sv.ID, e)
					return
				}
				c.rememberDesired(sv.ID, cfg)
				if opened {
					e := circuitOpenError(c.currentRestartPolicy())
					setErr(fmt.Errorf("server %d apply: %w", sv.ID, e))
					record(sv.ID, e)
					return
				}
				record(sv.ID, nil)
			}(sv, cfg)
		}
		wg.Wait()
	}
	c.deployInOrder(servers, needs, canary, applyPanel, applyServers, func(id int64, err error) {
		setErr(err)
		record(id, err)
	})

	return lastErr
}

// RebuildServer regenerates and applies the sing-box config for a single
// server. serverID=0 means the local panel server; any other value means a
// server entry — which may be on the local machine (applied directly) or a
// remote host (applied via SSH).
func (c *Controller) RebuildServer(serverID int64) error {
	return c.rebuildServer(serverID, true)
}

func (c *Controller) rebuildServer(serverID int64, allowFullRebuild bool) error {
	if serverID == store.LocalNodeID && !c.LocalManaged() {
		return ErrLocalUnmanaged
	}
	if metering, ok := c.st.(relayMeteringStore); ok && metering.RelayMeteringEnabled() {
		if !allowFullRebuild {
			return ErrSingleServerRetryScope
		}
		c.invalidateRemoteCaches(serverID)
		return c.Rebuild()
	}
	c.mu.Lock()
	defer c.mu.Unlock()

	// This is the admin-triggered path, reached right after a server is edited or
	// its sing-box reinstalled — so re-probe rather than trusting a cached answer
	// about a binary that may have just changed.
	c.invalidateRemoteCaches(serverID)
	if err := c.prepareVisionCapabilities(); err != nil {
		return err
	}
	if err := c.visionBlocked[serverID]; err != nil {
		return err
	}

	byTag, err := c.st.BuildUsersByTag(time.Now().Unix())
	if err != nil {
		return err
	}

	baseCfg := c.effectiveBaseConfig()
	if serverID == 0 {
		// Local server (legacy server_id=0).
		cfg, err := c.st.BuildSingboxConfig(baseCfg, c.v2rayListen, byTag)
		if err != nil {
			return fmt.Errorf("local build config: %w", err)
		}
		cfg, _, err = c.stabilizeCertPaths(store.LocalNodeID, nil, cfg, func() ([]byte, error) {
			return c.st.BuildSingboxConfig(baseCfg, c.v2rayListen, byTag)
		})
		if err != nil {
			return fmt.Errorf("local cert path: %w", err)
		}
		if _, err := c.applyPanel(cfg); err != nil {
			c.rememberRejectedConfig(store.LocalNodeID, cfg, err)
			return fmt.Errorf("local apply: %w", err)
		}
		c.rememberDesired(store.LocalNodeID, cfg)
		c.closeRestartCircuit(store.LocalNodeID, store.LocalNodeName)
		return nil
	}

	// Server entry (server_id > 0) — could be local or remote.
	sv, err := c.st.GetServer(serverID)
	if err != nil {
		return fmt.Errorf("get server %d: %w", serverID, err)
	}
	// GetServer returns (nil, nil) for a missing row. Guard before dereferencing
	// sv — otherwise an inbound whose server_id points to a deleted server panics
	// the whole request (nil pointer) instead of failing cleanly.
	if sv == nil {
		return fmt.Errorf("服务器 %d 不存在（可能已被删除）", serverID)
	}
	if !sv.Enabled {
		log.Printf("sbctl: server %d (%s) is disabled, skipping targeted rebuild", sv.ID, sv.Name)
		return nil
	}
	cfg, err := c.st.BuildSingboxConfigForServer(sv.ID, baseCfg, c.statsListenFor(sv), byTag)
	if err != nil {
		return fmt.Errorf("server %d build config: %w", sv.ID, err)
	}
	cfg, _, err = c.stabilizeCertPaths(sv.ID, sv, cfg, func() ([]byte, error) {
		return c.st.BuildSingboxConfigForServer(sv.ID, baseCfg, c.statsListenFor(sv), byTag)
	})
	if err != nil {
		return fmt.Errorf("server %d cert path: %w", sv.ID, err)
	}

	// If the server is on the local machine, apply directly (no SSH).
	if isLocalHost(sv.Host) {
		panelCfg, err := c.st.BuildSingboxConfig(baseCfg, c.v2rayListen, byTag)
		if err != nil {
			return fmt.Errorf("local build config: %w", err)
		}
		if err := panelPathConflict(c.localConfigPath(), sv, cfg, panelCfg); err != nil {
			return err
		}
		if _, err := c.applyLocal(sv, cfg); err != nil {
			c.rememberRejectedConfig(sv.ID, cfg, err)
			return fmt.Errorf("server %d apply: %w", sv.ID, err)
		}
		c.rememberDesired(sv.ID, cfg)
		c.closeRestartCircuit(sv.ID, sv.Name)
		return nil
	}

	// Remote server — apply via SSH.
	if c.remoteMgr == nil {
		return fmt.Errorf("remote manager not configured")
	}
	_ = c.acquireRemote(context.Background())
	defer c.releaseRemote()
	applyCtx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	restarted, err := c.applyRemoteConfig(applyCtx, sv, cfg)
	if restarted {
		log.Printf("sbctl: server %d (%s) 配置有变化，已下发并重启 sing-box（该节点的连接会断一次）", sv.ID, sv.Name)
	}
	if err != nil {
		c.rememberRejectedConfig(sv.ID, cfg, err)
		return fmt.Errorf("server %d apply: %w", sv.ID, err)
	}
	c.rememberDesired(sv.ID, cfg)
	c.closeRestartCircuit(sv.ID, sv.Name)
	return nil
}

// SSHConfigFor projects a stored server row onto the SSH config the remote
// manager takes.
//
// Exported and single: there used to be four copies of this mapping (two here,
// one in api, two inlined in the remote-import handlers), and a field added to
// the server row reached some of them and silently missed the others. That is
// how you get a node whose "test connection" passes while every config deploy
// fails on it — the two paths were not dialling with the same settings.
func SSHConfigFor(sv *store.Server) *sshctl.ServerConfig {
	return &sshctl.ServerConfig{
		ID: sv.ID, Name: sv.Name, Host: sv.Host, Port: sv.Port,
		SSHUser: sv.SSHUser, SSHKey: sv.SSHKey, SSHKeyPass: sv.SSHKeyPass,
		SSHPassword: sv.SSHPassword, ConfigPath: sv.ConfigPath,
		SystemdUnit: sv.SystemdUnit, SingBoxBin: sv.SingBoxBin,
		V2rayListen: sv.V2rayListen, HostKey: sv.HostKey,
		UseSudo: sv.UseSudo, SudoPassword: sv.SudoPassword,
		SSHKeyPath: sv.SSHKeyPath,
	}
}

// CollectStats polls per-user traffic deltas — from the local sing-box and from
// every enabled remote server — and accumulates them onto users. Returns the
// number of users whose usage changed.
//
// Remote servers each run their own sing-box with their own counters. Polling
// only the local one (which is all this did) meant traffic through any remote
// node was never metered, so quota enforcement never fired there: effectively
// unlimited traffic on every remote node.
//
// A per-identity sum is correct across servers: bucket client_names are globally
// unique, and a user reachable on two nodes should be charged for both.
func (c *Controller) CollectStats(ctx context.Context) (int, error) {
	c.statsMu.Lock()
	defer c.statsMu.Unlock()
	var errs []error
	applied := 0
	if journal, ok := c.st.(interface{ RetryPendingTrafficPolls() (int, error) }); ok {
		n, err := journal.RetryPendingTrafficPolls()
		applied += n
		if err != nil {
			errs = append(errs, err)
		}
	}
	sources := map[int64]map[string]store.UsageDelta{}
	if c.LocalManaged() {
		if _, ok := c.st.(trafficJournal); ok {
			fetch, capable := c.stats.(snapshotFetcher)
			if !capable {
				fetch = legacySnapshotFetcher{c.stats}
			}
			n, err := c.collectTrafficSnapshot(ctx, store.LocalNodeID, nil, fetch)
			applied += n
			if err != nil {
				errs = append(errs, fmt.Errorf("local stats: %w", err))
				c.recordTrafficFailure(store.LocalNodeID, "unavailable")
			}
		} else if m, err := c.stats.QueryUserTraffic(ctx); err != nil {
			errs = append(errs, fmt.Errorf("local stats: %w", err))
			c.recordTrafficFailure(store.LocalNodeID, "unavailable")
		} else {
			sources[store.LocalNodeID] = trafficDeltas(m)
		}
	}

	// Collect local server rows (id > 0 pointing at this host) directly over
	// loopback so turning off panel-managed local sing-box (server_id=0) does not
	// silently stop metering traffic on a local server row.
	if servers, listErr := c.st.ListServers(); listErr == nil {
		polledLocal := map[string]bool{}
		if c.LocalManaged() && strings.TrimSpace(c.v2rayListen) != "" {
			polledLocal[strings.TrimSpace(c.v2rayListen)] = true
		}
		for _, sv := range servers {
			if ctx.Err() != nil {
				break
			}
			if !sv.Enabled || !isLocalHostContext(ctx, sv.Host) {
				continue
			}
			listen := strings.TrimSpace(sv.V2rayListen)
			if listen == "" {
				listen = strings.TrimSpace(c.v2rayListen)
			}
			if listen == "" || polledLocal[listen] {
				continue
			}
			polledLocal[listen] = true
			client := sbstats.New(listen)
			sctx, cancel := context.WithTimeout(ctx, 15*time.Second)
			if _, ok := c.st.(trafficJournal); ok {
				n, serr := c.collectTrafficSnapshot(sctx, sv.ID, sv, client)
				applied += n
				if serr != nil {
					errs = append(errs, fmt.Errorf("server %d local stats: %w", sv.ID, serr))
					c.recordTrafficFailure(sv.ID, "unavailable")
				}
			} else if m, serr := client.QueryUserTraffic(sctx); serr != nil {
				errs = append(errs, fmt.Errorf("server %d (%s) local stats: %w", sv.ID, sv.Name, serr))
				c.recordTrafficFailure(sv.ID, "unavailable")
			} else {
				sources[sv.ID] = trafficDeltas(m)
			}
			cancel()
			_ = client.Close()
		}
	}

	for _, rm := range c.remoteStats(ctx) {
		applied += rm.applied
		if rm.err != nil {
			errs = append(errs, rm.err)
			c.recordTrafficFailure(rm.serverID, "unavailable")
			continue
		}
		if !rm.recorded {
			sources[rm.serverID] = trafficDeltas(rm.traffic)
		}
	}
	n, err := c.st.AddUsageBatchesByServer(sources)
	applied += n
	if err != nil {
		errs = append(errs, err)
	}
	return applied, errors.Join(errs...)
}

type remoteResult struct {
	recorded bool
	applied  int
	serverID int64
	traffic  map[string]*sbstats.Traffic
	err      error
}

// remoteStats polls every enabled remote server's stats API through an SSH
// tunnel, concurrently. A server that fails yields an error rather than aborting
// the others — its counters were not reset, so its traffic is picked up next poll.
func (c *Controller) remoteStats(ctx context.Context) []remoteResult {
	if c.remoteMgr == nil {
		return nil
	}
	servers, err := c.st.ListServers()
	if err != nil {
		return []remoteResult{{err: fmt.Errorf("list servers for stats: %w", err)}}
	}
	var (
		wg  sync.WaitGroup
		mu  sync.Mutex
		out []remoteResult
	)
	for _, sv := range servers {
		if ctx.Err() != nil {
			mu.Lock()
			out = append(out, remoteResult{err: ctx.Err()})
			mu.Unlock()
			break
		}
		if !sv.Enabled || isLocalHostContext(ctx, sv.Host) {
			continue // the local instance is polled directly
		}
		// Only poll nodes whose config actually carries the stats API. Polling a
		// node without the v2ray_api plugin just logs a refused connection every
		// interval; statsListenFor already decided to omit the block for it.
		listen := c.statsListenForContext(ctx, sv)
		if err := ctx.Err(); err != nil {
			mu.Lock()
			out = append(out, remoteResult{serverID: sv.ID, err: err})
			mu.Unlock()
			break
		}
		if listen == "" {
			c.recordTrafficFailure(sv.ID, "unsupported")
			continue
		}
		if err := c.acquireRemote(ctx); err != nil {
			mu.Lock()
			out = append(out, remoteResult{serverID: sv.ID, err: err})
			mu.Unlock()
			break
		}
		wg.Add(1)
		go func(sv *store.Server, listen string) {
			defer wg.Done()
			defer c.releaseRemote()
			cfg := SSHConfigFor(sv)
			sctx, cancel := context.WithTimeout(ctx, 30*time.Second)
			defer cancel()
			client := sbstats.NewWithDialer(listen, func(dctx context.Context, _, addr string) (net.Conn, error) {
				return c.remoteMgr.DialTunnel(dctx, cfg, addr)
			})
			// This client is built fresh every poll, so it must be released:
			// each tunnel it dials carries its own *ssh.Client, which stays
			// alive — as a live sshd session on the node — until the connection
			// is closed. One poll per minute per server otherwise piles up
			// sshd processes on the node until it runs out of memory.
			defer client.Close()
			if _, ok := c.st.(trafficJournal); ok {
				n, err := c.collectTrafficSnapshot(sctx, sv.ID, sv, client)
				if err != nil {
					err = fmt.Errorf("server %d stats: %w", sv.ID, err)
				}
				mu.Lock()
				out = append(out, remoteResult{serverID: sv.ID, recorded: true, applied: n, err: err})
				mu.Unlock()
				return
			}
			t, err := client.QueryUserTraffic(sctx)
			if err != nil {
				err = fmt.Errorf("server %d (%s) stats: %w", sv.ID, sv.Name, err)
			}
			mu.Lock()
			out = append(out, remoteResult{serverID: sv.ID, traffic: t, err: err})
			mu.Unlock()
		}(sv, listen)
	}
	wg.Wait()
	return out
}

// SyncInterval is how often the periodic pass applies pending changes to the
// nodes, i.e. the worst-case delay for a change that doesn't force its own
// rebuild. Returns ten minutes — the default stats cadence — before Run starts.
func (c *Controller) SyncInterval() time.Duration {
	if d := c.syncInterval.Load(); d > 0 {
		return time.Duration(d)
	}
	return 10 * time.Minute
}

// IntervalProvider returns the current usage and full-reconciliation cadence.
// It is called at startup, after every pass, and when NotifyIntervalsChanged
// wakes the loop, so its implementation must be cheap and concurrency-safe.
type IntervalProvider func() (statsInterval, reconcileInterval time.Duration)

func normalizedIntervals(provider IntervalProvider) (time.Duration, time.Duration) {
	statsInterval, reconcileInterval := 10*time.Minute, 60*time.Minute
	if provider != nil {
		statsInterval, reconcileInterval = provider()
	}
	if statsInterval <= 0 {
		statsInterval = 10 * time.Minute
	}
	if reconcileInterval < statsInterval {
		reconcileInterval = statsInterval
	}
	return statsInterval, reconcileInterval
}

func resetTimer(t *time.Timer, d time.Duration) {
	if !t.Stop() {
		select {
		case <-t.C:
		default:
		}
	}
	t.Reset(d)
}

// Run drives the periodic loop. Every statsInterval it collects traffic and
// regenerates desired configs, but unchanged bytes stop before SSH. Every
// reconcileInterval it bypasses that cache and verifies the remote file and
// service. This keeps quota enforcement prompt without logging into every node
// twice a minute forever.
func (c *Controller) Run(ctx context.Context, intervals IntervalProvider, errFn func(error)) {
	report := func(err error) {
		if err != nil && errFn != nil {
			errFn(err)
		}
	}
	statsInterval, reconcileInterval := normalizedIntervals(intervals)
	// Publish the effective interval: it is how long a change that isn't pushed
	// explicitly (a node-credential rotation, which rides this pass rather than
	// forcing its own restart) can take to reach the nodes, and the UI quotes it.
	c.syncInterval.Store(int64(statsInterval))
	report(c.reconcilePeriodic()) // verify current state on startup
	lastReconcile := time.Now()
	// The remote nodes get their version recorded by the capability probe inside
	// Rebuild; the local machine has no such path, so it is probed here.
	c.refreshLocalVersion(false)
	t := time.NewTimer(statsInterval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-c.intervalWake:
			statsInterval, reconcileInterval = normalizedIntervals(intervals)
			c.syncInterval.Store(int64(statsInterval))
			resetTimer(t, statsInterval)
		case <-t.C:
			// Reload before deciding whether the slower pass is due. This also
			// picks up a host environment change even if no settings request sent
			// a wake signal.
			statsInterval, reconcileInterval = normalizedIntervals(intervals)
			c.syncInterval.Store(int64(statsInterval))
			if _, err := c.CollectStats(ctx); err != nil {
				report(err)
			}
			if time.Since(lastReconcile) >= reconcileInterval {
				report(c.reconcilePeriodic())
				lastReconcile = time.Now()
			} else {
				report(c.rebuildPeriodic())
			}
			c.refreshLocalVersion(false)
			t.Reset(statsInterval)
		}
	}
}

// One shared limit prevents a rebuild plus concurrent traffic collection from
// each exhausting SSH resources independently. Per-server deadlines start only
// after admission, so a large fleet does not time out merely waiting its turn.
const remoteConcurrency = 8

func (c *Controller) acquireRemote(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	select {
	case c.remoteSlots <- struct{}{}:
		if err := ctx.Err(); err != nil {
			c.releaseRemote()
			return err
		}
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}
func (c *Controller) releaseRemote() { <-c.remoteSlots }

func (c *Controller) recordTrafficFailure(serverID int64, status string) {
	if journal, ok := c.st.(interface{ RecordTrafficCollectionFailure(int64, string) error }); ok {
		_ = journal.RecordTrafficCollectionFailure(serverID, status)
	}
}

func (c *Controller) recordMeteringRestart(serverID int64) {
	if journal, ok := c.st.(interface{ RecordTrafficBoundaryGap(int64, string) error }); ok {
		_ = journal.RecordTrafficBoundaryGap(serverID, "planned_config_restart_tail")
	}
}
