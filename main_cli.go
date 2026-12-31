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
	"strings"
	"syscall"
)

const help = `Baton · Claude Code와 Codex 워크플로

  baton                             대화 시작
  baton "요청"                       기본 워크플로 실행
  baton plan "요청"                  계획만
  baton review "범위"                변경 사항 검토
  baton ask "질문"                   읽기 전용 질문
  baton --workflow ID "요청"         사용자 정의 워크플로
  baton --dry-run "요청"             모델 호출 없이 단계 확인
  baton config                      현재 설정 경로 확인
  baton init                        현재 폴더의 개인 설정 만들기

옵션은 요청 앞에 입력하세요.
  --dir PATH      프로젝트 폴더 (기본값은 현재 폴더)
  --config FILE   이번 실행에 사용할 YAML
  --tmux          tmux에서 실행
  --dry-run       모델을 호출하지 않고 배정과 경로 확인

대화에서 /run, /plan, /review, /ask, /workflow ID, /help, /exit 사용
작업 중 질문을 입력하면 단계가 끝난 뒤 답합니다.
 /pause  다음 단계 전 대기   /resume [지시]  승인하고 계속   /stop  실행 취소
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
		return Settings{}, fmt.Errorf("프로젝트 목록 읽기: %w", err)
	}
	if err == nil {
		if err = json.Unmarshal(data, &index); err != nil {
			return Settings{}, fmt.Errorf("프로젝트 목록 해석: %w", err)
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
	if err := opts.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return nil
		}
		return err
	}
	if opts.Arg(0) == "help" {
		fmt.Fprint(out, help)
		return nil
	}
	abs, err := filepath.Abs(*folder)
	if err != nil {
		return err
	}
	dir, err := filepath.EvalSymlinks(abs)
	if err != nil || dir == "/" {
		return errors.New("프로젝트 폴더 경로를 확인하세요")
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
		arguments = append(arguments, opts.Args()...)
		cmd := exec.CommandContext(ctx, "tmux", arguments...)
		cmd.Stdin, cmd.Stdout, cmd.Stderr = input, out, out
		if err := cmd.Run(); err != nil {
			return fmt.Errorf("tmux 실행: %w", err)
		}
		return nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	base := filepath.Join(home, ".config", "baton")
	cfg, err := cliConfig(base, dir, *config)
	if err != nil {
		return err
	}
	if opts.Arg(0) == "config" {
		fmt.Fprintln(out, cfg.Path)
		return nil
	}
	if cfg.Config.Version != 1 {
		_, err = parseConfig(cfg.Raw)
		return err
	}
	if opts.Arg(0) == "init" {
		if *config != "" {
			return errors.New("init은 --config 없이 사용하세요")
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
	if len(args) > 0 {
		switch args[0] {
		case "run":
			args = args[1:]
		case "plan", "review", "ask":
			*flow = args[0]
			if *flow == "ask" {
				*flow = "chat"
			}
			args = args[1:]
		}
	}
	w, err := cfg.Config.workflow(*flow)
	if err != nil {
		return err
	}
	fmt.Fprintln(out, "Baton ·", dir)
	if *dry {
		fmt.Fprintln(out, "설정 ·", cfg.Path)
		if _, err := cfg.Config.Git.markdown(dir); err != nil {
			return err
		}
		if _, err := cfg.Config.reference(dir); err != nil {
			return err
		}
		show := func(step Step) {
			a := cfg.Config.Agents[step.Agent]
			fmt.Fprintln(out, step.Name, "·", a.Provider, a.Model, a.Effort, "· 보조", step.Assistants, "· 승인", step.Approval)
		}
		for _, s := range w.Steps {
			show(s)
		}
		if w.Repair != nil {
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
	lines := make(chan string)
	go func() {
		defer close(lines)
		scanner := bufio.NewScanner(input)
		for scanner.Scan() {
			select {
			case lines <- scanner.Text():
			case <-ctx.Done():
				return
			}
		}
	}()
	cmd := strings.Join(args, " ")
	once := len(args) > 0
	if !once {
		fmt.Fprintln(out, "/help 로 사용 방법을 확인하세요. 현재 모드 ·", w.Name)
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
				cmd = strings.TrimSpace(line)
			}
		}
		mode := *flow
		action, rest, _ := strings.Cut(cmd, " ")
		if !once {
			switch action {
			case "/exit":
				return nil
			case "/help", "help", "?":
				fmt.Fprint(out, help)
				continue
			case "/workflow":
				if _, err := cfg.Config.workflow(rest); err != nil {
					fmt.Fprintln(out, err)
					continue
				}
				*flow = rest
				fmt.Fprintln(out, "현재 모드 ·", rest)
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
			}
		}
		if mode == "review" && cmd == "" {
			cmd = "현재 변경 사항을 리뷰해줘."
		}
		if cmd == "" {
			if once {
				return errors.New("요청을 입력하세요")
			}
			continue
		}
		next, err := app.Start(pid, id, mode, cmd)
		if err == nil {
			id = next
			err = monitor(ctx, app, id, &lines, changes, out)
		}
		if once {
			return err
		}
		if err != nil {
			fmt.Fprintln(out, err)
		}
	}
}

func monitor(ctx context.Context, a *App, id string, lines *chan string, changed <-chan struct{}, out io.Writer) error {
	seen := map[string]bool{}
	last := ""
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
		var events []string
		for _, act := range body.Activities {
			if !seen[act.ID] {
				label := act.Name + " · " + act.Agent + " · " + act.Provider
				if act.Parent != "" {
					label = "  ↳ " + label
				}
				events = append(events, label)
				seen[act.ID] = true
			}
			if act.Usage != nil && !seen[act.ID+"/usage"] {
				events = append(events, fmt.Sprintf("  %s · 입력 %d · 출력 %d 토큰", act.Agent, act.Usage.Input, act.Usage.Output))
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
		for _, e := range events {
			fmt.Fprintln(out, terminalText(e))
		}
		if !busy(status) {
			if status != "completed" {
				return errors.New(terminalText(reason))
			}
			fmt.Fprintln(out, "완료")
			return nil
		}
		if status == "paused" {
			if last != "paused" {
				fmt.Fprintln(out, terminalText(reason), "/resume 으로 계속")
			}
			if *lines == nil {
				a.Control(id, "stop", "")
				return errors.New("승인 입력이 없어 중지했습니다")
			}
		}
		last = status
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-changed:
		case line, ok := <-*lines:
			if !ok {
				*lines = nil
				continue
			}
			line = strings.TrimSpace(line)
			if line == "" {
				continue
			}
			action, rest, _ := strings.Cut(line, " ")
			kind := "ask"
			switch action {
			case "/help":
				fmt.Fprint(out, help)
				continue
			case "/stop", "/pause", "/resume", "/ask":
				kind = action[1:]
			default:
				rest = line
			}
			if err := a.Control(id, kind, rest); err != nil {
				fmt.Fprintln(out, err)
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
