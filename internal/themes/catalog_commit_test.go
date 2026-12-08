package themes

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// TestCommittedCatalogSignature is the CI gate for themes/catalog.json.sig.
//
// The release private key lives only in the RELEASE_SIGNING_KEY Actions
// secret, so contributors and fork pull requests cannot produce a signature.
// .github/workflows/sign-catalog.yml signs themes/catalog.json after it reaches
// main. The public key is compiled in (see officialCatalogPublicKey), so this
// test does not read secrets and works on fork PRs.
//
// Policy (QZ_CATALOG_SIG_POLICY=ci, set only by .github/workflows/ci.yml):
//
//   - No .sig file, and this change does not touch it: pass.
//   - Signature verifies: pass.
//   - pull_request that changes themes/catalog.json.sig and the result does not
//     verify (including a PR that changes catalog.json and commits a mismatching
//     or deleted .sig): fail.
//   - pull_request that does not change the .sig: warn and pass. A catalog.json
//     edit is signed on main after merge. An unrelated PR during that window
//     stays green.
//   - push where themes/catalog.json changed, or where the .sig file itself did
//     not change: warn and pass. That covers the window before sign-catalog.yml
//     commits, and later pushes if the signing secret is missing, so main does
//     not stay red.
//   - push that changes only themes/catalog.json.sig and the result does not
//     verify: fail.
//   - Anything else, including local runs, workflow_dispatch, and the sign
//     workflow (which does not set QZ_CATALOG_SIG_POLICY): a present signature
//     that does not verify fails. A missing file passes.
func TestCommittedCatalogSignature(t *testing.T) {
	root := moduleRoot(t)
	catalogPath := filepath.Join(root, "themes", "catalog.json")
	sigPath := catalogPath + ".sig"
	body, err := os.ReadFile(catalogPath)
	if err != nil {
		t.Fatalf("read catalog: %v", err)
	}
	sig, err := os.ReadFile(sigPath)
	status := catalogSigMissing
	var verifyErr error
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}
	if err == nil {
		pub, keyErr := releaseCatalogPublicKey()
		if keyErr != nil {
			t.Fatalf("themes/catalog.json.sig is present but cannot be checked: %v", keyErr)
		}
		verifyErr = verifyCatalogSignature(pub, body, sig)
		if verifyErr == nil {
			status = catalogSigOK
		} else {
			status = catalogSigMismatch
		}
	}
	decision := catalogSignatureDecisionFromEnv(status)
	if decision.Fail {
		detail := "themes/catalog.json.sig is missing"
		if verifyErr != nil {
			detail = verifyErr.Error()
		}
		t.Fatalf("themes/catalog.json.sig does not verify (%s)\npolicy=%q event=%q json_changed=%q sig_changed=%q\n%s",
			detail,
			os.Getenv("QZ_CATALOG_SIG_POLICY"),
			catalogSigEvent(),
			os.Getenv("QZ_CATALOG_JSON_CHANGED"),
			os.Getenv("QZ_CATALOG_SIG_CHANGED"),
			catalogSigFailHelp)
	}
	if decision.Warn != "" {
		fmt.Printf("::warning title=Theme catalog signature::%s\n", decision.Warn)
		t.Log(decision.Warn)
		return
	}
	if status == catalogSigMissing {
		t.Log("themes/catalog.json.sig is absent; signature check skipped")
		return
	}
	t.Log("themes/catalog.json.sig matches themes/catalog.json")
}

const catalogSigFailHelp = `The signature must verify against the official catalog public key compiled into themes.CatalogPublicKey.
A pull request that changes themes/catalog.json and commits themes/catalog.json.sig fails when they do not match.
Contributors do not have the release signing key: leave themes/catalog.json.sig untouched and let .github/workflows/sign-catalog.yml sign main after merge.
A push that only updates themes/catalog.json.sig also fails when that signature does not match. A push that changes themes/catalog.json may be stale until the workflow commits; that case warns instead of failing, so a missing signing secret cannot leave main red.
Manual signing, when you have the key: QZ_SIGNING_KEY=<private> bash scripts/sign-catalog.sh
Never print the private key.`

const (
	catalogSigPushWarn = "themes/catalog.json.sig does not match themes/catalog.json. Push events allow this stale window so main stays green until Sign catalog commits a new signature, including when RELEASE_SIGNING_KEY is missing. Pull requests that change themes/catalog.json.sig must still verify."
	catalogSigPRWarn   = "themes/catalog.json.sig does not match themes/catalog.json. This pull request does not change the signature file. Contributors do not have the release signing key; Sign catalog signs themes/catalog.json on main after merge. A pull request that commits themes/catalog.json.sig must verify."
)

type catalogSigStatus int

const (
	catalogSigMissing catalogSigStatus = iota
	catalogSigMismatch
	catalogSigOK
)

type catalogSigInput struct {
	PolicyCI    bool
	Event       string
	JSONChanged bool
	SigChanged  bool
	DiffKnown   bool
	Status      catalogSigStatus
}

type catalogSigDecision struct {
	Fail bool
	Warn string
}

// decideCatalogSignature applies the policy documented on TestCommittedCatalogSignature.
func decideCatalogSignature(in catalogSigInput) catalogSigDecision {
	if in.Status == catalogSigOK {
		return catalogSigDecision{}
	}
	if !in.PolicyCI || !in.DiffKnown {
		if in.Status == catalogSigMissing {
			return catalogSigDecision{}
		}
		return catalogSigDecision{Fail: true}
	}
	switch in.Event {
	case "push":
		// catalog.json changed: sign-catalog.yml will commit a fresh .sig.
		// .sig not in this diff: an unrelated commit, or the stale window
		// after a catalog edit whose signature has not landed yet.
		if in.JSONChanged || !in.SigChanged {
			if in.Status == catalogSigMissing && !in.SigChanged {
				return catalogSigDecision{}
			}
			return catalogSigDecision{Warn: catalogSigPushWarn}
		}
		return catalogSigDecision{Fail: true}
	case "pull_request":
		if in.SigChanged {
			return catalogSigDecision{Fail: true}
		}
		if in.Status == catalogSigMissing {
			return catalogSigDecision{}
		}
		return catalogSigDecision{Warn: catalogSigPRWarn}
	default:
		if in.Status == catalogSigMissing {
			return catalogSigDecision{}
		}
		return catalogSigDecision{Fail: true}
	}
}

func catalogSignatureDecisionFromEnv(status catalogSigStatus) catalogSigDecision {
	jsonChanged, jsonOK := envBool("QZ_CATALOG_JSON_CHANGED")
	sigChanged, sigOK := envBool("QZ_CATALOG_SIG_CHANGED")
	return decideCatalogSignature(catalogSigInput{
		PolicyCI:    os.Getenv("QZ_CATALOG_SIG_POLICY") == "ci",
		Event:       catalogSigEvent(),
		JSONChanged: jsonChanged,
		SigChanged:  sigChanged,
		DiffKnown:   jsonOK && sigOK,
		Status:      status,
	})
}

func catalogSigEvent() string {
	if event := os.Getenv("QZ_CATALOG_SIG_EVENT"); event != "" {
		return event
	}
	return os.Getenv("GITHUB_EVENT_NAME")
}

func envBool(name string) (value, ok bool) {
	v, found := os.LookupEnv(name)
	if !found {
		return false, false
	}
	return v == "1", true
}

func TestDecideCatalogSignature(t *testing.T) {
	cases := []struct {
		name string
		in   catalogSigInput
		fail bool
		warn string
	}{
		{name: "match always passes", in: catalogSigInput{PolicyCI: true, Event: "pull_request", SigChanged: true, DiffKnown: true, Status: catalogSigOK}},
		{name: "strict mismatch fails", in: catalogSigInput{Status: catalogSigMismatch}, fail: true},
		{name: "strict missing passes", in: catalogSigInput{Status: catalogSigMissing}},
		{name: "unknown diff mismatch fails", in: catalogSigInput{PolicyCI: true, Event: "push", Status: catalogSigMismatch}, fail: true},
		{name: "pr catalog and bad sig fails", in: catalogSigInput{PolicyCI: true, Event: "pull_request", JSONChanged: true, SigChanged: true, DiffKnown: true, Status: catalogSigMismatch}, fail: true},
		{name: "pr bad sig only fails", in: catalogSigInput{PolicyCI: true, Event: "pull_request", SigChanged: true, DiffKnown: true, Status: catalogSigMismatch}, fail: true},
		{name: "pr deletes sig fails", in: catalogSigInput{PolicyCI: true, Event: "pull_request", SigChanged: true, DiffKnown: true, Status: catalogSigMissing}, fail: true},
		{name: "pr catalog only warns", in: catalogSigInput{PolicyCI: true, Event: "pull_request", JSONChanged: true, DiffKnown: true, Status: catalogSigMismatch}, warn: catalogSigPRWarn},
		{name: "pr unrelated stale warns", in: catalogSigInput{PolicyCI: true, Event: "pull_request", DiffKnown: true, Status: catalogSigMismatch}, warn: catalogSigPRWarn},
		{name: "pr without sig yet passes", in: catalogSigInput{PolicyCI: true, Event: "pull_request", DiffKnown: true, Status: catalogSigMissing}},
		{name: "push catalog stale warns", in: catalogSigInput{PolicyCI: true, Event: "push", JSONChanged: true, DiffKnown: true, Status: catalogSigMismatch}, warn: catalogSigPushWarn},
		{name: "push catalog and sig stale warns", in: catalogSigInput{PolicyCI: true, Event: "push", JSONChanged: true, SigChanged: true, DiffKnown: true, Status: catalogSigMismatch}, warn: catalogSigPushWarn},
		{name: "push unrelated stale warns", in: catalogSigInput{PolicyCI: true, Event: "push", DiffKnown: true, Status: catalogSigMismatch}, warn: catalogSigPushWarn},
		{name: "push sig only mismatch fails", in: catalogSigInput{PolicyCI: true, Event: "push", SigChanged: true, DiffKnown: true, Status: catalogSigMismatch}, fail: true},
		{name: "push deletes sig only fails", in: catalogSigInput{PolicyCI: true, Event: "push", SigChanged: true, DiffKnown: true, Status: catalogSigMissing}, fail: true},
		{name: "push no sig yet passes", in: catalogSigInput{PolicyCI: true, Event: "push", DiffKnown: true, Status: catalogSigMissing}},
		{name: "workflow_dispatch mismatch fails", in: catalogSigInput{PolicyCI: true, Event: "workflow_dispatch", JSONChanged: true, DiffKnown: true, Status: catalogSigMismatch}, fail: true},
		{name: "workflow_dispatch missing passes", in: catalogSigInput{PolicyCI: true, Event: "workflow_dispatch", DiffKnown: true, Status: catalogSigMissing}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := decideCatalogSignature(tc.in)
			if got.Fail != tc.fail || got.Warn != tc.warn {
				t.Fatalf("got fail=%v warn=%q, want fail=%v warn=%q", got.Fail, got.Warn, tc.fail, tc.warn)
			}
		})
	}
}

func TestCatalogSignatureDecisionFromEnv(t *testing.T) {
	t.Setenv("QZ_CATALOG_SIG_POLICY", "ci")
	t.Setenv("QZ_CATALOG_SIG_EVENT", "pull_request")
	t.Setenv("QZ_CATALOG_JSON_CHANGED", "1")
	t.Setenv("QZ_CATALOG_SIG_CHANGED", "1")
	if d := catalogSignatureDecisionFromEnv(catalogSigMismatch); !d.Fail {
		t.Fatal("pull request that commits a mismatching signature must fail")
	}
	t.Setenv("QZ_CATALOG_SIG_CHANGED", "0")
	if d := catalogSignatureDecisionFromEnv(catalogSigMismatch); d.Fail || d.Warn == "" {
		t.Fatalf("catalog-only pull request should warn, got %+v", d)
	}
	t.Setenv("QZ_CATALOG_SIG_POLICY", "")
	if d := catalogSignatureDecisionFromEnv(catalogSigMismatch); !d.Fail {
		t.Fatal("without the CI policy a mismatch must fail")
	}
	if d := catalogSignatureDecisionFromEnv(catalogSigMissing); d.Fail || d.Warn != "" {
		t.Fatalf("strict mode should skip a missing signature, got %+v", d)
	}

	t.Setenv("QZ_CATALOG_SIG_POLICY", "ci")
	t.Setenv("QZ_CATALOG_SIG_EVENT", "")
	t.Setenv("GITHUB_EVENT_NAME", "workflow_dispatch")
	t.Setenv("QZ_CATALOG_JSON_CHANGED", "0")
	t.Setenv("QZ_CATALOG_SIG_CHANGED", "0")
	if d := catalogSignatureDecisionFromEnv(catalogSigMismatch); !d.Fail {
		t.Fatal("workflow_dispatch must fail a mismatch")
	}
}

func TestCatalogSignatureRejectsEditedBody(t *testing.T) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	body := []byte(`{"catalogVersion":1,"themes":[]}`)
	sig := []byte(base64.StdEncoding.EncodeToString(ed25519.Sign(priv, body)) + "\n")
	if err := verifyCatalogSignature(pub, body, sig); err != nil {
		t.Fatal(err)
	}
	edited := append(append([]byte{}, body...), '\n')
	if err := verifyCatalogSignature(pub, edited, sig); err == nil {
		t.Fatal("edited catalog.json must not verify with the old signature")
	}
}

func TestOfficialCatalogPublicKeyDefault(t *testing.T) {
	if got := strings.TrimSpace(CatalogPublicKey); got != officialCatalogPublicKey {
		t.Fatalf("CatalogPublicKey = %q, want official key", got)
	}
	pub, err := currentCatalogPublicKey()
	if err != nil {
		t.Fatal(err)
	}
	if len(pub) != ed25519.PublicKeySize {
		t.Fatalf("official key length %d, want %d", len(pub), ed25519.PublicKeySize)
	}
	restore := OverrideCatalogPublicKey("")
	defer restore()
	if _, err := currentCatalogPublicKey(); !errors.Is(err, errNoCatalogKey) {
		t.Fatalf("empty override: %v", err)
	}
}

func TestReleaseCatalogPublicKeyEnvOverridesDefault(t *testing.T) {
	pub, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	encoded := base64.StdEncoding.EncodeToString(pub)
	t.Setenv("RELEASE_PUBLIC_KEY", encoded)
	t.Setenv("QZ_CATALOG_PUBLIC_KEY", "")
	got, err := releaseCatalogPublicKey()
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, pub) {
		t.Fatal("RELEASE_PUBLIC_KEY did not override the compiled catalog key")
	}
	if CatalogPublicKey != officialCatalogPublicKey {
		t.Fatalf("env override leaked, CatalogPublicKey=%q", CatalogPublicKey)
	}

	t.Setenv("RELEASE_PUBLIC_KEY", "")
	other, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("QZ_CATALOG_PUBLIC_KEY", base64.StdEncoding.EncodeToString(other))
	got, err = releaseCatalogPublicKey()
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, other) {
		t.Fatal("QZ_CATALOG_PUBLIC_KEY did not override the compiled catalog key")
	}
}

// TestLinkerOverridesCatalogPublicKey proves -X replaces the compiled default,
// including with an empty value and with a base64 key that contains + / =.
func TestLinkerOverridesCatalogPublicKey(t *testing.T) {
	if os.Getenv("QZ_CATALOG_LDFLAG_CHILD") == "1" {
		if CatalogPublicKey != os.Getenv("QZ_CATALOG_LDFLAG_WANT") {
			t.Fatalf("CatalogPublicKey=%q, want %q", CatalogPublicKey, os.Getenv("QZ_CATALOG_LDFLAG_WANT"))
		}
		return
	}
	pub, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"overridden-catalog-key", base64.StdEncoding.EncodeToString(pub), ""} {
		runCatalogLdflagsChild(t, want)
	}
}

func runCatalogLdflagsChild(t *testing.T, want string) {
	t.Helper()
	root := moduleRoot(t)
	cmd := exec.Command("go", "test", "-count=1", "-timeout", "4m",
		"-ldflags", "-X=qingzhou/internal/themes.CatalogPublicKey="+want,
		"-run", "^TestLinkerOverridesCatalogPublicKey$", ".")
	cmd.Dir = filepath.Join(root, "internal", "themes")
	cmd.Env = append(os.Environ(),
		"QZ_CATALOG_LDFLAG_CHILD=1",
		"QZ_CATALOG_LDFLAG_WANT="+want,
	)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("ldflags override to %q failed: %v\n%s", want, err, out)
	}
}

func releaseCatalogPublicKey() (ed25519.PublicKey, error) {
	for _, key := range []string{"RELEASE_PUBLIC_KEY", "QZ_CATALOG_PUBLIC_KEY"} {
		if s := strings.TrimSpace(os.Getenv(key)); s != "" {
			return parseCatalogPublicKey(s)
		}
	}
	return currentCatalogPublicKey()
}

func parseCatalogPublicKey(s string) (ed25519.PublicKey, error) {
	prev := OverrideCatalogPublicKey(s)
	defer prev()
	return currentCatalogPublicKey()
}

func moduleRoot(t *testing.T) string {
	t.Helper()
	dir, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	for {
		if _, err := os.Stat(filepath.Join(dir, "go.mod")); err == nil {
			return dir
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			t.Fatal("go.mod not found")
		}
		dir = parent
	}
}
