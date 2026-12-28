package api

import (
	"context"
	"fmt"
	"log"
	"sync"
	"time"

	"qingzhou/internal/inboundhealth"
	"qingzhou/internal/store"
)

type inboundHealthState struct {
	mu        sync.RWMutex
	checkedAt int64
	items     []inboundhealth.Result
}

func (s *inboundHealthState) view(now time.Time, interval time.Duration) J {
	s.mu.RLock()
	defer s.mu.RUnlock()
	// A sample is only a statement about its own time. Do not preserve green
	// status indefinitely if checking stops or a sweep cannot read the database.
	if s.checkedAt == 0 || now.Sub(time.Unix(s.checkedAt, 0)) > 2*interval {
		return J{"checked_at": s.checkedAt, "stale": true, "items": []inboundhealth.Result{}}
	}
	return J{"checked_at": s.checkedAt, "items": s.items}
}

// Keep the host probe and the restart protection loop independent of even a
// slow TLS listener. Only one bounded-concurrency sweep runs at a time.
func (a *API) watchInboundHealth(ctx context.Context) {
	timer := time.NewTimer(alertCheckInterval(a.st))
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
			items, err := inboundhealth.CheckLocal(ctx, a.st)
			if ctx.Err() != nil {
				return
			}
			if err != nil {
				log.Printf("local inbound health unavailable: %v", err)
			} else if err := a.recordInboundHealth(items, time.Now()); err != nil {
				log.Printf("local inbound alert update: %v", err)
			}
			timer.Reset(alertCheckInterval(a.st))
		}
	}
}

func (a *API) recordInboundHealth(items []inboundhealth.Result, now time.Time) error {
	h := &a.localInboundHealth
	h.mu.Lock()
	h.checkedAt = now.Unix()
	h.items = items
	h.mu.Unlock()
	// Never count the host probe as a successful listener check. A listener
	// alert is keyed by its inbound ID and persists across panel restarts.
	current := map[int64]string{}
	for _, item := range items {
		if item.Status == inboundhealth.Failed {
			current[item.InboundID] = fmt.Sprintf("本机代理业务异常 · 入站 #%d · %s", item.InboundID, item.Message)
		} else if item.Status == inboundhealth.Unknown {
			current[item.InboundID] = "" // No evidence of recovery.
		}
	}
	return a.st.UpdateInboundHealthAlerts(current, now, func(event store.ServerAlert) {
		log.Printf("local inbound health: new alert %s", event.Type)
	})
}
