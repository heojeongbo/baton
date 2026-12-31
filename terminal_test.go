//go:build integration

package main

import (
	"bytes"
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/unix"
)

func TestTerminalHistory(t *testing.T) {
	t.Parallel()
	var output terminalBuffer
	source := bytes.Repeat([]byte("abcdef0123\x00\xff"), terminalHistory/12+521)
	for i := 0; i < len(source); i += 313 {
		output.append(source[i:min(i+313, len(source))])
	}
	if _, err := output.read(-1); err == nil {
		t.Fatal("accepted negative offset")
	}
	if _, err := output.read(int64(len(source) + 1)); err == nil {
		t.Fatal("accepted future offset")
	}
	var got []byte
	for offset := int64(0); offset < int64(len(source)); {
		chunk, err := output.read(offset)
		if err != nil || chunk.Truncated != (offset == 0) || chunk.Offset <= offset {
			t.Fatalf("unexpected offset/truncation: %d %v %v", chunk.Offset, chunk.Truncated, err)
		}
		data, err := base64.StdEncoding.DecodeString(chunk.Data)
		if err != nil || len(data) > terminalChunk {
			t.Fatalf("invalid terminal chunk: %v", err)
		}
		got = append(got, data...)
		offset = chunk.Offset
	}
	if !bytes.Equal(got, source[len(source)-terminalHistory:]) {
		t.Fatal("terminal history differs from the last retained bytes")
	}
}

func terminalTestApp(t *testing.T) (*App, string, string) {
	t.Helper()
	bin := t.TempDir()
	t.Setenv("HOME", t.TempDir())
	t.Setenv("PATH", bin+":/usr/bin:/bin")
	t.Setenv("SHELL", "/bin/sh")
	t.Setenv("BASH_ENV", "")
	t.Setenv("ENV", "")
	t.Setenv("ORCA_AGENT_HOOK_TOKEN", "test-token")
	t.Setenv("ORCA_PANE_KEY", "test-key")
	a, id := testApp(t, nil)
	return a, id, bin
}

func waitTerminal(t *testing.T, a *App, id string, until string) string {
	t.Helper()
	var result strings.Builder
	var offset int64
	for deadline := time.Now().Add(4 * time.Second); time.Now().Before(deadline); {
		chunk, err := a.ReadTerminal(id, offset)
		if err != nil {
			t.Fatal(err)
		}
		data, err := base64.StdEncoding.DecodeString(chunk.Data)
		if err != nil {
			t.Fatal(err)
		}
		offset = chunk.Offset
		result.Write(data)
		if chunk.Exited || until != "" && strings.Contains(result.String(), until) {
			return result.String()
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("terminal did not reach %q, output %q", until, result.String())
	return ""
}

func TestTerminalInteractiveTabs(t *testing.T) {
	a, id, bin := terminalTestApp(t)
	p, err := a.project(id)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"claude", "codex"} {
		write(t, filepath.Join(bin, name), `#!/bin/sh
test -t 0 && test -t 1 && test -t 2 || exit 1
printf 'Ready:%s:%s:%s:%s:%s:%s\n' "${0##*/}" "$#" "$TERM" "$ORCA_AGENT_HOOK_TOKEN" "$ORCA_PANE_KEY" "$PWD"
stty size
read -r text
stty size
printf 'Read:[%s]\n' "$text"
`)
	}
	if _, err := a.OpenTerminal(id, "/bin/sh -c pwd", 80, 24); err == nil {
		t.Fatal("unexpected executable accepted")
	}
	if _, err := a.OpenTerminal("missing", "shell", 80, 24); err == nil {
		t.Fatal("unregistered project accepted")
	}
	if _, err := a.OpenTerminal(id, "shell", -1, 24); err == nil {
		t.Fatal("invalid dimensions accepted")
	}
	first, err := a.OpenTerminal(id, "codex", 80, 24)
	if err != nil {
		t.Fatal(err)
	}
	second, err := a.OpenTerminal(id, "claude", 100, 40)
	if err != nil {
		t.Fatal(err)
	}
	if first.ID == second.ID || len(a.Terminals()) != 2 || a.RemoveProject(id) == nil {
		t.Fatal("tab isolation or removal guard failed")
	}
	want := "Ready:codex:0:xterm-256color:::" + p.Path
	if got := waitTerminal(t, a, first.ID, "24 80"); !strings.Contains(got, want) {
		t.Fatalf("wrong interactive environment: %q", got)
	}
	if err := a.ResizeTerminal(first.ID, 93, 31); err != nil {
		t.Fatal(err)
	}
	if err := a.WriteTerminal(first.ID, strings.Repeat("a", terminalChunk+1)); err == nil {
		t.Fatal("accepted oversized input")
	}
	if err := a.WriteTerminal(first.ID, "hello\r"); err != nil {
		t.Fatal(err)
	}
	got := waitTerminal(t, a, first.ID, "")
	if !strings.Contains(got, "31 93") || !strings.Contains(got, "Read:[hello]") {
		t.Fatalf("resize/input: %q", got)
	}
	if !a.Terminals()[0].Exited || a.Terminals()[1].Exited {
		t.Fatal("invalid tab states")
	}
	if err := a.WriteTerminal(first.ID, "stale"); err == nil {
		t.Fatal("accepted input after exit")
	}
	if got := waitTerminal(t, a, second.ID, "40 100"); !strings.Contains(got, "Ready:claude:") || strings.Contains(got, "hello") {
		t.Fatal(got)
	}
	for _, tab := range []terminalInfo{first, second} {
		if err := a.CloseTerminal(tab.ID); err != nil {
			t.Fatal(err)
		}
		if _, err := a.ReadTerminal(tab.ID, 0); err == nil {
			t.Fatal("closed tab readable")
		}
	}
	if err := a.RemoveProject(id); err != nil {
		t.Fatal(err)
	}
}

func TestTerminalShutdownForeground(t *testing.T) {
	testTerminalShutdown(t, false)
}
func TestTerminalCloseBackground(t *testing.T) {
	testTerminalShutdown(t, true)
}
func testTerminalShutdown(t *testing.T, background bool) {
	a, id, _ := terminalTestApp(t)
	p, err := a.project(id)
	if err != nil {
		t.Fatal(err)
	}
	tab, err := a.OpenTerminal(id, "shell", 80, 24)
	if err != nil {
		t.Fatal(err)
	}
	if err := a.ResizeTerminal(tab.ID, 121, 37); err != nil {
		t.Fatal(err)
	}
	session, err := a.terminal(tab.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := terminalControl(session.master, func(fd int) error {
		flags, err := unix.FcntlInt(uintptr(fd), unix.F_GETFL, 0)
		if err == nil && flags&unix.O_NONBLOCK == 0 {
			return errors.New("resize switched the terminal to blocking mode")
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
	command := "sh -c 'trap \"\" HUP; echo $$ > worker; echo foreground-ready; exec sleep 8'"
	if background {
		command = "set -m; " + command + " &"
	}
	if err = a.WriteTerminal(tab.ID, command+"\r"); err != nil {
		t.Fatal(err)
	}
	waitTerminal(t, a, tab.ID, "foreground-ready\r\n")
	raw, err := os.ReadFile(filepath.Join(p.Path, "worker"))
	if err != nil {
		t.Fatal(err)
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(raw)))
	if err != nil || pid <= 1 {
		t.Fatal("invalid test worker PID")
	}
	sid, err := unix.Getsid(pid)
	if err != nil || sid == pid {
		t.Fatal("missing separate foreground job", err)
	}
	if background {
		pgid, err := unix.Getpgid(pid)
		if err != nil || pgid == sid {
			t.Fatal("expected a separate background process group", err)
		}
		if err := a.CloseTerminal(tab.ID); err != nil {
			t.Fatal(err)
		}
	} else {
		a.shutdown()
	}
	if len(a.Terminals()) != 0 {
		t.Fatal("terminal still listed after shutdown")
	}
	if !background {
		if _, err := a.OpenTerminal(id, "shell", 80, 24); err == nil {
			t.Fatal("opened after shutdown")
		}
	}
	for deadline := time.Now().Add(time.Second); time.Now().Before(deadline); {
		if errors.Is(unix.Kill(pid, 0), unix.ESRCH) {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	if current, err := unix.Getsid(pid); err == nil && current == sid {
		_ = unix.Kill(pid, unix.SIGKILL)
	}
	t.Fatal("terminal process survived shutdown")
}
