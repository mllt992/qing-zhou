package themes

import (
	"bytes"
	"encoding/json"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"

	"golang.org/x/net/html"

	"qingzhou/internal/config"
)

var rootAssetAttr = regexp.MustCompile(`(?i)(href|src)=(["'])/(assets/|qingzhou-mark\.svg)`)

// RuntimeThemeInfo is injected as window.__QZ_THEME__ inside served external theme HTML.
type RuntimeThemeInfo struct {
	ID          string `json:"id"`
	Version     string `json:"version"`
	Name        string `json:"name"`
	Trial       bool   `json:"trial"`
	Verified    bool   `json:"verified"`
	RecoveryURL string `json:"recoveryUrl"`
	AssetBase   string `json:"assetBase"`
	// TrialExp is the unix expiry of an admin trial. External themes reload
	// the page shortly after this instant so an expired cookie cannot keep
	// the trial UI on screen.
	TrialExp int64 `json:"trialExp,omitempty"`
}

// themeDocumentCSP lets a normal theme call same-origin /api (connect-src 'self')
// while refusing remote scripts, remote fetches, plugins, and framing.
// 'unsafe-inline' covers the injected window.__QZ_THEME__ bootstrap and typical
// SPA inline boot code. It does not allow connect/img/form to other origins, so
// a theme cannot quietly POST the session token off-site. Top-level navigation
// can still carry a token that JavaScript can read from localStorage; that
// residual risk is documented with the theme contract.
const themeDocumentCSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"

func setThemeIsolationHeaders(w http.ResponseWriter) {
	h := w.Header()
	h.Set("Content-Security-Policy", themeDocumentCSP)
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("X-Frame-Options", "DENY")
	h.Set("Referrer-Policy", "same-origin")
	h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
}

// NewHTTPHandler wraps the built-in SPA handler with versioned theme bundle serving,
// signed admin trial cookie routing, and automatic fallback to built-in Vue.
// trialAllowed, when non-nil, must accept the cookie (live admin user and session)
// before a trial theme is served. A nil gate keeps signature-only checks for tests
// that do not have a user store; the HTTP server always passes a gate.
func NewHTTPHandler(builtin http.Handler, mgr *Manager, state *StateStore, trialSecret []byte, trialAllowed func(*TrialSelection) bool) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// QZ_THEME=builtin wins over QZ_WEB_DIR and any installed theme so an
		// operator can get the embedded Vue UI back without a local password.
		if config.BuiltinThemeForced() {
			serveBuiltin(w, r, builtin, trialNotice(mgr, trialSecret, r, trialAllowed))
			return
		}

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
		var trialExp int64
		var brokenTrial *RuntimeThemeInfo

		if mgr != nil {
			if sel := acceptedTrial(trialSecret, r, trialAllowed); sel != nil {
				if it, err := mgr.Get(sel.ID, sel.Version); err == nil {
					chosen = it
					isTrial = true
					trialExp = sel.Exp
				} else {
					brokenTrial = trialInfoFromSelection(sel, nil)
				}
			}
			if chosen == nil && state != nil {
				st, err := state.Load()
				if err != nil {
					log.Printf("theme: 读取全站主题状态失败，回退内置前端: %v", err)
				} else if !st.Active.IsBuiltin() {
					if it, err := mgr.Get(st.Active.ID, st.Active.Version); err == nil {
						chosen = it
					}
				}
			}
		}

		if chosen == nil {
			// Built-in Vue fallback. Mark Vary: Cookie on HTML entry so proxies never
			// serve cached Vue HTML to an admin browser carrying a trial cookie.
			serveBuiltin(w, r, builtin, brokenTrial)
			return
		}

		// 3. Serve from chosen installed theme.
		serveInstalledTheme(w, r, mgr, chosen, isTrial, trialExp, builtin)
	})
}

func acceptedTrial(secret []byte, r *http.Request, trialAllowed func(*TrialSelection) bool) *TrialSelection {
	sel := ParseTrialCookie(secret, r)
	if sel == nil {
		return nil
	}
	if trialAllowed != nil && !trialAllowed(sel) {
		return nil
	}
	return sel
}

func trialNotice(mgr *Manager, secret []byte, r *http.Request, trialAllowed func(*TrialSelection) bool) *RuntimeThemeInfo {
	sel := acceptedTrial(secret, r, trialAllowed)
	if sel == nil {
		return nil
	}
	var it *InstalledTheme
	if mgr != nil {
		it, _ = mgr.Get(sel.ID, sel.Version)
	}
	return trialInfoFromSelection(sel, it)
}

func trialInfoFromSelection(sel *TrialSelection, it *InstalledTheme) *RuntimeThemeInfo {
	if sel == nil {
		return nil
	}
	info := RuntimeThemeInfo{
		ID:          sel.ID,
		Version:     sel.Version,
		Trial:       true,
		RecoveryURL: RecoveryPath,
		TrialExp:    sel.Exp,
	}
	if it != nil {
		info.Name = it.Name
		info.Verified = it.Verified
		info.AssetBase = ThemeRef{ID: it.ID, Version: it.Version}.AssetBasePath()
	}
	return &info
}

// serveBuiltin serves the embedded (or test) frontend. When info is set, HTML
// responses gain window.__QZ_THEME__ so the built-in trial banner can run even
// though the external theme itself is not being served.
func serveBuiltin(w http.ResponseWriter, r *http.Request, builtin http.Handler, info *RuntimeThemeInfo) {
	w.Header().Add("Vary", "Cookie")
	if info == nil {
		builtin.ServeHTTP(w, r)
		return
	}
	bw := &bufferWriter{ResponseWriter: w, code: http.StatusOK}
	builtin.ServeHTTP(bw, r)
	body := bw.buf.Bytes()
	if injected := InjectTrialNotice(body, *info); injected != nil {
		// The embedded file server may have set Content-Length for the original
		// document. Drop it so the injected trial script is not truncated.
		w.Header().Del("Content-Length")
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(bw.code)
		_, _ = w.Write(injected)
		return
	}
	w.WriteHeader(bw.code)
	_, _ = w.Write(body)
}

type bufferWriter struct {
	http.ResponseWriter
	code int
	buf  bytes.Buffer
}

func (b *bufferWriter) WriteHeader(code int) { b.code = code }

func (b *bufferWriter) Write(p []byte) (int, error) { return b.buf.Write(p) }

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

	setThemeIsolationHeaders(w)
	if strings.HasPrefix(cleanRel, "assets/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		w.Header().Set("Cache-Control", "public, max-age=300")
	}

	serveThemeFile(w, r, dir, cleanRel, st)
}

func serveInstalledTheme(w http.ResponseWriter, r *http.Request, mgr *Manager, it *InstalledTheme, isTrial bool, trialExp int64, fallback http.Handler) {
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
				setThemeIsolationHeaders(w)
				w.Header().Set("Cache-Control", "no-store, must-revalidate")
				serveThemeFile(w, r, dir, cleanRel, st)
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
		Verified:    it.Verified,
		RecoveryURL: RecoveryPath,
		AssetBase:   ref.AssetBasePath(),
		TrialExp:    trialExp,
	})
	htmlBytes = InjectRoutingEntry(htmlBytes, it.Capabilities)

	setThemeIsolationHeaders(w)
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

	rewritten, sawHead := rewriteHTMLHead(out, inject.Bytes(), true)
	if !sawHead {
		if rewritten == nil {
			rewritten = out
		}
		return append(append([]byte{}, inject.Bytes()...), rewritten...)
	}
	return rewritten
}

// InjectTrialNotice inserts window.__QZ_THEME__ into an HTML document without
// adding a <base> tag (the built-in Vue app must keep resolving /assets from /).
// Non-HTML bodies, and documents with no real head element, are returned as nil
// so callers can detect "not HTML". A <header> tag is not a head element.
func InjectTrialNotice(raw []byte, info RuntimeThemeInfo) []byte {
	if len(raw) == 0 {
		return nil
	}
	metaJSON, _ := json.Marshal(info)
	metaJSON = bytes.ReplaceAll(metaJSON, []byte("</"), []byte(`<\/`))
	snippet := append([]byte(`<script>window.__QZ_THEME__=`), metaJSON...)
	snippet = append(snippet, []byte(`;</script>`)...)
	rewritten, sawHead := rewriteHTMLHead(raw, snippet, false)
	if !sawHead {
		return nil
	}
	return rewritten
}

// rewriteHTMLHead inserts inject immediately after the first real <head> start
// tag. When stripBase is set, real <base> elements are removed; text inside
// script or style is left untouched. sawHead is false when the document has
// no head element. <header> is not a head element.
func rewriteHTMLHead(raw, inject []byte, stripBase bool) ([]byte, bool) {
	z := html.NewTokenizer(bytes.NewReader(raw))
	var out bytes.Buffer
	out.Grow(len(raw) + len(inject))
	sawHead := false
	for {
		tt := z.Next()
		if tt == html.ErrorToken {
			if err := z.Err(); err != nil && !errorsIsEOF(err) {
				return nil, false
			}
			break
		}
		tok := z.Token()
		rawTok := z.Raw()
		if !sawHead && (tt == html.StartTagToken || tt == html.SelfClosingTagToken) && tok.Data == "head" {
			sawHead = true
			out.Write(rawTok)
			out.Write(inject)
			continue
		}
		if stripBase && (tt == html.StartTagToken || tt == html.SelfClosingTagToken) && tok.Data == "base" {
			continue
		}
		out.Write(rawTok)
	}
	if !sawHead {
		return out.Bytes(), false
	}
	return out.Bytes(), true
}

func errorsIsEOF(err error) bool {
	return err == io.EOF
}

func serveThemeFile(w http.ResponseWriter, r *http.Request, dir, cleanRel string, info fs.FileInfo) {
	f, err := os.Open(filepath.Join(dir, filepath.FromSlash(cleanRel)))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	// ServeContent does not redirect /index.html the way FileServer does.
	// That redirect becomes a 404 under the versioned /_qz/themes prefix.
	http.ServeContent(w, r, info.Name(), info.ModTime(), f)
}

func isForbiddenAsset(cleanRel string) bool {
	for _, seg := range strings.Split(cleanRel, "/") {
		if strings.HasPrefix(seg, ".") {
			return true
		}
	}
	return cleanRel == metaFileName
}
