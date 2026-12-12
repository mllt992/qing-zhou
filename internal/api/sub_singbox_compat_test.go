package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"qingzhou/internal/store"
)

func TestSubscriptionSingboxDocumentFollowsClientVersion(t *testing.T) {
	a, st := newResetSubAPI(t)
	if _, err := st.CreateUser(store.NewUser{Username: "sub-sb", PasswordHash: "x", SubToken: "SBVER_TOKEN"}); err != nil {
		t.Fatal(err)
	}
	get := func(query, ua string) string {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, "/sub/SBVER_TOKEN"+query, nil)
		if ua != "" {
			r.Header.Set("User-Agent", ua)
		}
		w := httptest.NewRecorder()
		a.Router().ServeHTTP(w, r)
		if w.Code != http.StatusOK {
			t.Fatalf("GET %s ua=%q = %d %s", query, ua, w.Code, w.Body.String())
		}
		return w.Body.String()
	}

	legacy := get("?format=singbox", "SFI/1.13.9 (io.nekohasekai.sfa)")
	if !strings.Contains(legacy, `"download_detour"`) || strings.Contains(legacy, `"http_client"`) {
		t.Fatalf("1.13 client did not keep download_detour:\n%s", legacy)
	}
	unknown := get("?format=singbox", "")
	if unknown != legacy {
		t.Fatal("missing User-Agent changed the legacy sing-box document")
	}

	modern := get("?format=singbox", "SFA/1.16.0")
	if strings.Contains(modern, "download_detour") || strings.Contains(modern, "independent_cache") || strings.Contains(modern, "store_rdrc") {
		t.Fatalf("1.16 client still received removed fields:\n%s", modern)
	}
	if !strings.Contains(modern, `"http_client"`) || !strings.Contains(modern, `"store_dns"`) {
		t.Fatalf("1.16 client missing http_client/store_dns:\n%s", modern)
	}

	forced := get("?format=singbox&rule_set_download=http", "sing-box 1.12.0")
	if strings.Contains(forced, "download_detour") || !strings.Contains(forced, `"http_client"`) {
		t.Fatal("rule_set_download=http did not select the 1.14–1.16 document")
	}
	kept := get("?format=singbox&rule_set_download=legacy", "SFA/1.16.0")
	if !strings.Contains(kept, `"download_detour"`) || strings.Contains(kept, `"http_client"`) {
		t.Fatal("rule_set_download=legacy did not keep the 1.12 document")
	}
}
