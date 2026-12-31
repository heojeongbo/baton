//go:build integration

package main

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

func write(t *testing.T, path, content string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), 0700); err != nil {
		t.Fatal(err)
	}
}
func TestLocalProviders(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("PATH", dir+":/usr/bin:/bin")
	write(t, filepath.Join(dir, "claude"), `#!/bin/sh
cat > request
echo '{"type":"result","is_error":false,"structured_output":{"status":"ok","summary":"works","tests":"not_run"}}'
`)
	write(t, filepath.Join(dir, "codex"), `#!/bin/sh
cat > request
while [ "$1" != "--output-last-message" ]; do shift || exit 1; done
echo '{"status":"ok","summary":"works","tests":"not_run"}' > "$2"
`)
	for _, name := range []string{"claude", "codex"} {
		var tests string
		answer, err := runCLI(t.Context(), request{Tests: func(v string) { tests = v }, Agent: Agent{Provider: name}, Dir: dir, Prompt: "$(touch BAD)"}, func(string) {})
		if err != nil || answer.Summary != "works" || tests != "not_run" {
			t.Fatalf("%s result %+v %v", name, answer, err)
		}
		if _, err := os.Stat(filepath.Join(dir, "BAD")); !errors.Is(err, os.ErrNotExist) {
			t.Fatal("shell interpolation")
		}
	}
	write(t, filepath.Join(dir, "codex"), "#!/bin/sh\nsleep 60 & wait\n")
	ctx, cancel := context.WithTimeout(t.Context(), 200*time.Millisecond)
	defer cancel()
	_, err := runCLI(ctx, request{Agent: Agent{Provider: "codex"}, Dir: dir}, func(string) {})
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("deadline: %v", err)
	}
}
func TestChanges(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	run := func(args ...string) {
		t.Helper()
		cmd := exec.CommandContext(t.Context(), "git", args...)
		cmd.Dir = dir
		if b, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %s", err, b)
		}
	}
	run("init", "-b", "main")
	write(t, filepath.Join(dir, "tracked file.txt"), "before\n")
	run("add", ".")
	run("-c", "user.email=local@example.invalid", "-c", "user.name=test", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", "commit", "-m", "test")
	write(t, filepath.Join(dir, "tracked file.txt"), "after\n")
	write(t, filepath.Join(dir, "new.go"), "package demo\n")
	write(t, filepath.Join(dir, ".env"), "private-data")
	index, err := changes(t.Context(), dir, nil)
	if err != nil || len(index.Files) != 3 {
		t.Fatalf("collapsed: %+v %v", index, err)
	}
	for _, file := range index.Files {
		if file.Patch != "" || file.Kind != "hidden" && file.Added != 1 {
			t.Fatalf("unexpected preview %+v", file)
		}
	}
	d, err := changes(t.Context(), dir, []string{"tracked file.txt", "new.go", ".env"})
	if err != nil || len(d.Files) != 3 {
		t.Fatalf("%+v %v", d, err)
	}
	for _, f := range d.Files {
		if strings.Contains(f.Patch, "private-data") {
			t.Fatal("leaked .env")
		}
		switch f.Path {
		case ".env":
			if f.Kind != "hidden" {
				t.Fatal(f)
			}
		case "new.go":
			if f.Added != 1 || !strings.Contains(f.Patch, "package demo") {
				t.Fatal(f)
			}
		case "tracked file.txt":
			if f.Added != 1 || f.Removed != 1 {
				t.Fatal(f)
			}
		}
	}
}

func TestProviderCleansUpChildOnSuccess(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("PATH", dir+":/usr/bin:/bin")
	write(t, filepath.Join(dir, "claude"), `#!/bin/sh
sleep 30 </dev/null >/dev/null 2>&1 &
echo $! > child
echo '{"type":"result","structured_output":{"status":"ok","summary":"done"}}'
`)
	if _, err := runCLI(t.Context(), request{Agent: Agent{Provider: "claude"}, Dir: dir}, func(string) {}); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join(dir, "child"))
	if err != nil {
		t.Fatal(err)
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(raw)))
	if err != nil || pid < 1 {
		t.Fatalf("invalid pid %q", raw)
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if errors.Is(syscall.Kill(pid, 0), syscall.ESRCH) {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	_ = syscall.Kill(pid, syscall.SIGKILL)
	t.Fatal("provider child still running")
}
