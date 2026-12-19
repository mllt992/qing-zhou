package updater

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

type releaseListTransport func(*http.Request) (*http.Response, error)

func (f releaseListTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestListReleasesIncludesNotesForRecentFive(t *testing.T) {
	m := New(nil, nil)
	m.client.Transport = releaseListTransport(func(r *http.Request) (*http.Response, error) {
		releases := []ghRelease{{TagName: "v9.0.0", Draft: true, Body: "unpublished"}}
		for i := 8; i >= 2; i-- {
			releases = append(releases, ghRelease{
				TagName: fmt.Sprintf("v1.0.%d", i), Body: fmt.Sprintf("notes-%d", i),
				Assets: []ghAsset{{Name: assetName(), Size: 42}},
			})
		}
		w := httptest.NewRecorder()
		if err := json.NewEncoder(w).Encode(releases); err != nil {
			t.Fatal(err)
		}
		return w.Result(), nil
	})
	got, err := m.ListReleases(context.Background(), 30)
	if err != nil || len(got) != 7 {
		t.Fatalf("got %d releases, err = %v", len(got), err)
	}
	for i, rel := range got {
		want := ""
		if i < 5 {
			want = fmt.Sprintf("notes-%d", 8-i)
		}
		if rel.Tag != fmt.Sprintf("v1.0.%d", 8-i) || rel.Notes != want || !rel.Downloadable || rel.AssetSize != 42 {
			t.Fatalf("entry %d: unexpected release: %#v", i, rel)
		}
	}
}
