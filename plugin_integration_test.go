//go:build integration && !cli

package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPluginCLIAndChromeTabs(t *testing.T) {
	a, id, bin := terminalTestApp(t)
	for _, name := range []string{"codex", "claude"} {
		write(t, filepath.Join(bin, name), `#!/bin/sh
if test "$1" = plugin; then
 test "$PWD" = "$EXPECTED_DIR" || exit 1
 case "$*" in
  "plugin list --json --available") printf '{"installed":[],"available":[{"pluginId":"helper@demo","installPolicy":"AVAILABLE"}]}' ;;
  "plugin list --json") printf '[]' ;;
  *) exit 1 ;;
 esac
else
 printf '%s\n' "$@"
fi
`)
	}
	t.Setenv("EXPECTED_DIR", a.dir)
	page, err := a.PluginPage("codex", true, "helper", 0, false)
	if err != nil || page.Total != 1 || page.Connector != "" {
		t.Fatal(page, err)
	}
	if err := os.Remove(filepath.Join(bin, "codex")); err != nil {
		t.Fatal(err)
	}
	if p, err := a.PluginPage("codex", true, "", 0, false); err != nil || p.Total != 1 {
		t.Fatal("did not reuse cached catalog")
	}
	if _, err := a.PluginPage("codex", true, "", 0, true); err == nil {
		t.Fatal("refresh ignored missing CLI")
	}
	if _, err := a.PluginPage("other", true, "", 0, false); err == nil {
		t.Fatal("unknown CLI accepted")
	}
	write(t, filepath.Join(bin, "codex"), "#!/bin/sh\nprintf '%s\\n' \"$@\"\n")
	if _, err := a.OpenTerminal(id, "codex-chrome", 80, 24); err == nil {
		t.Fatal("started without a connector")
	}
	write(t, filepath.Join(bin, "chrome-devtools-mcp"), "#!/bin/sh\nexit 1\n")
	for _, kind := range []string{"codex-chrome", "claude-chrome"} {
		tab, err := a.OpenTerminal(id, kind, 80, 24)
		if err != nil {
			t.Fatal(err)
		}
		output := waitTerminal(t, a, tab.ID, "")
		if kind == "claude-chrome" && strings.TrimSpace(output) != "--chrome" {
			t.Fatal(output)
		}
		if kind == "codex-chrome" && (!strings.Contains(output, "--isolated") || !strings.Contains(output, filepath.Join(bin, "chrome-devtools-mcp")) || strings.Contains(output, "bypass")) {
			t.Fatal(output)
		}
	}
}

func TestFinderNodePath(t *testing.T) {
	home := t.TempDir()
	dir := filepath.Join(home, ".nvm", "alias")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "default")
	write(t, path, "v24.11.1\n")
	if got := desktopPath(home, "/usr/bin"); !strings.HasSuffix(got, "/.nvm/versions/node/v24.11.1/bin") || !strings.HasPrefix(got, "/usr/bin:") {
		t.Fatal(got)
	}
	write(t, path, "../../unknown:/tmp")
	if got := desktopPath(home, "/usr/bin"); strings.Contains(got, "unknown") {
		t.Fatal("untrusted nvm path")
	}
}
