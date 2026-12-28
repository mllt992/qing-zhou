package api

import (
	"container/list"
	"fmt"
	"hash/maphash"
	"net/http"
	"net/netip"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

const (
	subWindow     = 600
	subMaxUsers   = 8192
	subMaxSamples = 32
	subHighRate   = 20
)

// Only retain known product versions, never arbitrary User-Agent fragments.
var versionToken = regexp.MustCompile(`(?i)(?:^|[ (])(mihomo|clash(?:\.meta)?|stash|sing-?box|sf[aimt]|surge|shadowrocket|v2rayn|curl)[/ ]v?([0-9]{1,3}(?:\.[0-9]{1,4}){1,3})(?:$|[ ;)+-])`)

func clientVersion(ua, client string) string {
	if client == "unknown" || client == "browser" {
		return ""
	}
	if len(ua) > 512 {
		ua = ua[:512]
	}
	for _, match := range versionToken.FindAllStringSubmatch(ua, -1) {
		if subscriptionClientForUA(match[1]+"/") == client {
			return match[2]
		}
	}
	return ""
}

type subSample struct {
	at      int64
	client  string
	network uint64
}
type subReader struct {
	id, lastAt, lastRate, lastDiverse int64
	client, version                   string
	samples                           []subSample
}
type subscriptionWatch struct {
	mu      sync.Mutex
	seed    maphash.Seed
	recent  list.List
	readers map[int64]*list.Element
}
type subDistribution struct {
	Client  string `json:"client"`
	Version string `json:"version"`
	Users   int    `json:"users"`
}
type subWarning struct {
	ID       int64 `json:"id"`
	At       int64 `json:"at"`
	Count    int   `json:"count"`
	Clients  int   `json:"clients"`
	Networks int   `json:"networks"`
	Frequent bool  `json:"frequent"`
	Diverse  bool  `json:"diverse"`
}

// Count distinct coarse networks without retaining IPs or correlating them
// across accounts or process restarts. A network change is not geolocation.
func (s *subscriptionWatch) network(id int64, addr string) uint64 {
	ip, err := netip.ParseAddr(addr)
	if err != nil {
		return 0
	}
	ip = ip.Unmap()
	bits := 56
	if ip.Is4() {
		bits = 24
	}
	return maphash.String(s.seed, fmt.Sprintf("%d/%s", id, netip.PrefixFrom(ip, bits).Masked()))
}
func (r *subReader) risk(now int64) subWarning {
	r.samples = slices.DeleteFunc(r.samples, func(sample subSample) bool { return sample.at <= now-subWindow })
	clients := map[string]bool{}
	networks := map[uint64]bool{}
	for _, sample := range r.samples {
		if sample.client != "unknown" && sample.client != "browser" {
			clients[sample.client] = true
		}
		if sample.network != 0 {
			networks[sample.network] = true
		}
	}
	return subWarning{ID: r.id, At: r.lastAt, Count: len(r.samples), Clients: len(clients), Networks: len(networks),
		Frequent: len(r.samples) >= subHighRate, Diverse: len(networks) >= 3 || len(clients) >= 3}
}
func (s *subscriptionWatch) evict(now int64) {
	for tail := s.recent.Back(); tail != nil; tail = s.recent.Back() {
		r := tail.Value.(*subReader)
		if r.lastAt > now-86400 && len(s.readers) <= subMaxUsers {
			return
		}
		delete(s.readers, r.id)
		s.recent.Remove(tail)
	}
}
func (s *subscriptionWatch) observe(id, now int64, client, version, addr string) []opsAlert {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.readers == nil {
		s.readers = make(map[int64]*list.Element)
		s.seed = maphash.MakeSeed()
	}
	entry := s.readers[id]
	if entry == nil {
		entry = s.recent.PushFront(&subReader{id: id})
		s.readers[id] = entry
	}
	s.recent.MoveToFront(entry)
	r := entry.Value.(*subReader)
	r.lastAt = now
	r.client = client
	r.version = version
	if len(r.samples) >= subMaxSamples {
		r.samples = slices.Delete(r.samples, 0, 1)
	}
	r.samples = append(r.samples, subSample{at: now, client: client, network: s.network(id, addr)})
	s.evict(now)
	risk := r.risk(now)
	var events []opsAlert
	if risk.Frequent && (r.lastRate == 0 || now-r.lastRate >= subWindow) {
		r.lastRate = now
		events = append(events, opsAlert{kind: "sub_frequent", text: fmt.Sprintf("有账号在 10 分钟内拉取订阅至少 %d 次，请在用户管理核实刷新间隔。", subHighRate)})
	}
	if risk.Diverse && (r.lastDiverse == 0 || now-r.lastDiverse >= subWindow) {
		r.lastDiverse = now
		events = append(events, opsAlert{kind: "sub_diverse", text: "有订阅在 10 分钟内出现多个网络或客户端，请在用户管理核实是否发生分享或泄露。"})
	}
	return events
}
func (s *subscriptionWatch) snapshot(now int64) ([]subDistribution, []subWarning) {
	s.mu.Lock()
	s.evict(now)
	counts := map[[2]string]int{}
	warnings := []subWarning{}
	for e := s.recent.Front(); e != nil; e = e.Next() {
		r := e.Value.(*subReader)
		counts[[2]string{r.client, r.version}]++
		if risk := r.risk(now); risk.Frequent || risk.Diverse {
			warnings = append(warnings, risk)
		}
	}
	s.mu.Unlock()
	dist := make([]subDistribution, 0, len(counts))
	for k, v := range counts {
		dist = append(dist, subDistribution{Client: k[0], Version: k[1], Users: v})
	}
	slices.SortFunc(dist, func(a, b subDistribution) int {
		if a.Users != b.Users {
			return b.Users - a.Users
		}
		if a.Client != b.Client {
			return strings.Compare(a.Client, b.Client)
		}
		return strings.Compare(a.Version, b.Version)
	})
	return dist, warnings
}

func (a *API) handleSubscriptionWatch(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	dist, warnings := a.subWatch.snapshot(time.Now().Unix())
	ok(w, J{"distribution": dist, "warnings": warnings})
}
