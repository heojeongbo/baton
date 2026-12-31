package main

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/creack/pty"
	"golang.org/x/sys/unix"
)

const (
	maxTerminals    = 12
	terminalHistory = 512 << 10
	terminalChunk   = 64 << 10
)

type terminalInfo struct {
	ID      string `json:"id"`
	Project string `json:"project"`
	Kind    string `json:"kind"`
	Exited  bool   `json:"exited"`
}

type terminalRead struct {
	Data      string `json:"data"`
	Offset    int64  `json:"offset"`
	Truncated bool   `json:"truncated"`
	Exited    bool   `json:"exited"`
}

// App.mu protects membership, including reservations while cmd.Start runs.
type terminalHub []*terminal

type terminal struct {
	info   terminalInfo
	ready  bool
	cancel context.CancelFunc
	done   chan struct{}
	master *os.File
	input  sync.Mutex
	mu     sync.Mutex
	output terminalBuffer
}

// Stream offsets are bytes, not characters. The renderer's terminal decoder
// handles UTF-8 and escape sequences split across reads.
type terminalBuffer struct {
	data []byte
	end  int64
}

func (b *terminalBuffer) append(data []byte) {
	if b.data == nil {
		b.data = make([]byte, terminalHistory)
	}
	b.end += int64(len(data))
	if len(data) > terminalHistory {
		data = data[len(data)-terminalHistory:]
	}
	start := (b.end - int64(len(data))) % terminalHistory
	n := copy(b.data[start:], data)
	copy(b.data, data[n:])
}

func (b *terminalBuffer) read(offset int64) (terminalRead, error) {
	if offset < 0 || offset > b.end {
		return terminalRead{}, errors.New("invalid terminal offset")
	}
	start := max(offset, b.end-terminalHistory)
	next := min(b.end, start+terminalChunk)
	result := terminalRead{Offset: next, Truncated: start != offset}
	if next > start {
		data := make([]byte, next-start)
		n := copy(data, b.data[start%terminalHistory:])
		copy(data[n:], b.data)
		result.Data = base64.StdEncoding.EncodeToString(data)
	}
	return result, nil
}

func terminalSize(cols, rows int) (*pty.Winsize, error) {
	if cols < 1 || cols > 1000 || rows < 1 || rows > 500 {
		return nil, errors.New("invalid terminal dimensions")
	}
	return &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)}, nil
}

func terminalCommand(ctx context.Context, dir, kind, base string) (*exec.Cmd, error) {
	name := kind
	var args []string
	switch kind {
	case "shell":
		name = os.Getenv("SHELL")
		if name == "" {
			name = "/bin/zsh"
		}
		if !filepath.IsAbs(name) {
			return nil, errors.New("the default shell must be an absolute path")
		}
	default:
		key, browser := strings.CutSuffix(kind, "-chrome")
		p, ok := providers[key]
		if !ok || !p.interactive {
			return nil, errors.New("unknown terminal type")
		}
		name = key
		if browser {
			switch p.chrome {
			default:
				return nil, errors.New("Chrome 세션을 지원하지 않는 CLI입니다")
			case "extension":
				args = []string{"--chrome"}
			case "devtools":
				path, _ := connectorPath(base)
				if path == "" {
					return nil, errors.New("플러그인에서 Chrome DevTools MCP를 먼저 설치하세요")
				}
				// Encode the single path as a TOML basic string. Never use a shell or npx in the project.
				quoted, err := json.Marshal(path)
				if err != nil {
					return nil, errors.New("Chrome 실행 경로를 확인하세요")
				}
				args = append(args, "-c", "mcp_servers.baton_chrome.command="+string(quoted), "-c", `mcp_servers.baton_chrome.args=["--isolated","--no-usage-statistics","--no-performance-crux"]`, "-c", "mcp_servers.baton_chrome.enabled=true")
			}
		}
	}
	cmd := exec.CommandContext(ctx, name, args...)
	if cmd.Err != nil {
		return nil, fmt.Errorf("%s is unavailable. Check installation and PATH", kind)
	}
	cmd.Dir = dir
	env := slices.DeleteFunc(cmd.Environ(), func(entry string) bool {
		key, _, _ := strings.Cut(entry, "=")
		return strings.HasPrefix(key, "ORCA_") || strings.HasPrefix(key, "TERM_PROGRAM") || key == "TMUX" || key == "TMUX_PANE" || key == "TERM" || key == "COLORTERM"
	})
	cmd.Env = append(env, "TERM=xterm-256color", "COLORTERM=truecolor", "TERM_PROGRAM=Baton")
	return cmd, nil
}

// Register the descriptor with Go's poller in nonblocking mode. Closing the
// terminal must release blocked input even if the child is no longer reading.
func pollableMaster(master *os.File) (*os.File, error) {
	fd, err := unix.FcntlInt(master.Fd(), unix.F_DUPFD_CLOEXEC, 0)
	if err != nil {
		return nil, err
	}
	if err = unix.SetNonblock(fd, true); err != nil {
		_ = unix.Close(fd)
		return nil, err
	}
	f := os.NewFile(uintptr(fd), master.Name())
	if err = f.SetDeadline(time.Time{}); err != nil {
		_ = f.Close()
		return nil, err
	}
	return f, nil
}

// Keep the descriptor alive without switching a pollable file to blocking
// mode via File.Fd. In particular, resizing must preserve drain deadlines.
func terminalControl(master *os.File, fn func(int) error) error {
	conn, err := master.SyscallConn()
	if err != nil {
		return err
	}
	var opErr error
	if err = conn.Control(func(fd uintptr) { opErr = fn(int(fd)) }); err != nil {
		return err
	}
	return opErr
}

// The shell may have handed the foreground to a different process group.
// Only signal groups that still belong to the session created for this tab.
func stopTerminal(cmd *exec.Cmd, master *os.File) error {
	pid := cmd.Process.Pid
	var group int
	err := terminalControl(master, func(fd int) error {
		var err error
		group, err = unix.IoctlGetInt(fd, unix.TIOCGPGRP)
		return err
	})
	if err == nil && group > 1 && group != pid {
		if sid, err := unix.Getsid(group); err == nil && sid == pid {
			_ = unix.Kill(-group, unix.SIGKILL)
		}
	}
	if sid, err := unix.Getsid(pid); err == nil && sid == pid {
		stopSessionJobs(pid)
		if err = unix.Kill(-pid, unix.SIGKILL); err == nil {
			return nil
		}
	}
	return cmd.Process.Kill()
}

func (t *terminal) start(cmd *exec.Cmd, size *pty.Winsize) error {
	master, slave, err := pty.Open()
	if err != nil {
		return err
	}
	defer master.Close()
	defer slave.Close()
	if err = pty.Setsize(master, size); err != nil {
		return err
	}
	t.master, err = pollableMaster(master)
	if err != nil {
		return err
	}
	cmd.Stdin, cmd.Stdout, cmd.Stderr = slave, slave, slave
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true, Setctty: true}
	cmd.Cancel = func() error { return stopTerminal(cmd, t.master) }
	if err = cmd.Start(); err != nil {
		_ = t.master.Close()
		return err
	}
	return nil
}

func (t *terminal) Write(data []byte) (int, error) {
	t.mu.Lock()
	t.output.append(data)
	t.mu.Unlock()
	return len(data), nil
}

func (t *terminal) wait(cmd *exec.Cmd) {
	drained := make(chan struct{})
	go func() {
		defer close(drained)
		// A closed slave reports EOF or EIO depending on the host.
		_, _ = io.Copy(t, t.master)
	}()
	_ = cmd.Wait() // Interactive exits, including signals, all finish the tab.
	// A detached descendant can still hold the slave after the shell exits.
	_ = t.master.SetReadDeadline(time.Now().Add(150 * time.Millisecond))
	<-drained
	t.mu.Lock()
	_ = t.master.Close()
	t.info.Exited = true
	t.mu.Unlock()
	t.cancel()
	close(t.done)
}

// OpenTerminal launches an interactive program in an existing project.
// Only registered kinds are accepted. No commands are injected.
func (a *App) OpenTerminal(projectID, kind string, cols, rows int) (terminalInfo, error) {
	size, err := terminalSize(cols, rows)
	if err != nil {
		return terminalInfo{}, err
	}
	p, err := a.project(projectID)
	if err != nil {
		return terminalInfo{}, err
	}
	dir, err := filepath.EvalSymlinks(p.Path)
	if err != nil || !filepath.IsAbs(dir) || dir == "/" || dir != p.Path {
		return terminalInfo{}, errors.New("project folder changed. Register it again")
	}
	ctx, cancel := context.WithCancel(a.ctx)
	cmd, err := terminalCommand(ctx, dir, kind, a.dir)
	if err != nil {
		cancel()
		return terminalInfo{}, err
	}
	info := terminalInfo{ID: rand.Text(), Project: p.ID, Kind: kind}
	t := &terminal{info: info, cancel: cancel, done: make(chan struct{})}
	a.mu.Lock()
	if a.closing || !slices.Contains(a.state.Projects, p) {
		a.mu.Unlock()
		cancel()
		return terminalInfo{}, errors.New("project is closing")
	}
	if len(a.terminals) >= maxTerminals {
		a.mu.Unlock()
		cancel()
		return terminalInfo{}, fmt.Errorf("close a tab before opening more than %d terminals", maxTerminals)
	}
	a.terminals = append(a.terminals, t)
	a.wg.Add(1)
	a.mu.Unlock()
	if err = t.start(cmd, size); err != nil {
		cancel()
		close(t.done)
		a.removeTerminal(t)
		a.wg.Done()
		return terminalInfo{}, fmt.Errorf("start %s terminal: %w", kind, err)
	}
	a.mu.Lock()
	t.ready = true
	a.mu.Unlock()
	go func() {
		defer a.wg.Done()
		t.wait(cmd)
		a.terminalsChanged()
	}()
	a.terminalsChanged()
	return info, nil
}

// hasProjectTerminals is called while App.mu is held.
func (a *App) hasProjectTerminals(id string) bool {
	return slices.ContainsFunc(a.terminals, func(t *terminal) bool { return t.info.Project == id })
}

func (a *App) Terminals() []terminalInfo {
	a.mu.Lock()
	defer a.mu.Unlock()
	result := make([]terminalInfo, 0, len(a.terminals))
	for _, t := range a.terminals {
		if t.ready {
			t.mu.Lock()
			result = append(result, t.info)
			t.mu.Unlock()
		}
	}
	return result
}

func (a *App) terminal(id string) (*terminal, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	for _, t := range a.terminals {
		if t.ready && t.info.ID == id {
			return t, nil
		}
	}
	return nil, errors.New("terminal tab is closed")
}

// ReadTerminal returns a bounded base64 chunk. Exited means the final bytes
// have been delivered. Truncated means the requested history was overwritten.
func (a *App) ReadTerminal(id string, offset int64) (terminalRead, error) {
	t, err := a.terminal(id)
	if err != nil {
		return terminalRead{}, err
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	out, err := t.output.read(offset)
	out.Exited = t.info.Exited && out.Offset == t.output.end
	return out, err
}

func (a *App) WriteTerminal(id, data string) error {
	if len(data) > terminalChunk {
		return errors.New("terminal input exceeds 64 KiB")
	}
	t, err := a.terminal(id)
	if err != nil {
		return err
	}
	t.input.Lock()
	defer t.input.Unlock()
	if err = t.master.SetWriteDeadline(time.Now().Add(time.Second)); err != nil {
		return errors.New("terminal input is closed")
	}
	if _, err = io.WriteString(t.master, data); err != nil {
		return fmt.Errorf("write terminal input: %w", err)
	}
	return nil
}

func (a *App) ResizeTerminal(id string, cols, rows int) error {
	size, err := terminalSize(cols, rows)
	if err != nil {
		return err
	}
	t, err := a.terminal(id)
	if err != nil {
		return err
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.info.Exited {
		return errors.New("terminal has exited")
	}
	return terminalControl(t.master, func(fd int) error {
		return unix.IoctlSetWinsize(fd, unix.TIOCSWINSZ, &unix.Winsize{Col: size.Cols, Row: size.Rows})
	})
}

func (a *App) removeTerminal(t *terminal) {
	a.mu.Lock()
	a.terminals = slices.DeleteFunc(a.terminals, func(other *terminal) bool { return other == t })
	a.mu.Unlock()
}

func (a *App) CloseTerminal(id string) error {
	t, err := a.terminal(id)
	if err != nil {
		return err
	}
	t.cancel()
	<-t.done
	a.removeTerminal(t)
	a.terminalsChanged()
	return nil
}

func (a *App) closeTerminals() {
	a.mu.Lock()
	tabs := a.terminals
	a.terminals = nil
	a.mu.Unlock()
	for _, t := range tabs {
		t.cancel()
	}
	for _, t := range tabs {
		<-t.done
	}
}
