package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestProjectDocuments(t *testing.T) {
	t.Parallel()
	a, id := testApp(t, nil)
	p, err := a.project(id)
	if err != nil {
		t.Fatal(err)
	}
	for _, dir := range []string{"docs", "docs/nested", "docs/.private", "docs/vendor"} {
		if err := os.Mkdir(filepath.Join(p.Path, dir), 0700); err != nil {
			t.Fatal(err)
		}
	}
	for name, text := range map[string]string{
		"notes.MD": "# Hello", "diagram.mmd": "graph LR", "credentials.json": "{}", "nested/data.yml": "ok",
		".private/text.md": "hidden", "bad.txt": "\x00", "big.md": strings.Repeat("a", documentLimit+1), "sample.exe": "ignored",
	} {
		if err := os.WriteFile(filepath.Join(p.Path, "docs", name), []byte(text), 0600); err != nil {
			t.Fatal(err)
		}
	}
	for from, to := range map[string]string{"elsewhere": t.TempDir(), "alias": "nested", "other.md": "notes.MD"} {
		if err := os.Symlink(to, filepath.Join(p.Path, "docs", from)); err != nil {
			t.Fatal(err)
		}
	}
	got, err := a.DocumentEntries(id, "docs")
	if err != nil || len(got.Items) != 5 || got.Items[0].Name != "nested" || got.Partial {
		t.Fatalf("list %+v %v", got, err)
	}
	for _, name := range []string{"docs/notes.MD", "docs/nested/data.yml", "docs/diagram.mmd"} {
		if text, err := a.ReadDocument(id, name); err != nil || text == "" {
			t.Errorf("read %s: %v", name, err)
		}
	}
	for _, name := range []string{"../notes.md", "/etc/example.md", "docs/.private/text.md", "docs/alias/data.yml", "docs/big.md", "docs/credentials.json", "docs/bad.txt", "docs/sample.exe", "docs/other.md", "docs/nested/../notes.MD"} {
		if _, err := a.ReadDocument(id, name); err == nil {
			t.Errorf("read disallowed %s", name)
		}
	}
	for _, name := range []string{"docs/elsewhere", "docs/alias", ".git", "docs/vendor", "docs/notes.MD"} {
		if _, err := a.DocumentEntries(id, name); err == nil {
			t.Errorf("listed %s", name)
		}
	}
	if _, err := a.ReadDocument("unknown", "docs/notes.MD"); err == nil {
		t.Fatal("unregistered project")
	}
}
