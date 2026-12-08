package themes

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestCommittedCatalogSignature is the CI gate for themes/catalog.json.sig.
// No signature file means there is nothing to check and the test passes.
// A signature file must verify against the release public key when one is
// available (RELEASE_PUBLIC_KEY, QZ_CATALOG_PUBLIC_KEY, or the key compiled
// into this test). Editing catalog.json without refreshing the signature in
// the same commit fails this test.
func TestCommittedCatalogSignature(t *testing.T) {
	root := moduleRoot(t)
	catalogPath := filepath.Join(root, "themes", "catalog.json")
	sigPath := catalogPath + ".sig"
	body, err := os.ReadFile(catalogPath)
	if err != nil {
		t.Fatalf("read catalog: %v", err)
	}
	sig, err := os.ReadFile(sigPath)
	if errors.Is(err, os.ErrNotExist) {
		t.Log("themes/catalog.json.sig is absent; signature check skipped")
		return
	}
	if err != nil {
		t.Fatal(err)
	}
	pub, err := releaseCatalogPublicKey()
	if err != nil {
		t.Fatalf("themes/catalog.json.sig is present but cannot be checked: %v", err)
	}
	if err := verifyCatalogSignature(pub, body, sig); err != nil {
		t.Fatalf("themes/catalog.json.sig does not match themes/catalog.json: %v\nRe-sign in the same commit: QZ_SIGNING_KEY=<private> bash scripts/sign-catalog.sh", err)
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
