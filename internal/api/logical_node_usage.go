package api

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"qingzhou/internal/store"
)

func (a *API) handleAdminLogicalNodeUsage(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	for key := range q {
		switch key {
		case "preset", "from", "to", "users":
			if len(q[key]) == 1 {
				continue
			}
		}
		fail(w, http.StatusBadRequest, "节点采样仅支持时间和用户筛选")
		return
	}
	var users []int64
	if s := q.Get("users"); s != "" {
		parts := strings.Split(s, ",")
		if len(parts) > 100 {
			fail(w, http.StatusBadRequest, "节点采样最多支持 100 个用户")
			return
		}
		for _, part := range parts {
			id, err := strconv.ParseInt(part, 10, 64)
			if err != nil || id <= 0 {
				fail(w, http.StatusBadRequest, "用户筛选无效")
				return
			}
			users = append(users, id)
		}
	}
	const layout = "2006-01-02"
	today := time.Now().UTC().Truncate(24 * time.Hour)
	earliest := today.AddDate(0, 0, 1-store.LogicalNodeUsageRetentionDays)
	from, to := today.AddDate(0, 0, -29), today
	switch q.Get("preset") {
	case "7d":
		from = today.AddDate(0, 0, -6)
	case "90d":
		from = earliest
	case "", "30d":
	case "custom":
		customFrom, e1 := time.Parse(layout, q.Get("from"))
		customTo, e2 := time.Parse(layout, q.Get("to"))
		if e1 != nil || e2 != nil || customFrom.After(customTo) || customTo.Before(earliest) || customFrom.After(today) {
			fail(w, http.StatusBadRequest, "请选择与最近 90 天重叠的有效日期范围（UTC）")
			return
		}
		from, to = customFrom, customTo
	default:
		fail(w, http.StatusBadRequest, "节点采样仅支持最近 90 天内记录")
		return
	}
	truncated := from.Before(earliest) || to.After(today)
	if from.Before(earliest) {
		from = earliest
	}
	if to.After(today) {
		to = today
	}
	data, err := a.st.LogicalNodeUsage(r.Context(), from, to.AddDate(0, 0, 1), users)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取节点采样失败")
		return
	}
	ok(w, J{
		"from": from.Format(layout), "to": to.Format(layout), "truncated": truncated,
		"retention_days": store.LogicalNodeUsageRetentionDays, "report": data,
	})
}
