package api

import (
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode"

	"qingzhou/internal/intervalcfg"
	"qingzhou/internal/store"
)

// publicTimelineLabel only publishes display aliases, never arbitrary addresses,
// URL strings, credentials, or a matching configured host/domain, even if the
// administrator put one in a server's name. Names that fail become generic labels.
func publicTimelineLabel(s *store.Server, ordinal int) string {
	name := strings.TrimSpace(s.Name)
	fallback := fmt.Sprintf("公开节点 %d", ordinal)
	if name == "" || len([]rune(name)) > 56 {
		return fallback
	}
	for _, r := range name {
		if !unicode.IsLetter(r) && !unicode.IsDigit(r) && r != ' ' && r != '-' && r != '_' && r != '·' {
			return fallback
		}
	}
	lower := strings.ToLower(name)
	for _, endpoint := range []string{s.Host, s.HostV6, s.Domain, s.DomainV6} {
		safe := strings.ToLower(strings.TrimSpace(endpoint))
		if safe != "" && strings.Contains(lower, safe) {
			return fallback
		}
	}
	return name
}

func (a *API) handlePublicTrafficTimeline(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if on, _ := a.st.GetSettingBool("homepage_network_monitor"); !on {
		fail(w, http.StatusNotFound, "首页未开启网络监控")
		return
	}
	from, err1 := parseUnixQuery(r.URL.Query().Get("from"))
	to, err2 := parseUnixQuery(r.URL.Query().Get("to"))
	if err1 != nil || err2 != nil {
		fail(w, http.StatusBadRequest, "请提供起止时间")
		return
	}
	latest, _ := a.st.GetLatestMetricsForAll()
	servers, err := a.serversWithLocal(latest)
	if err != nil {
		fail(w, http.StatusInternalServerError, "查询机器失败")
		return
	}
	machines := make([]store.HealthMachine, 0, len(servers))
	for _, sv := range servers {
		if !sv.ProbeEnabled || !sv.PublicVisible || !sv.PublicShowTraffic {
			continue
		}
		machines = append(machines, store.HealthMachine{
			ID: sv.ID, Name: publicTimelineLabel(sv, len(machines)+1),
		})
	}
	gap := int64(intervalcfg.OnlineWindow(a.st) / time.Second)
	tl, err := a.st.QueryHealthTimeline(machines, from, to, time.Now().Unix(), gap)
	if errors.Is(err, store.ErrTrafficStatusRange) {
		fail(w, http.StatusBadRequest, "时间范围无效：需要落在最近 35 天内，且跨度不超过 30 天")
		return
	}
	if err != nil {
		fail(w, http.StatusInternalServerError, "查询网络监控失败")
		return
	}
	type publicMachine struct {
		Key      string             `json:"key"`
		Name     string             `json:"name"`
		Empty    bool               `json:"empty"`
		MaxBytes int64              `json:"max_bytes"`
		Cells    []store.HealthCell `json:"cells"`
	}
	rows := make([]publicMachine, 0, len(tl.Machines))
	for i, m := range tl.Machines {
		rows = append(rows, publicMachine{
			Key: fmt.Sprintf("node-%d", i+1), Name: m.Name, Empty: m.Empty, MaxBytes: m.MaxBytes, Cells: m.Cells,
		})
	}
	ok(w, J{"from": tl.From, "to": tl.To, "bucket_sec": tl.BucketSec, "machines": rows})
}
