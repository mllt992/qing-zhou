package api

import (
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"testing"
)

func TestSubscriptionWatchWindowsAndRedaction(t *testing.T) {
	var s subscriptionWatch
	ua := "mihomo/1.19.8 SECRET_TOKEN"
	if clientVersion(ua, "mihomo") != "1.19.8" || clientVersion("Mozilla/5.0", "browser") != "" || clientVersion("SFA/1.8.0", "sing-box") != "1.8.0" {
		t.Fatal("unexpected UA normalization")
	}
	for i := 0; i < 40; i++ {
		events := s.observe(54, 10000+int64(i), "mihomo", clientVersion(ua, "mihomo"), fmt.Sprintf("192.0.2.%d", i+1))
		if i == 19 {
			if len(events) != 1 || events[0].kind != "sub_frequent" {
				t.Fatal("missing rate event")
			}
		} else if len(events) != 0 {
			t.Fatal("duplicate or premature alert")
		}
	}
	for i, addr := range []string{"2001:db8:aaa::1", "2001:db8:aaa::2", "198.51.100.88"} {
		events := s.observe(54, 10100, "mihomo", "1.19.8", addr)
		if (i == 2) != (len(events) == 1 && events[0].kind == "sub_diverse") {
			t.Fatalf("network event at %d: %v", i, events)
		}
	}
	for _, client := range []string{"curl", "clash", "stash"} {
		s.observe(55, 10102, client, "", "")
	}
	dist, warn := s.snapshot(10102)
	if len(dist) != 2 || len(warn) != 2 || warn[0].Clients != 3 || !warn[0].Diverse || warn[1].Networks != 3 || warn[1].Count != subMaxSamples {
		t.Fatalf("%v %v", dist, warn)
	}
	out, _ := json.Marshal([]any{dist, warn})
	for _, v := range []string{"SECRET", "192.0.", "2001:", "198.51."} {
		if strings.Contains(string(out), v) {
			t.Fatal("private field in result")
		}
	}
	if dist, warn = s.snapshot(10702); len(warn) != 0 || len(dist) != 2 {
		t.Fatal("short window")
	}
	if dist, _ = s.snapshot(96502); len(dist) != 0 {
		t.Fatal("retention")
	}
}
func TestSubscriptionWatchBoundedConcurrent(t *testing.T) {
	var s subscriptionWatch
	var wg sync.WaitGroup
	for worker := 0; worker < 4; worker++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := worker; i < subMaxUsers+10; i += 4 {
				s.observe(int64(i+1), 10000, "clash", "1.0", "192.0.2.1")
			}
		}()
	}
	wg.Wait()
	dist, _ := s.snapshot(10001)
	if len(dist) != 1 || dist[0].Users != subMaxUsers {
		t.Fatal("user limit")
	}
}
