package fileops

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"golang.org/x/sys/unix"
)

func TestRenameFilesAndDirectories(t *testing.T) {
	root := t.TempDir()
	from := filepath.Join(root, "original.txt")
	to := filepath.Join(root, "renamed-文件.txt")
	if err := os.WriteFile(from, []byte("original bytes"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := RenameNoReplace(from, to); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(from); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("source remains: %v", err)
	}
	if bytes, err := os.ReadFile(to); err != nil || string(bytes) != "original bytes" {
		t.Fatalf("destination: %q, %v", bytes, err)
	}
	from = filepath.Join(root, "folder")
	to = filepath.Join(root, "renamed-folder")
	if err := os.Mkdir(from, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(from, "child"), []byte("child bytes"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := RenameNoReplace(from, to); err != nil {
		t.Fatal(err)
	}
	if bytes, err := os.ReadFile(filepath.Join(to, "child")); err != nil || string(bytes) != "child bytes" {
		t.Fatalf("directory contents: %q, %v", bytes, err)
	}
}

func TestDestinationCreatedBeforeRenameIsPreserved(t *testing.T) {
	root := t.TempDir()
	from := filepath.Join(root, "original")
	to := filepath.Join(root, "destination")
	if err := os.WriteFile(from, []byte("source bytes"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Lstat(to); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("destination should start absent: %v", err)
	}
	// Another writer creates the name after the UI's existence check.
	if err := os.WriteFile(to, []byte("other writer"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := RenameNoReplace(from, to); !errors.Is(err, unix.EEXIST) {
		t.Fatalf("expected EEXIST, got %v", err)
	}
	for file, want := range map[string]string{from: "source bytes", to: "other writer"} {
		if bytes, err := os.ReadFile(file); err != nil || string(bytes) != want {
			t.Fatalf("%s: %q, %v", file, bytes, err)
		}
	}
	if err := os.Remove(from); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(to); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(from, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(to, 0700); err != nil {
		t.Fatal(err)
	}
	if err := RenameNoReplace(from, to); !errors.Is(err, unix.EEXIST) {
		t.Fatalf("directory collision should fail: %v", err)
	}
	for _, file := range []string{from, to} {
		if st, err := os.Stat(file); err != nil || !st.IsDir() {
			t.Fatalf("directory lost: %s, %v", file, err)
		}
	}
}
