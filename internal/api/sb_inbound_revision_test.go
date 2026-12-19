package api

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"qingzhou/internal/store"
)

func TestInboundEditorRevisionGuardsTwoEditors(t *testing.T) {
	a, st := newUserEditAPI(t)
	id, err := st.SaveSbInbound(&store.SbInbound{Type: "vless", Tag: "first", ListenPort: 443, Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	get := func() int64 {
		rec := httptest.NewRecorder()
		a.handleAdminListSbInbounds(rec, httptest.NewRequest(http.MethodGet, "/", nil))
		var env struct{ Data []store.SbInbound }
		if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil || len(env.Data) != 1 || env.Data[0].Revision <= 0 {
			t.Fatalf("missing revision: %d, decode %v", rec.Code, err)
		}
		return env.Data[0].Revision
	}
	write := func(method string, target int64, browser bool, fields map[string]any) *httptest.ResponseRecorder {
		body, _ := json.Marshal(fields)
		r := httptest.NewRequest(method, "/", bytes.NewReader(body))
		if target != 0 {
			r = withURLParam(r, "id", strconv.FormatInt(target, 10))
		}
		if browser {
			r.Header.Set("Origin", "https://panel.example.invalid")
		}
		w := httptest.NewRecorder()
		a.handleAdminSaveSbInbound(w, r)
		return w
	}
	first, second := get(), get()
	if first != second {
		t.Fatal("reads must not modify revision")
	}
	committed := write(http.MethodPut, id, true, map[string]any{"revision": first, "tag": "winner", "listen_port": 443})
	if committed.Code != http.StatusOK {
		t.Fatalf("first editor failed: %d %s", committed.Code, committed.Body.String())
	}
	stale := write(http.MethodPut, id, true, map[string]any{"revision": second, "tag": "loser", "listen_port": 444})
	if stale.Code != http.StatusConflict {
		t.Fatalf("expected 409, got %d %s", stale.Code, stale.Body.String())
	}
	oldTab := write(http.MethodPut, id, true, map[string]any{"tag": "browser-overwrite", "listen_port": 445})
	if oldTab.Code != http.StatusPreconditionRequired {
		t.Fatalf("expected 428, got %d %s", oldTab.Code, oldTab.Body.String())
	}
	live, err := st.GetSbInbound(id)
	if err != nil || live.Tag != "winner" || live.ListenPort != 443 || live.Revision <= first {
		t.Fatalf("wrong persisted outcome: %+v %v", live, err)
	}
	// A previously read row cannot bypass the atomic store condition.
	live.Tag = "stale-direct"
	if _, err := st.SaveSbInboundAtRevision(live, first); !errors.Is(err, store.ErrSbInboundRevision) {
		t.Fatalf("want atomic conflict, got %v", err)
	}
	if rec := write(http.MethodPut, id, true, map[string]any{"enabled": false}); rec.Code != http.StatusOK {
		t.Fatalf("legacy toggle: %d %s", rec.Code, rec.Body.String())
	}
	if rec := write(http.MethodPut, id, false, map[string]any{"tag": "automation"}); rec.Code != http.StatusOK {
		t.Fatalf("legacy API write: %d %s", rec.Code, rec.Body.String())
	}
	forged := write(http.MethodPost, 0, true, map[string]any{"id": id, "tag": "attempt", "type": "vless", "listen_port": 451})
	if forged.Code != http.StatusOK {
		t.Fatalf("POST create: %d %s", forged.Code, forged.Body.String())
	}
	live, err = st.GetSbInbound(id)
	if err != nil || live.Tag != "automation" || live.Enabled {
		t.Fatalf("compatibility or POST id guard failed: %+v %v", live, err)
	}
}
