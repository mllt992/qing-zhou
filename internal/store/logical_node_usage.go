package store

import (
	"context"
	"fmt"
	"strings"
	"time"
)

const LogicalNodeUsageRetentionDays = 90

type LogicalNodeUsageRow struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Up   int64  `json:"up"`
	Down int64  `json:"down"`
}

type LogicalNodeUsageReport struct {
	Nodes           []LogicalNodeUsageRow `json:"nodes"`
	Days            []UsageDay            `json:"days"`
	CoverageFirst   string                `json:"coverage_first"`
	CoverageLast    string                `json:"coverage_last"`
	UnmappedSamples int64                 `json:"unmapped_samples"`
}

// LogicalNodeUsage measures only observed direct-user bytes carrying the
// reserved logical route suffix. No bytes are derived from rollups, topology,
// relay hops, or current entitlement assignments.
func (s *Store) LogicalNodeUsage(ctx context.Context, from, to time.Time, users []int64) (LogicalNodeUsageReport, error) {
	r := LogicalNodeUsageReport{Nodes: []LogicalNodeUsageRow{}, Days: []UsageDay{}}
	if !from.Before(to) || to.Sub(from) > LogicalNodeUsageRetentionDays*24*time.Hour || len(users) > 100 {
		return r, fmt.Errorf("invalid logical-node usage scope")
	}
	args := []any{routeIdentityMarker, from.Unix(), to.Unix()}
	filter := ""
	if len(users) != 0 {
		filter = " AND user_id IN (" + strings.TrimSuffix(strings.Repeat("?,", len(users)), ",") + ")"
		for _, user := range users {
			if user <= 0 {
				return r, fmt.Errorf("invalid logical-node usage user")
			}
			args = append(args, user)
		}
	}
	// Check the complete decimal suffix by round-tripping it; SQLite CAST
	// alone accepts trailing junk and saturates oversized values.
	rows, err := s.db.QueryContext(ctx, `
WITH sample AS (
  SELECT ts, up, down, CASE WHEN instr(counter_name, ?1)>1
    THEN substr(counter_name, instr(counter_name, ?1)+length(?1)) ELSE '' END AS suffix
  FROM traffic_observations
  WHERE ts>=?2 AND ts<?3 AND source_kind='direct_user' AND user_id>0
    AND quality='observed' AND (up>0 OR down>0)`+filter+`
), routed AS (
  SELECT ts, up, down, CASE WHEN CAST(suffix AS INTEGER)>0
    AND suffix=CAST(CAST(suffix AS INTEGER) AS TEXT) THEN CAST(suffix AS INTEGER) ELSE 0 END AS route
  FROM sample
)
SELECT strftime('%Y-%m-%d', ts, 'unixepoch'), route,
  COALESCE(NULLIF(n.name,''),'节点 #' || route),
  SUM(CASE WHEN route>0 THEN up ELSE 0 END), SUM(CASE WHEN route>0 THEN down ELSE 0 END), COUNT(*)
FROM routed LEFT JOIN nodes n ON n.id=route AND n.type='self_built'
GROUP BY 1, route ORDER BY 1, route`, args...)
	if err != nil {
		return r, err
	}
	defer rows.Close()
	nodeIndex := map[int64]int{}
	for rows.Next() {
		var day UsageDay
		var node LogicalNodeUsageRow
		var count int64
		if err := rows.Scan(&day.Date, &node.ID, &node.Name, &day.Up, &day.Down, &count); err != nil {
			return r, err
		}
		if node.ID == 0 {
			r.UnmappedSamples += count
			continue
		}
		i, found := nodeIndex[node.ID]
		if !found {
			nodeIndex[node.ID] = len(r.Nodes)
			node.Up, node.Down = day.Up, day.Down
			r.Nodes = append(r.Nodes, node)
		} else {
			r.Nodes[i].Up += day.Up
			r.Nodes[i].Down += day.Down
		}
		if r.CoverageLast == day.Date {
			last := &r.Days[len(r.Days)-1]
			last.Up += day.Up
			last.Down += day.Down
		} else {
			r.Days = append(r.Days, day)
			r.CoverageLast = day.Date
			if r.CoverageFirst == "" {
				r.CoverageFirst = day.Date
			}
		}
	}
	return r, rows.Err()
}
