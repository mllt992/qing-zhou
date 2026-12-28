package sbctl

import (
	"context"
	"errors"
	"fmt"
	"os/exec"
	"strings"
	"time"

	"github.com/google/uuid"

	"qingzhou/internal/sbproc"
)

// AllTarget is the SyncStatus key for a full (every-server) rebuild. Real server
// rows use their positive id; the local panel instance uses 0.
const AllTarget int64 = -1

// SyncStatus is the outcome of the most recent config apply to one target, so an
// async (non-blocking) rebuild can still report to the admin UI whether it
// actually landed on each machine.
type SyncStatus struct {
	State    string `json:"state"` // pending | running | ok | failed
	Error    string `json:"error,omitempty"`
	Warning  string `json:"warning,omitempty"`
	Recovery string `json:"recovery,omitempty"` // restored only after verified rollback
	At       int64  `json:"at"`                 // unix seconds of the last state change
	// Revision distinguishes outcomes written in the same second.
	Revision uint64 `json:"revision"`
	// RequestRevision is the newest queued full rebuild included by this pass.
	RequestRevision uint64 `json:"request_revision,omitempty"`
	// StartedRevision separates the current pass from old per-node outcomes.
	StartedRevision uint64 `json:"started_revision,omitempty"`
}

// ScheduleRebuild queues a full rebuild (all servers) and returns immediately.
func (c *Controller) ScheduleRebuild() { c.schedule(AllTarget) }

// SyncTicket identifies a queued rebuild within one controller lifetime.
// The epoch changes after a restart, so reused sequence numbers cannot confirm
// an earlier request. A ticket is an observation handle, not an authorization.
type SyncTicket struct {
	Epoch    string `json:"epoch"`
	Revision uint64 `json:"revision"`
}

func (c *Controller) ScheduleRebuildTracked() SyncTicket { return c.schedule(AllTarget) }

func (c *Controller) SyncEpoch() string {
	c.schedMu.Lock()
	defer c.schedMu.Unlock()
	return c.syncEpochLocked()
}

func (c *Controller) syncEpochLocked() string {
	if c.syncEpoch == "" {
		c.syncEpoch = uuid.NewString()
	}
	return c.syncEpoch
}

// ScheduleRebuildServer queues a rebuild of one server (0 = local panel) and
// returns immediately.
func (c *Controller) ScheduleRebuildServer(serverID int64) {
	if serverID != 0 || c.LocalManaged() {
		c.schedule(serverID)
	}
}

var ErrLocalUnmanaged = errors.New("面板本机未托管 sing-box，请先在服务器页开启托管")

func (c *Controller) LocalManaged() bool {
	settings, ok := c.st.(interface{ LocalSingboxManaged() bool })
	return !ok || settings.LocalSingboxManaged()
}

// StartLocalManagement rechecks the binary before applying local configuration.
func (c *Controller) StartLocalManagement() {
	c.refreshLocalVersion(true)
	c.ScheduleRebuildServer(0)
}

var (
	ErrSingleServerRetryScope = errors.New("中转链路联动开启，不能单台重试。请到链路拓扑核对影响范围后重新同步。")
	ErrServerRetryInProgress  = errors.New("该机器已在下发队列中，请等待本次完成。")
)

// ScheduleSingleServerRetry only permits this machine. Unlike the legacy path
// it cannot promote a retry to a fleet rebuild even if relay mode changes
// after the request was accepted.
func (c *Controller) ScheduleSingleServerRetry(serverID int64) (SyncTicket, error) {
	if serverID == 0 && !c.LocalManaged() {
		return SyncTicket{}, ErrLocalUnmanaged
	}
	if metering, ok := c.st.(relayMeteringStore); ok && metering.RelayMeteringEnabled() {
		return SyncTicket{}, ErrSingleServerRetryScope
	}
	c.schedMu.Lock()
	defer c.schedMu.Unlock()
	switch c.syncStatus[serverID].State {
	case "pending", "running":
		return SyncTicket{}, ErrServerRetryInProgress
	}
	if c.pendingStrictRetry == nil {
		c.pendingStrictRetry = map[int64]bool{}
	}
	c.pendingStrictRetry[serverID] = true
	return c.scheduleLocked(serverID), nil
}

// schedule marks a target dirty and ensures exactly one drain goroutine is
// running. Repeated calls while a pass is in flight coalesce into a single
// follow-up pass, so a burst of admin edits doesn't reload each node N times.
func (c *Controller) schedule(target int64) SyncTicket {
	c.schedMu.Lock()
	defer c.schedMu.Unlock()
	return c.scheduleLocked(target)
}

func (c *Controller) scheduleLocked(target int64) SyncTicket {
	if target == AllTarget {
		c.pendingAll = true
	} else {
		c.pendingServer[target] = true
	}
	revision := c.statusSeq + 1
	st := SyncStatus{State: "pending", At: time.Now().Unix()}
	if target == AllTarget {
		c.pendingAllRevision = revision
		st.RequestRevision = revision
	}
	c.putStatusLocked(target, st)
	ticket := SyncTicket{Epoch: c.syncEpochLocked(), Revision: revision}
	if c.schedRunning {
		return ticket
	}
	c.schedRunning = true
	c.drainWG.Add(1)
	go func() {
		defer c.drainWG.Done()
		c.drain()
	}()
	return ticket
}

// Wait blocks until any in-flight async drain goroutine finishes. Called during
// graceful shutdown before closing the database.
func (c *Controller) Wait() { c.drainWG.Wait() }

// drain runs queued rebuilds until nothing is pending, then exits. A full
// rebuild subsumes any individually-queued servers, so they inherit its outcome
// rather than being reloaded a second time.
func (c *Controller) drain() {
	for {
		c.schedMu.Lock()
		all := c.pendingAll
		canary := c.pendingCanary
		c.pendingCanary = 0
		requestRevision := c.pendingAllRevision
		c.pendingAll = false
		c.pendingAllRevision = 0
		var servers []int64
		strict := c.pendingStrictRetry
		c.pendingStrictRetry = nil
		for id := range c.pendingServer {
			servers = append(servers, id)
			delete(c.pendingServer, id)
		}
		if !all && len(servers) == 0 {
			c.schedRunning = false
			c.schedMu.Unlock()
			return
		}
		c.schedMu.Unlock()

		if all {
			// Rebuild reports each machine's own outcome as it goes, so remember
			// where every subsumed server stood before the pass and only fall back
			// to the aggregate result for those it never reached (a disabled server,
			// or a failure that aborted the loop early). Copying unconditionally
			// would replace "SSH 下发失败: ..." on the machine that actually failed
			// with the same generic line on every machine.
			before := c.statusSeqs(servers)
			c.runTrackedRebuild(requestRevision, func() error {
				return c.rebuildUntilStableWithCanary(false, true, canary)
			})
			st := c.status(AllTarget)
			for _, id := range servers {
				c.setStatusFromIfUntouched(id, st, before[id])
			}
			continue
		}
		c.deployQueued(servers, func(id int64) {
			c.runOne(id, func() error { return c.rebuildServer(id, !strict[id]) })
			if c.status(id).State == "ok" {
				c.requeueBlockedEntries(id)
			}
		})
	}
}

// requeueBlockedEntries automatically retries relay entry servers that were
// previously aborted solely because landing server id had failed verification.
func (c *Controller) requeueBlockedEntries(landingID int64) {
	needs, err := deploymentDependencies(c.st)
	if err != nil || len(needs) == 0 {
		return
	}
	c.schedMu.Lock()
	defer c.schedMu.Unlock()
	if c.pendingAll {
		return
	}
	for entryID, deps := range needs {
		found := false
		for _, d := range deps {
			if d == landingID {
				found = true
				break
			}
		}
		if !found || c.pendingServer[entryID] {
			continue
		}
		st := c.syncStatus[entryID]
		if st.State == "failed" && strings.Contains(st.Error, "已中止入口") {
			c.pendingServer[entryID] = true
			c.putStatusLocked(entryID, SyncStatus{State: "pending", At: time.Now().Unix()})
		}
	}
}

// A completed older pass must never claim a newer request that arrived while
// it was in flight. Its request watermark stays fixed even if pending status
// was overwritten by a concurrent save. drain will then run the queued pass.
func (c *Controller) runTrackedRebuild(requestRevision uint64, fn func() error) {
	c.schedMu.Lock()
	started := c.statusSeq + 1
	c.putStatusLocked(AllTarget, SyncStatus{State: "running", At: time.Now().Unix(), RequestRevision: requestRevision, StartedRevision: started})
	c.schedMu.Unlock()
	err := fn()
	st := SyncStatus{State: "ok", At: time.Now().Unix(), RequestRevision: requestRevision, StartedRevision: started}
	if err != nil {
		st.State, st.Error = "failed", err.Error()
	}
	c.schedMu.Lock()
	c.putStatusLocked(AllTarget, st)
	c.schedMu.Unlock()
}

func (c *Controller) runOne(target int64, fn func() error) {
	c.setStatus(target, "running", "")
	if err := fn(); err != nil {
		c.setApplyFailure(target, err, "")
		return
	}
	c.setStatus(target, "ok", "")
}

func (c *Controller) setApplyFailure(id int64, err error, warning string) {
	st := SyncStatus{State: "failed", Error: err.Error(), Warning: warning, At: time.Now().Unix()}
	var apply *sbproc.ConfigApplyError
	if errors.As(err, &apply) && apply.Restored {
		st.Recovery = "restored"
	}
	c.schedMu.Lock()
	defer c.schedMu.Unlock()
	c.putStatusLocked(id, st)
}

func (c *Controller) setStatus(id int64, state, errMsg string) {
	c.setStatusDetail(id, state, errMsg, "")
}

func (c *Controller) setStatusDetail(id int64, state, errMsg, warning string) {
	c.schedMu.Lock()
	c.putStatusLocked(id, SyncStatus{State: state, Error: errMsg, Warning: warning, At: time.Now().Unix()})
	c.schedMu.Unlock()
}

// putStatusLocked stores st under id with the next revision. Caller holds schedMu.
func (c *Controller) putStatusLocked(id int64, st SyncStatus) {
	c.statusSeq++
	st.Revision = c.statusSeq
	c.syncStatus[id] = st
}

// statusSeqs snapshots the current revision of each id (0 when unknown).
func (c *Controller) statusSeqs(ids []int64) map[int64]uint64 {
	c.schedMu.Lock()
	defer c.schedMu.Unlock()
	out := make(map[int64]uint64, len(ids))
	for _, id := range ids {
		out[id] = c.syncStatus[id].Revision
	}
	return out
}

// setStatusFromIfUntouched copies st onto id only if id's status has not been
// rewritten since the given revision — i.e. nobody reported on that machine
// specifically in the meantime.
func (c *Controller) setStatusFromIfUntouched(id int64, st SyncStatus, since uint64) {
	c.schedMu.Lock()
	defer c.schedMu.Unlock()
	if c.syncStatus[id].Revision != since {
		return
	}
	c.putStatusLocked(id, st)
}

func (c *Controller) status(id int64) SyncStatus {
	c.schedMu.Lock()
	defer c.schedMu.Unlock()
	return c.syncStatus[id]
}

// SyncStatuses returns a snapshot of every target's last apply outcome, keyed by
// server id (0 = local panel, -1 = full rebuild).
func (c *Controller) SyncStatuses() map[int64]SyncStatus {
	managed := c.LocalManaged()
	c.schedMu.Lock()
	defer c.schedMu.Unlock()
	out := make(map[int64]SyncStatus, len(c.syncStatus))
	for k, v := range c.syncStatus {
		if k == 0 && !managed {
			continue
		}
		out[k] = v
	}
	return out
}

// RunOnServer runs one shell command on the given server (0 = local panel host)
// and returns its combined output. Local servers run via the local shell;
// remote servers run over SSH. Used for node-side diagnostics such as testing a
// proxy egress from the machine that will actually route through it. The command
// must already be shell-safe; ctx bounds the whole operation.
func (c *Controller) RunOnServer(ctx context.Context, serverID int64, cmd string) (string, error) {
	if serverID != 0 {
		sv, err := c.st.GetServer(serverID)
		if err != nil {
			return "", fmt.Errorf("get server %d: %w", serverID, err)
		}
		if sv == nil {
			return "", fmt.Errorf("服务器 %d 不存在（可能已被删除）", serverID)
		}
		if !isLocalHostContext(ctx, sv.Host) {
			if c.remoteMgr == nil {
				return "", fmt.Errorf("remote manager not configured")
			}
			if err := c.acquireRemote(ctx); err != nil {
				return "", err
			}
			defer c.releaseRemote()
			return c.remoteMgr.RunCommand(ctx, SSHConfigFor(sv), cmd)
		}
	}
	ec := exec.CommandContext(ctx, "sh", "-c", cmd)
	// Without this, ctx does not actually bound the call. CommandContext kills
	// the shell on expiry, but CombinedOutput goes on waiting until every holder
	// of the output pipe closes it — and the shell's own children (curl here, and
	// anything a diagnostic script backgrounds) inherit that pipe and are not
	// killed with it. So a deadline of 25s could still return at 40s, past the
	// server's 30s WriteTimeout, and the panel would show a torn connection
	// instead of the "不通" the script had already determined.
	//
	// WaitDelay closes the pipes and gives up shortly after the kill, so the
	// caller gets whatever output was produced plus the context error.
	ec.WaitDelay = 2 * time.Second
	out, err := ec.CombinedOutput()
	return string(out), err
}
