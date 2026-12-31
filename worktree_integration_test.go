//go:build integration

package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWorktreeAndWhitespaceGate(t *testing.T) {
	t.Parallel()
	a, id := testApp(t, nil)
	p, _ := a.project(id)
	run := func(args ...string) {
		t.Helper()
		if _, _, err := git(t.Context(), p.Path, args...); err != nil {
			t.Fatalf("%v: %v", args, err)
		}
	}
	run("init", "-b", "main")
	filename := filepath.Join(p.Path, "hello.txt")
	write(t, filename, "hello\n")
	run("add", "hello.txt")
	run("-c", "user.email=local@example.invalid", "-c", "user.name=test", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", "commit", "-m", "initial")
	write(t, filename, "hello  \n")
	gate := Checks{GitDiff: true}
	if r := gate.verify(t.Context(), p.Path, report{"ok", "agent"}); r.Status != "fix" || !strings.Contains(r.Summary, "hello.txt") {
		t.Fatalf("dirty diff %+v", r)
	}
	if _, err := a.CreateWorktree(id, "../bad"); err == nil {
		t.Fatal("invalid name")
	}
	if err := a.SaveConfig(id, "# inherited\n"+defaults); err != nil {
		t.Fatal(err)
	}
	other, err := a.CreateWorktree(id, "parallel")
	if err != nil {
		t.Fatal(err)
	}
	tree, _ := a.project(other)
	content, err := os.ReadFile(filepath.Join(tree.Path, "hello.txt"))
	if err != nil || string(content) != "hello\n" || tree.Branch != "baton/parallel" {
		t.Fatalf("%+v %q %v", tree, content, err)
	}
	if r := gate.verify(t.Context(), tree.Path, report{"ok", "agent"}); r.Status != "ok" {
		t.Fatal(r)
	}
	cfg, err := a.Settings(other)
	if err != nil || !strings.HasPrefix(cfg.Raw, "# inherited") {
		t.Fatal("missing inherited settings")
	}
	if _, err := a.CreateWorktree(id, "parallel"); err == nil {
		t.Fatal("overwrote worktree")
	}
	if err := a.RemoveProject(other); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(tree.Path); err != nil {
		t.Fatal("removing project must not delete checkout")
	}
}
