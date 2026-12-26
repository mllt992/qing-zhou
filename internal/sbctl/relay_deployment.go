package sbctl

import (
	"fmt"
	"slices"

	"qingzhou/internal/store"
)

// Deployment edges are directional and apply even when per-user relay metering
// is off. Capability dependencies describe undirected components, not this DAG.
type relayDeploymentStore interface {
	ListSbInbounds() ([]*store.SbInbound, error)
	ListNodes() ([]*store.Node, error)
}

func deploymentDependencies(st ConfigStore) (map[int64][]int64, error) {
	graph, ok := st.(relayDeploymentStore)
	if !ok {
		return nil, nil
	}
	inbounds, err := graph.ListSbInbounds()
	if err != nil {
		return nil, fmt.Errorf("读取下发入站依赖失败: %w", err)
	}
	nodes, err := graph.ListNodes()
	if err != nil {
		return nil, fmt.Errorf("读取下发节点依赖失败: %w", err)
	}
	byID := make(map[int64]*store.SbInbound)
	byTag := make(map[string]*store.SbInbound)
	for _, ib := range inbounds {
		if ib.Enabled {
			byID[ib.ID] = ib
			byTag[ib.Tag] = ib
		}
	}
	needs := map[int64][]int64{}
	add := func(entry *store.SbInbound, target int64) {
		landing := byID[target]
		if entry == nil || landing == nil || entry.ServerID == landing.ServerID {
			return
		}
		if !slices.Contains(needs[entry.ServerID], landing.ServerID) {
			needs[entry.ServerID] = append(needs[entry.ServerID], landing.ServerID)
		}
	}
	for _, ib := range inbounds {
		if ib.Enabled && ib.UpstreamInboundID != 0 {
			add(ib, ib.UpstreamInboundID)
		}
	}
	for _, n := range nodes {
		if n.Enabled && n.Type == "self_built" && !n.RouteUpstreamBroken && n.RouteUpstreamInboundID != 0 {
			add(byTag[n.InboundTag], n.RouteUpstreamInboundID)
		}
	}
	return needs, nil
}

// A wave has no internal dependencies. The caller waits for every apply and
// verification to finish before invoking the next wave. Keep manual server
// order within each wave. Independent components still run when one fails.
func (c *Controller) deployInOrder(servers []*store.Server, needs map[int64][]int64, canary int64,
	applyPanel func(), applyServers func([]*store.Server), reject func(int64, error)) {
	var pending []int64
	byID := map[int64]*store.Server{}
	if c.LocalManaged() {
		pending = append(pending, store.LocalNodeID)
	}
	for _, sv := range servers {
		if sv.Enabled {
			pending = append(pending, sv.ID)
			byID[sv.ID] = sv
		}
	}
	if canary != 0 {
		sv := byID[canary]
		if sv == nil || isLocalHost(sv.Host) || len(needs[canary]) > 0 {
			reject(canary, fmt.Errorf("灰度服务器 %d 须是已启用且无下游依赖的远端服务器，未下发", canary))
			return
		}
		applyServers([]*store.Server{sv})
		if c.status(canary).State != "ok" {
			reason := fmt.Errorf("灰度服务器 %d 验收未通过，已停止全量下发", canary)
			for _, id := range pending {
				if id != canary {
					reject(id, reason)
				}
			}
			return
		}
	}
	c.deploymentWaves(pending, needs, true, func(ready []int64) {
		var wave []*store.Server
		for _, id := range ready {
			if id == canary && canary != 0 {
				continue
			}
			if id == store.LocalNodeID {
				applyPanel()
			} else {
				wave = append(wave, byID[id])
			}
		}
		if len(wave) > 0 {
			applyServers(wave)
		}
	}, reject)
}

// Multiple individual requests may be coalesced in drain. Order only the
// requested IDs, without turning a single-machine retry into a fleet rebuild.
func (c *Controller) deployQueued(ids []int64, apply func(int64)) {
	if len(ids) == 1 {
		apply(ids[0])
		return
	}
	reject := func(id int64, err error) { c.setApplyFailure(id, err, "") }
	needs, err := deploymentDependencies(c.st)
	if err != nil {
		for _, id := range ids {
			reject(id, err)
		}
		return
	}
	c.deploymentWaves(ids, needs, false, func(ready []int64) {
		for _, id := range ready {
			apply(id)
		}
	}, reject)
}

func (c *Controller) deploymentWaves(pending []int64, needs map[int64][]int64, fleet bool, apply func([]int64), reject func(int64, error)) {
	enabled := map[int64]bool{}
	for _, id := range pending {
		enabled[id] = true
	}
	done := map[int64]bool{}
	for len(pending) > 0 {
		var next, ready []int64
		for _, id := range pending {
			waiting := false
			var blocker error
			for _, landing := range needs[id] {
				if !enabled[landing] {
					if !fleet {
						continue
					}
					blocker = fmt.Errorf("落地服务器 %d 未启用或未托管，已中止入口 %d 下发", landing, id)
					break
				}
				if !done[landing] {
					waiting = true
				} else if c.status(landing).State != "ok" {
					blocker = fmt.Errorf("落地服务器 %d 下发或验收未通过，已中止入口 %d 下发", landing, id)
					break
				}
			}
			if blocker != nil {
				reject(id, blocker)
				done[id] = true
			} else if waiting {
				next = append(next, id)
			} else {
				ready = append(ready, id)
			}
		}
		if len(next) == len(pending) {
			for _, id := range next {
				reject(id, fmt.Errorf("服务器 %d 涉及循环中转依赖，已中止下发，请核对链路拓扑", id))
			}
			return
		}
		if len(ready) > 0 {
			apply(ready)
		}
		for _, id := range ready {
			done[id] = true
		}
		pending = next
	}
}
