//go:build !windows

// Package privatefile stages generated keys and database snapshots with
// permissions restricted to the account running the panel.
package privatefile

import (
	"fmt"
	"os"
)

const PermissionLabel = "权限 0600"

func CreateTemp(dir, prefix string) (*os.File, error) {
	return os.CreateTemp(dir, prefix)
}

func MkdirTemp(dir, prefix string) (string, error) {
	return os.MkdirTemp(dir, prefix)
}

// Check verifies the private file's final permissions after publication.
func Check(path string) error {
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() || info.Mode().Perm() != 0o600 {
		return fmt.Errorf("expected a private regular file, got %s", info.Mode())
	}
	return nil
}
