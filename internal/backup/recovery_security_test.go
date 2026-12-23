package backup

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"qingzhou/internal/store"
)

func TestLoadRecoverySpecRejectsTraversalAndRootPaths(t *testing.T) {
	dir := t.TempDir()
	cases := []struct {
		name string
		spec RecoverySpec
	}{
		{name: "empty sources", spec: RecoverySpec{Sources: nil}},
		{name: "relative path", spec: RecoverySpec{Sources: []RecoverySource{{Path: "etc/qingzhou"}}}},
		{name: "traversal path", spec: RecoverySpec{Sources: []RecoverySource{{Path: dir + string(os.PathSeparator) + ".." + string(os.PathSeparator) + "etc"}}}},
		{name: "root path", spec: RecoverySpec{Sources: []RecoverySource{{Path: "/"}}}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			manifest := filepath.Join(dir, strings.ReplaceAll(tc.name, " ", "_")+".json")
			raw, _ := json.Marshal(tc.spec)
			if err := os.WriteFile(manifest, raw, 0600); err != nil {
				t.Fatal(err)
			}
			t.Setenv("QZ_BACKUP_MANIFEST", manifest)
			if _, err := loadRecoverySpec(); err == nil {
				t.Fatalf("expected loadRecoverySpec to reject %s", tc.name)
			}
		})
	}
}

func TestCreateRecoveryArchiveRejectsLiveDBAndSymlinks(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "qingzhou.db")
	st, err := store.Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	mgr := New(st)

	snap := filepath.Join(dir, "snapshot.db")
	if err := st.BackupTo(snap); err != nil {
		t.Fatal(err)
	}

	// 1. Live DB files in a configured source directory must be refused.
	srcWithDB := filepath.Join(dir, "src-db")
	if err := os.MkdirAll(srcWithDB, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(srcWithDB, "other.db-wal"), []byte("wal"), 0600); err != nil {
		t.Fatal(err)
	}
	outArchive := filepath.Join(dir, "out-db.tar.gz")
	err = mgr.createRecoveryArchive(context.Background(), &RecoverySpec{
		Sources: []RecoverySource{{Path: srcWithDB}},
	}, snap, outArchive)
	if err == nil || !strings.Contains(err.Error(), "不能直接打包在线数据库") {
		t.Fatalf("expected live DB rejection, got %v", err)
	}

	// 2. Symlinks must be refused (skip on Windows if symlink creation lacks privilege).
	if runtime.GOOS != "windows" {
		srcSym := filepath.Join(dir, "src-sym")
		if err := os.MkdirAll(srcSym, 0700); err != nil {
			t.Fatal(err)
		}
		target := filepath.Join(dir, "outside.txt")
		_ = os.WriteFile(target, []byte("secret"), 0600)
		if err := os.Symlink(target, filepath.Join(srcSym, "link.txt")); err == nil {
			symArchive := filepath.Join(dir, "out-sym.tar.gz")
			err = mgr.createRecoveryArchive(context.Background(), &RecoverySpec{
				Sources: []RecoverySource{{Path: srcSym}},
			}, snap, symArchive)
			if err == nil || !strings.Contains(err.Error(), "符号链接") {
				t.Fatalf("expected symlink rejection, got %v", err)
			}
		}
	}

	// 3. Valid regular file source produces manifest + database + RESTORE.md with safe archive paths.
	srcClean := filepath.Join(dir, "src-clean")
	if err := os.MkdirAll(srcClean, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(srcClean, "qingzhou.env"), []byte("QZ_LISTEN=127.0.0.1:8081\n"), 0600); err != nil {
		t.Fatal(err)
	}
	cleanArchive := filepath.Join(dir, "clean.tar.gz")
	if err := mgr.createRecoveryArchive(context.Background(), &RecoverySpec{
		Sources: []RecoverySource{{Path: srcClean}},
	}, snap, cleanArchive); err != nil {
		t.Fatalf("expected clean archive to succeed: %v", err)
	}
	f, err := os.Open(cleanArchive)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		t.Fatal(err)
	}
	defer gz.Close()
	tr := tar.NewReader(gz)
	names := map[string]bool{}
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		if strings.HasPrefix(hdr.Name, "/") || strings.Contains(hdr.Name, "..") {
			t.Fatalf("unsafe tar entry name: %q", hdr.Name)
		}
		names[hdr.Name] = true
	}
	if !names["database/qingzhou.db"] || !names["manifest.json"] || !names["RESTORE.md"] {
		t.Fatalf("missing required archive entries: %v", names)
	}
}
