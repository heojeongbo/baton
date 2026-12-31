//go:build cli && integration

package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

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
	if !strings.Contains(run("--dry-run", "test"), "security") {
		t.Fatal("missing dry run")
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
echo '{"status":"ok","summary":"Plan complete"}' > "$2"
`)
	out := run("plan", "notes")
	if !strings.Contains(out, "Plan complete") || !strings.Contains(out, "51") {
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
