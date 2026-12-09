package themes

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
)

const (
	// TrustBuiltin is the embedded fallback catalog. It has no download URLs.
	TrustBuiltin = "builtin"
	// TrustSigned means the official catalog URL returned bytes whose detached
	// ed25519 signature matches the public key compiled into this binary.
	TrustSigned = "signed"
	// TrustUnsigned means the official catalog was fetched but no compiled key
	// could verify it (missing key, or no catalog.json.sig). Entries are not verified.
	TrustUnsigned = "unsigned"
	// TrustInvalid means a signature was present on the official catalog and
	// did not verify. Those bytes are discarded.
	TrustInvalid = "invalid"
	// TrustCustom means QZ_THEME_CATALOG_URL pointed somewhere other than the
	// official catalog. Even a valid signature does not mark those entries verified.
	TrustCustom = "custom"

	// ThirdPartyTrustWarning is the operator-facing statement that a theme runs
	// with the admin's full privileges. The admin UI and docs repeat it.
	ThirdPartyTrustWarning = "主题包是第三方前端代码，会在管理员的浏览器里以完整管理权限运行：它可以读取登录状态并调用全部管理接口。请只从你信任的来源安装。离线上传，以及来自未签名或自定义目录的主题，在「试用」和「设为全站默认」之前必须再次确认。"
)

// officialCatalogPublicKey is the ed25519 public key that signs the official
// theme catalog. It is public: the same value is the RELEASE_PUBLIC_KEY secret
// and the key embedded in the v0.3.0–v0.3.3 release binaries. Installed panels
// already trust it. Do not rotate it.
//
// The catalog key has a source default so CI — including fork pull requests,
// which cannot read Actions secrets — and ordinary `go build` / Docker images
// can verify themes/catalog.json.sig. The release-asset key does not: see
// updater.ReleasePublicKey. -X overrides this default either way.
const officialCatalogPublicKey = "6aZJh1fIBSQKxBiCOFIyTRn/9yVvWOuKXZ88o6KLzWs="

// CatalogPublicKey is the base64-encoded ed25519 public key that signs
// themes/catalog.json. It defaults to officialCatalogPublicKey. Release builds
// keep that default. RELEASE_PUBLIC_KEY overrides only updater.ReleasePublicKey.
// A fork that wants its own catalog key sets THEME_CATALOG_PUBLIC_KEY, which
// release.yml injects with:
//
//	go build -ldflags "-X qingzhou/internal/themes.CatalogPublicKey=<base64>"
//
// and then requires themes/catalog.json.sig to verify with that key. An empty
// value (that -X flag with an empty string, or OverrideCatalogPublicKey(""))
// never treats a catalog as verified. The private key stays in the
// RELEASE_SIGNING_KEY secret. Do not commit it and do not print it.
// .github/workflows/sign-catalog.yml signs the catalog on main with a signer
// pinned to a reviewed commit. The private key is not in the environment of
// the step that runs repository tests. Maintainers who have the key can also run:
//
//	QZ_SIGNING_KEY=<private> bash scripts/sign-catalog.sh
//
// which writes themes/catalog.json.sig. Unsigned or invalid catalogs stay usable
// for operators who accept the extra confirmation, but they are not "verified".
var CatalogPublicKey = officialCatalogPublicKey

var (
	catalogKeyMu               sync.RWMutex
	officialCatalogURLOverride string
	errNoCatalogKey            = errors.New("no catalog public key compiled in")
)

// OverrideCatalogPublicKey replaces the compiled catalog public key until restore
// is called. Tests use a key generated in memory; production leaves this alone.
func OverrideCatalogPublicKey(b64 string) (restore func()) {
	catalogKeyMu.Lock()
	prev := CatalogPublicKey
	CatalogPublicKey = b64
	catalogKeyMu.Unlock()
	return func() {
		catalogKeyMu.Lock()
		CatalogPublicKey = prev
		catalogKeyMu.Unlock()
	}
}

// OverrideOfficialCatalogURL marks raw as the only URL whose valid signature may
// mark catalog entries verified. An empty raw restores the built-in default URL.
// Tests point this at a local signed catalog; production does not call it.
func OverrideOfficialCatalogURL(raw string) (restore func()) {
	catalogKeyMu.Lock()
	prev := officialCatalogURLOverride
	officialCatalogURLOverride = strings.TrimSpace(raw)
	catalogKeyMu.Unlock()
	return func() {
		catalogKeyMu.Lock()
		officialCatalogURLOverride = prev
		catalogKeyMu.Unlock()
	}
}

func activeOfficialCatalogURL() string {
	catalogKeyMu.RLock()
	override := officialCatalogURLOverride
	catalogKeyMu.RUnlock()
	if override != "" {
		return override
	}
	return DefaultCatalogURL
}

func currentCatalogPublicKey() (ed25519.PublicKey, error) {
	catalogKeyMu.RLock()
	s := strings.TrimSpace(CatalogPublicKey)
	catalogKeyMu.RUnlock()
	if s == "" {
		return nil, errNoCatalogKey
	}
	b, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		return nil, fmt.Errorf("主题目录公钥不是合法的 base64: %w", err)
	}
	if len(b) != ed25519.PublicKeySize {
		return nil, fmt.Errorf("主题目录公钥长度为 %d 字节，应为 %d", len(b), ed25519.PublicKeySize)
	}
	return ed25519.PublicKey(b), nil
}

// AllowsVerifiedInstall reports whether entries in this catalog may be marked
// verified. Only a signature-checked official catalog qualifies. Custom,
// unsigned, invalid, and built-in catalogs do not.
func (c Catalog) AllowsVerifiedInstall() bool {
	return c.Trust == TrustSigned
}

func (m *Manager) resolvedCatalogURL() string {
	if m == nil || strings.TrimSpace(m.catalogURL) == "" {
		return DefaultCatalogURL
	}
	return strings.TrimSpace(m.catalogURL)
}

func (m *Manager) isOfficialCatalog(raw string) bool {
	return normalizeCatalogURL(raw) == normalizeCatalogURL(activeOfficialCatalogURL()) &&
		normalizeCatalogURL(raw) == normalizeCatalogURL(m.resolvedCatalogURL())
}

// normalizeCatalogURL canonicalizes a catalog URL for the official-vs-custom check.
// Scheme and host are case-insensitive, an explicit :443/:80 is dropped, a trailing
// slash on the path is ignored, and query string plus fragment are not part of the
// identity (a cache-buster must not turn the official catalog into a custom one).
// The path itself stays case-sensitive.
func normalizeCatalogURL(raw string) string {
	raw = strings.TrimSpace(raw)
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return strings.TrimRight(raw, "/")
	}
	u.Scheme = strings.ToLower(u.Scheme)
	host := strings.ToLower(u.Hostname())
	port := u.Port()
	if (u.Scheme == "https" && port == "443") || (u.Scheme == "http" && port == "80") {
		port = ""
	}
	if port == "" {
		u.Host = host
	} else {
		u.Host = net.JoinHostPort(host, port)
	}
	u.User = nil
	if u.Path != "/" {
		u.Path = strings.TrimRight(u.Path, "/")
	}
	u.RawPath = ""
	u.RawQuery = ""
	u.Fragment = ""
	u.RawFragment = ""
	return u.String()
}

func catalogSignatureURL(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" {
		return "", errors.New("URL 格式无效")
	}
	u.Path += ".sig"
	return u.String(), nil
}

// classifyCatalogTrust decides whether body may be treated as a verified catalog.
// An invalid signature on the official URL rejects the body (reject=true).
// A custom URL is never verified, whether or not its signature happens to match.
func (m *Manager) classifyCatalogTrust(ctx context.Context, client *http.Client, rawURL string, body []byte) (trust, signature string, reject error) {
	official := m.isOfficialCatalog(rawURL)
	pub, err := currentCatalogPublicKey()
	if err != nil {
		if official {
			return TrustUnsigned, "no-key", nil
		}
		return TrustCustom, "no-key", nil
	}
	sig, sigErr := m.fetchCatalogSignature(ctx, client, rawURL)
	if sigErr != nil || len(sig) == 0 {
		if official {
			return TrustUnsigned, "missing", nil
		}
		return TrustCustom, "missing", nil
	}
	if err := verifyCatalogSignature(pub, body, sig); err != nil {
		if official {
			return TrustInvalid, "invalid", err
		}
		return TrustCustom, "invalid", nil
	}
	if official {
		return TrustSigned, "valid", nil
	}
	return TrustCustom, "valid", nil
}

func (m *Manager) fetchCatalogSignature(ctx context.Context, client *http.Client, rawURL string) ([]byte, error) {
	sigURL, err := catalogSignatureURL(rawURL)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, sigURL, nil)
	if err != nil {
		return nil, err
	}
	resp, err := m.doCatalogRequest(client, req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return nil, errors.New("签名不存在")
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("获取主题目录签名返回 HTTP %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4<<10))
	if err != nil {
		return nil, err
	}
	return raw, nil
}

func verifyCatalogSignature(pub ed25519.PublicKey, body, sig []byte) error {
	raw, err := decodeDetachedSignature(sig)
	if err != nil {
		return err
	}
	if len(raw) != ed25519.SignatureSize {
		return fmt.Errorf("主题目录签名长度为 %d 字节，应为 %d", len(raw), ed25519.SignatureSize)
	}
	if !ed25519.Verify(pub, body, raw) {
		return errors.New("主题目录签名与内置公钥不匹配")
	}
	return nil
}

// decodeDetachedSignature accepts the base64 form tools/sign writes, or hex.
// A 128-char hex signature is also valid base64 and would decode to the wrong
// length, so hex wins when it is exactly a signature.
func decodeDetachedSignature(sig []byte) ([]byte, error) {
	s := strings.TrimSpace(string(sig))
	if s == "" {
		return nil, errors.New("签名为空")
	}
	if h, err := decodeHexSignature(s); err == nil && len(h) == ed25519.SignatureSize {
		return h, nil
	}
	b64, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		return nil, errors.New("签名既不是 base64 也不是 hex")
	}
	return b64, nil
}

func decodeHexSignature(s string) ([]byte, error) {
	if len(s)%2 != 0 {
		return nil, errors.New("odd length")
	}
	out := make([]byte, len(s)/2)
	for i := 0; i < len(out); i++ {
		hi, err := hexNibble(s[2*i])
		if err != nil {
			return nil, err
		}
		lo, err := hexNibble(s[2*i+1])
		if err != nil {
			return nil, err
		}
		out[i] = hi<<4 | lo
	}
	return out, nil
}

func hexNibble(c byte) (byte, error) {
	switch {
	case c >= '0' && c <= '9':
		return c - '0', nil
	case c >= 'a' && c <= 'f':
		return c - 'a' + 10, nil
	case c >= 'A' && c <= 'F':
		return c - 'A' + 10, nil
	}
	return 0, fmt.Errorf("invalid hex")
}
