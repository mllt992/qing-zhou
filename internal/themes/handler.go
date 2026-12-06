package themes

import (
	"bytes"
	"encoding/json"
	"io/fs"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
)

var (
	headOpenRe        = regexp.MustCompile(`(?i)<head[^>]*>`)
	existingBaseTagRe = regexp.MustCompile(`(?i)<base\b[^>]*>`)
	rootAssetAttr     = regexp.MustCompile(`(?i)(href|src)=(["'])/(assets/|qingzhou-mark\.svg)`)
)

// RuntimeThemeInfo is injected as window.__QZ_THEME__ inside served external theme HTML.
type RuntimeThemeInfo struct {
	ID          string `json:"id"`
	Version     string `json:"version"`
	Name        string `json:"name"`
	Trial       bool   `json:"trial"`
	RecoveryURL string `json:"recoveryUrl"`
	AssetBase   string `json:"assetBase"`
}

// NewHTTPHandler wraps the built-in SPA handler with versioned theme bundle serving,
// signed admin trial cookie routing, and automatic fallback to built-in Vue.
func NewHTTPHandler(builtin http.Handler, mgr *Manager, state *StateStore, trialSecret []byte) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Preserve QZ_WEB_DIR for local development and operator hot-swap overrides.
		if os.Getenv("QZ_WEB_DIR") != "" {
			builtin.ServeHTTP(w, r)
			return
		}

		cleanPath := path.Clean("/" + r.URL.Path)

		// 1. Versioned static assets: /_qz/themes/{id}/{version}/{file...}
		if strings.HasPrefix(cleanPath, AssetPrefix) {
			serveVersionedAsset(w, r, mgr, strings.TrimPrefix(cleanPath, AssetPrefix))
			return
		}

		// Built-in Vue tabs can request lazy chunks after the site default changes.
		if strings.HasPrefix(cleanPath, "/assets/") {
			builtin.ServeHTTP(w, r)
			return
		}

		// 2. Resolve effective theme: valid trial cookie -> site default -> built-in Vue.
		var chosen *InstalledTheme
		isTrial := false

		if mgr != nil {
			if sel := ParseTrialCookie(trialSecret, r); sel != nil {
				if it, err := mgr.Get(sel.ID, sel.Version); err == nil {
					chosen = it
					isTrial = true
				}
			}
			if chosen == nil && state != nil {
				st := state.Load()
				if !st.Active.IsBuiltin() {
					if it, err := mgr.Get(st.Active.ID, st.Active.Version); err == nil {
						chosen = it
					}
				}
			}
		}

		if chosen == nil {
			// Built-in Vue fallback. Mark Vary: Cookie on HTML entry so proxies never
			// serve cached Vue HTML to an admin browser carrying a trial cookie.
			w.Header().Add("Vary", "Cookie")
			builtin.ServeHTTP(w, r)
			return
		}

		// 3. Serve from chosen installed theme.
		serveInstalledTheme(w, r, mgr, chosen, isTrial, builtin)
	})
}

func serveVersionedAsset(w http.ResponseWriter, r *http.Request, mgr *Manager, tail string) {
	if mgr == nil {
		http.NotFound(w, r)
		return
	}
	parts := strings.SplitN(strings.TrimPrefix(tail, "/"), "/", 3)
	if len(parts) < 3 {
		http.NotFound(w, r)
		return
	}
	id, ver, rel := parts[0], parts[1], parts[2]
	if ValidateID(id) != nil || ValidateVersion(ver) != nil {
		http.NotFound(w, r)
		return
	}
	cleanRel, err := ValidateRelPath(rel)
	if err != nil || isForbiddenAsset(cleanRel) {
		http.NotFound(w, r)
		return
	}
	dir, err := mgr.ThemeDir(id, ver)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	sub := os.DirFS(dir)
	st, err := fs.Stat(sub, cleanRel)
	if err != nil || st.IsDir() {
		http.NotFound(w, r)
		return
	}

	if strings.HasPrefix(cleanRel, "assets/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		w.Header().Set("Cache-Control", "public, max-age=300")
	}

	r2 := r.Clone(r.Context())
	r2.URL.Path = "/" + cleanRel
	http.FileServer(http.FS(sub)).ServeHTTP(w, r2)
}

func serveInstalledTheme(w http.ResponseWriter, r *http.Request, mgr *Manager, it *InstalledTheme, isTrial bool, fallback http.Handler) {
	dir, err := mgr.ThemeDir(it.ID, it.Version)
	if err != nil {
		fallback.ServeHTTP(w, r)
		return
	}
	sub := os.DirFS(dir)
	reqRel := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")

	// Serve non-entry static files if present inside the theme root (e.g. favicon).
	if reqRel != "" && reqRel != "index.html" && reqRel != it.Entry {
		if cleanRel, err := ValidateRelPath(reqRel); err == nil && !isForbiddenAsset(cleanRel) {
			if st, err := fs.Stat(sub, cleanRel); err == nil && !st.IsDir() {
				w.Header().Set("Cache-Control", "no-store, must-revalidate")
				r2 := r.Clone(r.Context())
				r2.URL.Path = "/" + cleanRel
				http.FileServer(http.FS(sub)).ServeHTTP(w, r2)
				return
			}
		}
	}

	raw, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(it.Entry)))
	if err != nil || len(raw) == 0 {
		fallback.ServeHTTP(w, r)
		return
	}

	ref := ThemeRef{ID: it.ID, Version: it.Version}
	htmlBytes := PrepareEntryHTML(raw, RuntimeThemeInfo{
		ID:          it.ID,
		Version:     it.Version,
		Name:        it.Name,
		Trial:       isTrial,
		RecoveryURL: RecoveryPath,
		AssetBase:   ref.AssetBasePath(),
	})

	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store, must-revalidate")
	w.Header().Add("Vary", "Cookie")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(htmlBytes)
}

// PrepareEntryHTML ensures an installed theme's entry HTML loads all relative assets from
// its versioned prefix (/_qz/themes/<id>/<version>/) and exposes window.__QZ_THEME__.
func PrepareEntryHTML(raw []byte, info RuntimeThemeInfo) []byte {
	// Rewrite root-absolute /assets/... and /qingzhou-mark.svg so standard Vite builds
	// also resolve through <base href="/_qz/themes/<id>/<version>/">.
	out := rootAssetAttr.ReplaceAll(raw, []byte(`${1}=${2}${3}`))
	// Strip any existing <base ...> element so relative URLs always resolve inside
	// the versioned /_qz/themes/<id>/<version>/ namespace instead of /assets/.
	out = existingBaseTagRe.ReplaceAll(out, nil)

	metaJSON, _ := json.Marshal(info)
	// Prevent </script> breakout inside inline JSON script tag.
	metaJSON = bytes.ReplaceAll(metaJSON, []byte("</"), []byte(`<\/`))

	var inject bytes.Buffer
	inject.WriteString(`<base href="`)
	inject.WriteString(info.AssetBase)
	inject.WriteString(`">`)
	inject.WriteString(`<script>window.__QZ_THEME__=`)
	inject.Write(metaJSON)
	inject.WriteString(`;</script>`)

	if loc := headOpenRe.FindIndex(out); loc != nil {
		var buf bytes.Buffer
		buf.Grow(len(out) + inject.Len())
		buf.Write(out[:loc[1]])
		buf.Write(inject.Bytes())
		buf.Write(out[loc[1]:])
		return buf.Bytes()
	}
	return append(inject.Bytes(), out...)
}

func isForbiddenAsset(cleanRel string) bool {
	for _, seg := range strings.Split(cleanRel, "/") {
		if strings.HasPrefix(seg, ".") {
			return true
		}
	}
	return cleanRel == metaFileName
}
