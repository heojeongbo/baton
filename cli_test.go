//go:build cli && integration

package main

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/iotest"
	"time"
)

func TestCLIBlocksConflictingTestReport(t *testing.T) {
	bin, project := t.TempDir(), t.TempDir()
	t.Setenv("HOME", t.TempDir())
	t.Setenv("PATH", bin+":/usr/bin:/bin")
	write(t, filepath.Join(bin, "claude"), `#!/bin/sh
cat > request
echo '{"type":"result","structured_output":{"status":"ok","summary":"Review finished","tests":"failed"}}'
`)
	var out bytes.Buffer
	err := cli(t.Context(), []string{"--dir", project, "review", "Check changes"}, strings.NewReader(""), &out)
	if err == nil || strings.Contains(out.String(), "Completed · workflow") || !strings.Contains(out.String(), "agent-reported tests: failed") || !strings.Contains(out.String(), "Review finished") {
		t.Fatalf("conflicting test report accepted or lost: %v\n%s", err, out.String())
	}
}

func TestCLIInvalidInput(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	t.Setenv("PATH", t.TempDir()+":/usr/bin:/bin")
	project := t.TempDir()
	file := filepath.Join(project, "README.md")
	write(t, file, "Documentation")
	for _, tc := range []struct {
		name        string
		args        []string
		input, want string
	}{
		{"preview file path", []string{"--dir", file, "--dry-run", "check"}, "", "project folder"},
		{"oversized request", []string{"--dir", project}, strings.Repeat("x", bufio.MaxScanTokenSize), "input line too long"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var out bytes.Buffer
			err := cli(t.Context(), tc.args, strings.NewReader(tc.input), &out)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("error = %v, want %q\n%s", err, tc.want, out.String())
			}
		})
	}
}

func TestCLIControlFeedback(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	run := &job{t: &Thread{ID: "active", Status: "running"}, cancel: cancel}
	app := &App{jobs: map[string]*job{run.t.ID: run}, lockDir: t.TempDir()}
	lines := make(chan cliLine, 4)
	lines <- cliLine{text: "/pause"}
	lines <- cliLine{text: "/jobs"}
	lines <- cliLine{text: "/ask What changed?"}
	lines <- cliLine{text: "/stop"}
	close(lines)
	var out bytes.Buffer
	err := monitor(ctx, app, run.t.ID, &lines, nil, &out)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("stop: %v", err)
	}
	for _, want := range []string{"Pause requested", "pause requested", "Question queued"} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("missing %q in output: %s", want, out.String())
		}
	}
}

func TestCLIPausedWithoutInput(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	run := &job{t: &Thread{ID: "paused", Status: "paused", PauseRequested: true}, cancel: cancel}
	app := &App{jobs: map[string]*job{run.t.ID: run}}
	lines := make(chan cliLine)
	close(lines)
	err := monitor(ctx, app, run.t.ID, &lines, nil, io.Discard)
	if err == nil || !strings.Contains(err.Error(), "resume input is unavailable") || run.t.Status != "stopping" {
		t.Fatalf("manual pause at EOF: %s, %v", run.t.Status, err)
	}
}

func TestCLIInterruptedControlInput(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	readErr := errors.New("test stream interrupted")
	reader := io.MultiReader(strings.NewReader("/resume"), iotest.ErrReader(readErr))
	run := &job{t: &Thread{ID: "paused", Status: "paused", PauseRequested: true}, approvalPending: true, cancel: cancel}
	app := &App{jobs: map[string]*job{run.t.ID: run}}
	lines := make(chan cliLine)
	go readCLILines(ctx, reader, lines)
	err := monitor(ctx, app, run.t.ID, &lines, nil, io.Discard)
	if !errors.Is(err, readErr) || !run.approvalPending || lines != nil {
		t.Fatalf("interrupted command must not authorize a stage: pending=%t, err=%v", run.approvalPending, err)
	}
}

func TestStandaloneCLI(t *testing.T) {
	home, project, bin := t.TempDir(), t.TempDir(), t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("PATH", bin+":/usr/bin:/bin")
	t.Setenv("TMUX", "")
	run := func(args ...string) string {
		t.Helper()
		var out bytes.Buffer
		if err := cli(t.Context(), append([]string{"--dir", project}, args...), strings.NewReader(""), &out); err != nil {
			t.Fatal(err)
		}
		return strings.TrimSpace(out.String())
	}
	preview := run("--dry-run", "test")
	for _, want := range []string{"reviewer · claude · model opus · effort high", "↳ security · codex · model default", "On fix only · max 2 · restart at review"} {
		if !strings.Contains(preview, want) {
			t.Fatalf("missing %q in %s", want, preview)
		}
	}
	if jobs := run("jobs"); !strings.Contains(jobs, "0 active Baton CLI runs") {
		t.Fatal(jobs)
	}
	path := run("init")
	if path != run("config") || !strings.HasPrefix(path, home) {
		t.Fatalf("settings %q", path)
	}
	local := strings.Replace(defaults, "effort: high", "effort: low", 1)
	write(t, path, local)
	if !strings.Contains(run("--dry-run", "plan", "check"), "low") {
		t.Fatal("ignored project settings")
	}
	write(t, filepath.Join(bin, "codex"), `#!/bin/sh
cat > prompt
while [ "$1" != "--output-last-message" ]; do shift || exit 1; done
echo '{"type":"turn.completed","usage":{"input_tokens":51,"output_tokens":16}}'
echo '{"status":"ok","summary":"Plan complete","tests":"not_run"}' > "$2"
`)
	out := run("plan", "notes")
	if !strings.Contains(out, "Plan complete") || !strings.Contains(out, "51") || !strings.Contains(out, "latest agent-reported tests: not run") {
		t.Fatal(out)
	}
	base := filepath.Join(home, ".config", "baton")
	if _, err := os.Stat(filepath.Join(base, "state.json")); !os.IsNotExist(err) {
		t.Fatal("CLI must not create GUI history")
	}
	write(t, filepath.Join(bin, "tmux"), "#!/bin/sh\nprintf '%s\\n' \"$@\"\n")
	if got := run("--tmux", "plan", "a b;$(whoami)"); !strings.Contains(got, "new-session") || !strings.HasSuffix(got, "\nplan\na b;$(whoami)") {
		t.Fatal(got)
	}
	a, err := newApp(base)
	if err != nil {
		t.Fatal(err)
	}
	a.ctx = t.Context()
	t.Cleanup(a.shutdown)
	pid, err := a.addProject(project)
	if err != nil {
		t.Fatal(err)
	}
	cfg, err := a.Settings(pid)
	if err != nil || cfg.Raw != local || run("config") != cfg.Path {
		t.Fatalf("import did not preserve CLI settings: %s %v", cfg.Path, err)
	}
}

func TestCLICommands(t *testing.T) {
	bin := t.TempDir()
	t.Setenv("HOME", t.TempDir())
	t.Setenv("PATH", bin+":/usr/bin:/bin")
	t.Setenv("TMUX", "")
	write(t, filepath.Join(bin, "codex"), `#!/bin/sh
echo codex >> calls
cat > prompt
while [ "$1" != "--output-last-message" ]; do shift || exit 1; done
echo '{"status":"ok","summary":"Mock plan"}' > "$2"
`)
	write(t, filepath.Join(bin, "claude"), `#!/bin/sh
echo claude >> calls
cat > prompt
echo '{"type":"result","structured_output":{"status":"ok","summary":"Mock review"}}'
`)
	for _, tc := range []struct {
		name               string
		args               []string
		input, want, calls string
	}{
		{"idle controls", nil, "/pause\n/resume\n/stop\n/exit\n", "No active run", ""},
		{"unknown command", nil, "/stpo\n/exit\n", "Unknown command", ""},
		{"blank review line", nil, "/workflow review\n  \n/exit\n", "Mode · review", ""},
		{"explicit review", nil, "/review\n", "Mock review", "claude\n"},
		{"piped request ends at EOF", nil, "/plan test\n", "Completed", "codex\n"},
		{"last request without newline", nil, "/plan test", "Completed", "codex\n"},
		{"dry run after command", []string{"plan", "--dry-run", "check"}, "", "Settings ·", ""},
		{"help after command", []string{"review", "--help"}, "", "Local coding workflows", ""},
		{"escaped flag as prompt", []string{"plan", "--", "--help"}, "", "Mock plan", "codex\n"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			project := t.TempDir()
			ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
			defer cancel()
			var out bytes.Buffer
			args := append([]string{"--dir", project}, tc.args...)
			if err := cli(ctx, args, strings.NewReader(tc.input), &out); err != nil {
				t.Fatalf("cli: %v\n%s", err, out.String())
			}
			if !strings.Contains(out.String(), tc.want) {
				t.Fatalf("output %q does not contain %q", out.String(), tc.want)
			}
			calls, err := os.ReadFile(filepath.Join(project, "calls"))
			if err != nil && !os.IsNotExist(err) {
				t.Fatal(err)
			}
			if string(calls) != tc.calls {
				t.Fatalf("provider calls %q, want %q", calls, tc.calls)
			}
		})
	}
}

func TestCLIActiveCommandsDoNotBecomeQuestions(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	run := &job{t: &Thread{ID: "active", Status: "paused", PauseRequested: true}, approvalPending: true, cancel: cancel}
	app := &App{jobs: map[string]*job{run.t.ID: run}}
	lines := make(chan cliLine, 3)
	lines <- cliLine{text: "/exit"}
	lines <- cliLine{text: "/unknown"}
	lines <- cliLine{text: "What changed?"}
	close(lines)
	var out bytes.Buffer
	err := monitor(ctx, app, run.t.ID, &lines, nil, &out)
	if err == nil || !strings.Contains(err.Error(), "approval input is unavailable") {
		t.Fatalf("expected stop at EOF, got %v", err)
	}
	if len(run.questions) != 1 || run.questions[0] != "What changed?" {
		t.Fatalf("unexpected queued questions %q", run.questions)
	}
}

func TestLiveJobListingAndStaleRecords(t *testing.T) {
	base := t.TempDir()
	f, err := newJobFile(base)
	if err != nil {
		t.Fatal(err)
	}
	defer os.Remove(f.Name())
	s := cliJob{Project: "demo", Workflow: "build", PID: os.Getpid(), Started: now(), Updated: now(), Status: "running", Workers: []string{"review/owner/codex", "review/sub/claude"}}
	list := func() string {
		t.Helper()
		var out bytes.Buffer
		if err := listCLIJobs(base, &out); err != nil {
			t.Fatal(err)
		}
		return out.String()
	}
	if err := writeJobFile(f, s); err != nil {
		t.Fatal(err)
	}
	if got := list(); !strings.Contains(got, "1 active") || !strings.Contains(got, "review/sub/claude") {
		t.Error(got)
	}
	s.Status = "paused"
	s.Workers = nil
	if err := writeJobFile(f, s); err != nil {
		t.Fatal(err)
	}
	if got := list(); !strings.Contains(got, "awaiting approval") || strings.Contains(got, "review/sub/claude") {
		t.Error(got)
	}
	s.ManualPause = true
	if err := writeJobFile(f, s); err != nil {
		t.Fatal(err)
	}
	if got := list(); !strings.Contains(got, "awaiting /resume") || strings.Contains(got, "awaiting approval") {
		t.Error(got)
	}
	if err = f.Close(); err != nil {
		t.Fatal(err)
	}
	if got := list(); !strings.Contains(got, "0 active") {
		t.Error("abandoned job counted as live", got)
	}
}
