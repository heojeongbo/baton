//go:build cli

package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"time"
)

const help = `Baton · Local coding workflows

  baton                          Start a conversation
  baton "request"                Run the default workflow
  baton plan "request"           Plan without editing
  baton review "scope"           Review changes
  baton ask "question"           Ask a read-only question
  baton jobs                     List live CLI runs, owners and elapsed time
  baton usage                    Check reported limits and reset times
  baton models                   List known models and effort options
  baton config                   Show the active YAML path
  baton init                     Create personal settings for this folder
  baton statusline               Read Claude Code status line JSON from stdin

Place options before the request, either before or after run, plan, review or ask.
Use -- before a request that starts with a dash.
  --workflow ID   Select a workflow
  --dir PATH      Set the working folder
  --config FILE   Override the YAML for this session
  --tmux          Open a tmux session or window
  --dry-run       Preview roles, CLI permissions and approval gates without inference

In chat, use /run, /plan, /review, /ask, /workflow ID, /jobs, /usage, /models, /help or /exit.
Use /run or /ask before a message that starts with a slash.
During a run, questions wait for the current step. Use /pause, /resume [instructions] or /stop.
`

func main() {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	if err := cli(ctx, os.Args[1:], os.Stdin, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "Baton ·", err)
		os.Exit(1)
	}
}

func cliConfig(base, dir, explicit string) (Settings, error) {
	if explicit != "" {
		return readSettings(explicit, false)
	}
	var index struct{ Projects []Project }
	data, err := os.ReadFile(filepath.Join(base, "state.json"))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return Settings{}, fmt.Errorf("read project index: %w", err)
	}
	if err == nil {
		if err = json.Unmarshal(data, &index); err != nil {
			return Settings{}, fmt.Errorf("parse project index: %w", err)
		}
		for _, p := range index.Projects {
			if p.Path == dir && identifier.MatchString(p.ID) {
				return readSettings(filepath.Join(base, "projects", p.ID+".yaml"), false)
			}
		}
	}
	local := filepath.Join(base, "cli", folderKey(dir)+".yaml")
	if _, err := os.Stat(local); !errors.Is(err, os.ErrNotExist) {
		return readSettings(local, false)
	}
	return readSettings(filepath.Join(base, "default.yaml"), true)
}

type cliLine struct {
	text string
	err  error
}

func readCLILines(ctx context.Context, input io.Reader, lines chan<- cliLine) {
	defer close(lines)
	reader := bufio.NewReaderSize(input, bufio.MaxScanTokenSize)
	for {
		data, err := reader.ReadSlice('\n')
		var line cliLine
		switch {
		case errors.Is(err, io.EOF) && len(data) == 0:
			return
		case err == nil || errors.Is(err, io.EOF):
			line.text = strings.TrimSpace(string(data))
		case errors.Is(err, bufio.ErrBufferFull):
			line.err = errors.New("input line too long. Shorten the request and try again")
		default:
			line.err = fmt.Errorf("read CLI input: %w", err)
		}
		select {
		case lines <- line:
		case <-ctx.Done():
			return
		}
		if err != nil {
			return
		}
	}
}

func cli(ctx context.Context, args []string, input io.Reader, out io.Writer) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	opts := flag.NewFlagSet("baton", flag.ContinueOnError)
	opts.SetOutput(out)
	opts.Usage = func() { fmt.Fprint(out, help) }
	folder := opts.String("dir", ".", "project folder")
	config := opts.String("config", "", "YAML")
	flow := opts.String("workflow", "", "workflow")
	dry := opts.Bool("dry-run", false, "preview")
	tmux := opts.Bool("tmux", false, "tmux")
	// flag stops at the first positional argument. Parse request options again
	// after the verb so "plan --dry-run" can never turn into a live request.
	err := opts.Parse(args)
	command := opts.Arg(0)
	requestCommand := false
	if err == nil {
		switch command {
		case "run", "plan", "review", "ask":
			requestCommand = true
			err = opts.Parse(opts.Args()[1:])
		}
	}
	if err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return nil
		}
		return err
	}
	if command == "help" {
		fmt.Fprint(out, help)
		return nil
	}
	abs, err := filepath.Abs(*folder)
	if err != nil {
		return err
	}
	dir, err := filepath.EvalSymlinks(abs)
	if err != nil || dir == "/" {
		return errors.New("Check the project folder")
	}
	if info, err := os.Stat(dir); err != nil || !info.IsDir() {
		return errors.New("Check the project folder")
	}
	if *tmux {
		exe, err := os.Executable()
		if err != nil {
			return err
		}
		action := "new-session"
		if os.Getenv("TMUX") != "" {
			action = "new-window"
		}
		arguments := []string{action, "-c", dir, exe, "--dir", dir}
		if *config != "" {
			file, err := filepath.Abs(*config)
			if err != nil {
				return err
			}
			arguments = append(arguments, "--config", file)
		}
		if *flow != "" {
			arguments = append(arguments, "--workflow", *flow)
		}
		if *dry {
			arguments = append(arguments, "--dry-run")
		}
		arguments = append(arguments, "--")
		if requestCommand {
			arguments = append(arguments, command)
			if strings.HasPrefix(opts.Arg(0), "-") {
				arguments = append(arguments, "--")
			}
		}
		arguments = append(arguments, opts.Args()...)
		cmd := exec.CommandContext(ctx, "tmux", arguments...)
		cmd.Stdin, cmd.Stdout, cmd.Stderr = input, out, out
		if err := cmd.Run(); err != nil {
			return fmt.Errorf("start tmux: %w", err)
		}
		return nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	base := filepath.Join(home, ".config", "baton")
	switch command {
	case "jobs":
		return listCLIJobs(base, out)
	case "usage", "models":
		printProviders(ctx, base, command == "models", out)
		return nil
	case "statusline":
		return importStatusLine(base, input, out)
	}
	cfg, err := cliConfig(base, dir, *config)
	if err != nil {
		return err
	}
	if command == "config" {
		fmt.Fprintln(out, cfg.Path)
		return nil
	}
	if cfg.Config.Version != 1 {
		_, err = parseConfig(cfg.Raw)
		return err
	}
	if command == "init" {
		if *config != "" {
			return errors.New("Use init without --config")
		}
		if cfg.Path != filepath.Join(base, "default.yaml") {
			fmt.Fprintln(out, cfg.Path)
			return nil
		}
		name := filepath.Join(base, "cli", folderKey(dir)+".yaml")
		if err := os.MkdirAll(filepath.Dir(name), 0700); err != nil {
			return err
		}
		if err := atomicWrite(name, []byte(cfg.Raw)); err != nil {
			return err
		}
		fmt.Fprintln(out, name)
		return nil
	}
	if *flow == "" {
		*flow = cfg.Config.Workflows[0].ID
	}
	args = opts.Args()
	switch command {
	case "plan", "review":
		*flow = command
	case "ask":
		*flow = "chat"
	}
	w, err := cfg.Config.workflow(*flow)
	if err != nil {
		return err
	}
	fmt.Fprintln(out, "Baton ·", dir)
	if *dry {
		fmt.Fprintln(out, "Settings ·", cfg.Path)
		if _, err := cfg.Config.Git.markdown(dir); err != nil {
			return err
		}
		if _, err := cfg.Config.reference(dir); err != nil {
			return err
		}
		if _, err := cfg.Config.roleAttachments(dir, w, base); err != nil {
			return err
		}
		show := func(step Step) {
			for i, key := range append([]string{step.Agent}, step.Assistants...) {
				a := cfg.Config.Agents[key]
				label := workerLabel(key, a.Provider, a.Model, a.Effort)
				access := "read"
				if i == 0 && step.Access == "write" {
					access = "write"
				}
				label += fmt.Sprintf(" · %s · %d files · %d skills", access, len(a.Context), len(a.Skills))
				label += " · mode " + providers[a.Provider].mode(access == "write", step.Permission)
				if i == 0 {
					fmt.Fprintln(out, terminalText(step.Name), "·", label, "· approval", step.Approval || step.Permission == "yolo")
				} else {
					fmt.Fprintln(out, "  ↳", label)
				}
			}
		}
		for _, s := range w.Steps {
			show(s)
		}
		if w.Repair != nil {
			fmt.Fprintf(out, "On fix only · max %d · restart at %s or earlier failed gate\n", w.Repair.Max, w.Repair.Restart)
			show(w.Repair.Step)
		}
		return nil
	}
	// A private session keeps CLI history and desktop state independent.
	scratch, err := os.MkdirTemp("", "baton-session-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(scratch)
	app, err := newApp(scratch)
	if err != nil {
		return err
	}
	app.ctx = ctx
	app.lockDir = base
	defer app.shutdown()
	changes := make(chan struct{}, 1)
	app.notify = func() {
		select {
		case changes <- struct{}{}:
		default:
		}
	}
	pid, err := app.addProject(dir)
	if err != nil {
		return err
	}
	if err = app.SaveConfig(pid, cfg.Raw); err != nil {
		return err
	}
	lines := make(chan cliLine)
	go readCLILines(ctx, input, lines)
	cmd := strings.Join(args, " ")
	once := len(args) > 0
	if !once {
		fmt.Fprintln(out, "Type /help for commands. Mode ·", w.Name)
	}
	var id string
	for {
		if !once {
			fmt.Fprint(out, "› ")
			select {
			case <-ctx.Done():
				return ctx.Err()
			case line, ok := <-lines:
				if !ok {
					return nil
				}
				if line.err != nil {
					return line.err
				}
				cmd = line.text
			}
		}
		mode := *flow
		action, rest, _ := strings.Cut(cmd, " ")
		if !once {
			switch action {
			case "/exit":
				return nil
			case "/pause", "/resume", "/stop":
				fmt.Fprintln(out, "No active run. Type /help for commands.")
				continue
			case "/help", "help", "?":
				fmt.Fprint(out, help)
				continue
			case "/jobs":
				if err := listCLIJobs(base, out); err != nil {
					fmt.Fprintln(out, err)
				}
				continue
			case "/usage", "/models":
				printProviders(ctx, base, action == "/models", out)
				continue
			case "/workflow":
				if _, err := cfg.Config.workflow(rest); err != nil {
					fmt.Fprintln(out, err)
					continue
				}
				*flow = rest
				fmt.Fprintln(out, "Mode ·", rest)
				continue
			case "/ask":
				mode = "chat"
				cmd = rest
			case "/run":
				mode = cfg.Config.Workflows[0].ID
				cmd = rest
			case "/plan", "/review":
				mode = action[1:]
				cmd = rest
				if action == "/review" && cmd == "" {
					cmd = "Review the current changes."
				}
			default:
				if strings.HasPrefix(action, "/") {
					fmt.Fprintln(out, "Unknown command. Type /help for commands or /run before a literal request.")
					continue
				}
			}
		}
		if cmd == "" {
			if once {
				return errors.New("Enter a request")
			}
			continue
		}
		next, err := app.Start(pid, id, mode, cmd)
		if err == nil {
			id = next
			err = monitor(ctx, app, id, &lines, changes, out)
		}
		if once || lines == nil {
			return err
		}
		if err != nil {
			fmt.Fprintln(out, err)
		}
	}
}

func monitor(ctx context.Context, a *App, id string, lines *chan cliLine, changed <-chan struct{}, out io.Writer) error {
	seen := map[string]bool{}
	last := ""
	info := cliJob{PID: os.Getpid(), Started: now()}
	var file *os.File
	if a.lockDir != "" {
		var err error
		file, err = newJobFile(a.lockDir)
		if err == nil {
			defer removeJobFile(file)
		} else {
			fmt.Fprintln(out, "Live job listing unavailable:", err)
		}
	}
	tick := time.NewTicker(15 * time.Second)
	defer tick.Stop()
	var lastRecord cliJob
	var written time.Time
	var lastTests string

	for {
		a.mu.Lock()
		j := a.jobs[id]
		var t *Thread
		if j != nil {
			t = j.t
		} else {
			t = a.state.Threads[0]
		}
		status, reason := t.Status, t.Reason
		body, err := a.readBody(t)
		if j != nil && info.Project == "" {
			info.Project = filepath.Base(j.project.Path)
		}
		info.Workflow = t.Workflow
		info.Status = status
		info.ManualPause = j != nil && t.PauseRequested && !j.approvalPending
		info.Updated = t.Updated
		info.Workers = nil
		var events []string
		for _, act := range body.Activities {
			if busy(act.Status) {
				info.Workers = append(info.Workers, act.Step+"/"+act.Agent+"/"+act.Provider+"/"+act.Mode)
			}
			if act.Parent == "" && act.Tests != "" && act.Tests != "not_applicable" {
				lastTests = act.Tests
			}
			if act.Tests != "" && act.Tests != "not_applicable" && !seen[act.ID+"/tests"] {
				events = append(events, fmt.Sprintf("  %s · agent-reported tests: %s", act.Agent, strings.ReplaceAll(act.Tests, "_", " ")))
				seen[act.ID+"/tests"] = true
			}
			if !seen[act.ID] {
				label := time.UnixMilli(act.Started).Format("15:04:05") + " · " + act.Name + " · " + workerLabel(act.Agent, act.Provider, act.Model, act.Effort)
				if act.Mode != "" {
					label += " · mode " + act.Mode
				}
				if act.Parent != "" {
					label = "  ↳ " + label
				}
				events = append(events, label)
				seen[act.ID] = true
			}
			if act.Usage != nil && !seen[act.ID+"/usage"] {
				events = append(events, fmt.Sprintf("  %s · %d input · %d output tokens", act.Agent, act.Usage.Input, act.Usage.Output))
				seen[act.ID+"/usage"] = true
			}
			if act.Parent == "" && act.Report != "" && !seen[act.ID+"/report"] {
				events = append(events, act.Report)
				seen[act.ID+"/report"] = true
			}
		}
		a.mu.Unlock()
		if err != nil {
			return err
		}
		stateChanged := lastRecord.Status != info.Status || lastRecord.ManualPause != info.ManualPause
		if file != nil && (stateChanged || !slices.Equal(info.Workers, lastRecord.Workers) || time.Since(written) >= time.Second) {
			if err := writeJobFile(file, info); err != nil {
				fmt.Fprintln(out, "Live job update failed:", err)
				file = nil
			}
			lastRecord = info
			written = time.Now()
		}
		for _, e := range events {
			fmt.Fprintln(out, terminalText(e))
		}
		if !busy(status) {
			if status != "completed" {
				return errors.New(terminalText(reason))
			}
			if lastTests == "" {
				lastTests = "no test result reported"
			}
			fmt.Fprintln(out, "Completed · workflow · latest agent-reported tests:", strings.ReplaceAll(lastTests, "_", " "))
			return nil
		}
		if status == "paused" {
			if last != "paused" {
				fmt.Fprintln(out, terminalText(reason), "Type /resume to continue")
			}
			if *lines == nil {
				if err := a.Control(id, "stop", ""); err != nil {
					return fmt.Errorf("stop paused run without input: %w", err)
				}
				if info.ManualPause {
					return errors.New("Stopped because resume input is unavailable")
				}
				return errors.New("Stopped because approval input is unavailable")
			}
		}
		last = status
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-changed:
		case <-tick.C:
			fmt.Fprintln(out, info.line())
		case line, ok := <-*lines:
			if !ok {
				*lines = nil
				continue
			}
			if line.err != nil {
				*lines = nil
				return line.err
			}
			if line.text == "" {
				continue
			}
			action, rest, _ := strings.Cut(line.text, " ")
			kind := "ask"
			switch action {
			case "/help":
				fmt.Fprint(out, help)
				continue
			case "/jobs":
				if err := listCLIJobs(a.lockDir, out); err != nil {
					fmt.Fprintln(out, err)
				}
				continue
			case "/usage", "/models":
				printProviders(ctx, a.lockDir, action == "/models", out)
				continue
			case "/stop", "/pause", "/resume", "/ask":
				kind = action[1:]
			default:
				if strings.HasPrefix(action, "/") {
					fmt.Fprintln(out, "Command unavailable during a run. Use /ask, /pause, /resume or /stop. Use /exit when idle.")
					continue
				}
				rest = line.text
			}
			if err := a.Control(id, kind, rest); err != nil {
				fmt.Fprintln(out, err)
				continue
			}
			switch kind {
			case "ask":
				fmt.Fprintln(out, "Question queued. Baton will answer before continuing.")
			case "pause":
				if status == "paused" {
					fmt.Fprintln(out, "Already paused. Type /resume to continue.")
				} else {
					fmt.Fprintln(out, "Pause requested before the next step.")
				}
			}
		}
	}
}

func terminalText(text string) string {
	return strings.Map(func(r rune) rune {
		if r != '\n' && r != '\t' && (r < 32 || r >= 127 && r < 160) {
			return -1
		}
		return r
	}, text)
}
