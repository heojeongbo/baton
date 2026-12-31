package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"
)

type Usage struct {
	Model  string `json:"model,omitempty"`
	Input  int64  `json:"input_tokens"`
	Output int64  `json:"output_tokens"`
}
type request struct {
	Permission string
	Tests      func(string)
	Usage      func(Usage)
	Limit      func(limitWindow)
	Agent      Agent
	Dir        string
	Prompt     string
	Write      bool
}
type report struct {
	Status  string `json:"status"`
	Summary string `json:"summary"`
}
type runner func(context.Context, request, func(string)) (report, error)
type permissionPolicy struct {
	Read  string `json:"read"`
	Write string `json:"write"`
	Auto  string `json:"auto,omitempty"`
	YOLO  string `json:"yolo,omitempty"`
}

var codexPolicy = permissionPolicy{Read: "read-only", Write: "workspace-write", Auto: "approve-for-me", YOLO: "dangerously-bypass-approvals-and-sandbox"}
var claudePolicy = permissionPolicy{Read: "plan", Write: "acceptEdits", Auto: "auto", YOLO: "bypassPermissions"}

type provider struct {
	permissionPolicy
	interactive bool
	chrome      string
	plugins     *pluginAdapter
	decode      func([]byte, func(Usage)) (string, []byte)
	name        string
	statusLine  bool
	models      []string
	inspect     func(context.Context, string) providerStatus
	observe     func([]byte, func(limitWindow))
	levels      []string
	args        func(request, string) []string
	response    func(string, []byte) ([]byte, error)
}

var codexLevels = []string{"low", "medium", "high", "xhigh", "max", "ultra", "persistent"}

var providers = map[string]provider{
	"codex": {
		name:             "Codex",
		permissionPolicy: codexPolicy,
		interactive:      true, chrome: "devtools", plugins: codexPlugins,
		inspect: inspectCodex,
		levels:  codexLevels,
		args:    codexArgs,
		response: func(dir string, _ []byte) ([]byte, error) {
			return os.ReadFile(filepath.Join(dir, "reply.json"))
		},
	},
	"claude": {
		name:             "Claude Code",
		permissionPolicy: claudePolicy,
		interactive:      true, chrome: "extension", plugins: claudePlugins,
		statusLine: true,
		models:     []string{"opus", "sonnet", "haiku"},
		inspect:    inspectClaude,
		observe:    observeClaude,
		levels:     []string{"low", "medium", "high", "xhigh", "max"},
		args:       claudeArgs,
		response: func(_ string, reply []byte) ([]byte, error) {
			if len(reply) == 0 {
				return nil, errors.New("Claude Code가 구조화된 응답을 반환하지 않았습니다")
			}
			return reply, nil
		},
	},
}

const schema = `{"type":"object","properties":{"status":{"type":"string","enum":["ok","fix","blocked"]},"summary":{"type":"string"},"tests":{"type":"string","enum":["passed","failed","not_run","not_applicable"]}},"required":["status","summary","tests"],"additionalProperties":false}`

func flags(a Agent) []string {
	var args []string
	if a.Model != "" {
		args = append(args, "--model", a.Model)
	}
	if a.Effort != "" {
		args = append(args, "--effort", a.Effort)
	}
	return args
}
func (p permissionPolicy) mode(write bool, permission string) string {
	if !write {
		return p.Read
	}
	switch permission {
	case "yolo":
		return p.YOLO
	case "auto":
		return p.Auto
	default:
		return p.Write
	}
}

func codexArgs(r request, dir string) []string {
	args := append([]string{"exec"}, flags(r.Agent)...)
	mode := codexPolicy.mode(r.Write, r.Permission)
	args = append(args, "--ephemeral", "--json", "--no-subagents", "--skip-git-repo-check")
	if r.Write && (r.Permission == "auto" || r.Permission == "yolo") {
		args = append(args, "--"+mode)
	} else {
		args = append(args, "--sandbox", mode)
	}
	return append(args, "--output-schema", filepath.Join(dir, "schema.json"), "--output-last-message", filepath.Join(dir, "reply.json"), "--color", "never", "-")
}
func claudeArgs(r request, _ string) []string {
	args := append([]string{"-p"}, flags(r.Agent)...)
	args = append(args, "--no-session-persistence", "--verbose", "--output-format", "stream-json", "--json-schema", schema, "--strict-mcp-config", "--no-chrome")
	tools := "Read,Grep,Glob"
	if r.Write {
		tools += ",Edit,Write,Bash"
	}
	return append(args, "--permission-mode", claudePolicy.mode(r.Write, r.Permission), "--tools", tools)
}

// Keep escaped quotes and spaces within one value. Hide truncated quoted values to end of line.
var privateValue = regexp.MustCompile(`(?i)(bearer\s+|(?:token|password|api[_-]?key|secret|access[_-]?key)\s*["']?\s*[:=]\s*)("(?:\\.|[^"\\\r\n])*(?:"|\\?)|'(?:\\.|[^'\\\r\n])*(?:'|\\?)|[^"'\s,]+)`)
var credentials = regexp.MustCompile(`(?:sk-[a-zA-Z0-9_-]{16,}|gh[pousr]_[a-zA-Z0-9]{16,}|github_pat_[a-zA-Z0-9_]{16,}|-----BEGIN [^\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\n]*PRIVATE KEY-----|$))`)

func redact(text string) string {
	return credentials.ReplaceAllString(privateValue.ReplaceAllString(text, "$1[hidden]"), "[hidden]")
}
func clip(text string, n int) string {
	if len(text) <= n {
		return text
	}
	chars := []rune(text)
	if len(chars) <= n {
		return text
	}
	return string(chars[:n]) + "…"
}

// Decode only named activity indicators. Tool arguments and raw stderr may contain secrets.
func event(line []byte, onUsage func(Usage)) (string, []byte) {
	var e struct {
		Type  string `json:"type"`
		Usage *struct {
			Input  *int64 `json:"input_tokens"`
			Output *int64 `json:"output_tokens"`
		} `json:"usage"`
		ModelUsage map[string]json.RawMessage `json:"modelUsage"`
		Error      bool                       `json:"is_error"`
		Result     json.RawMessage            `json:"structured_output"`
		Item       struct {
			Type    string `json:"type"`
			Changes []struct {
				Path string `json:"path"`
			} `json:"changes"`
		} `json:"item"`
		Message struct{ Content []struct{ Type, Name string } } `json:"message"`
	}
	if json.Unmarshal(line, &e) != nil {
		return "", nil
	}
	if onUsage != nil && (e.Type == "result" || e.Type == "turn.completed") && e.Usage != nil && e.Usage.Input != nil && e.Usage.Output != nil && *e.Usage.Input >= 0 && *e.Usage.Output >= 0 {
		usage := Usage{Input: *e.Usage.Input, Output: *e.Usage.Output}
		if len(e.ModelUsage) == 1 {
			for key := range e.ModelUsage {
				if modelID.MatchString(key) {
					usage.Model = key
				}
			}
		}
		onUsage(usage)
	}
	switch e.Type {
	case "result":
		if !e.Error {
			return "", e.Result
		}
	case "item.started", "item.completed":
		switch e.Item.Type {
		case "file_change":
			if len(e.Item.Changes) > 0 {
				return "파일 변경 · " + redact(clip(e.Item.Changes[0].Path, 120)), nil
			}
		case "command_execution":
			if e.Type == "item.started" {
				return "명령 실행 중", nil
			}
			return "명령 완료", nil
		case "agent_message":
			return "응답 작성", nil
		case "web_search":
			return "검색 중", nil
		}
	case "assistant":
		for _, c := range e.Message.Content {
			if c.Type == "tool_use" {
				return map[string]string{"Read": "파일 읽기", "Edit": "코드 편집", "Write": "파일 작성", "Glob": "파일 검색", "Grep": "내용 검색", "Bash": "명령 실행 중"}[c.Name], nil
			}
		}
	}
	return "", nil
}

func runCLI(ctx context.Context, r request, progress func(string)) (report, error) {
	adapter, ok := providers[r.Agent.Provider]
	if !ok {
		return report{}, errors.New("지원하지 않는 CLI입니다")
	}
	dir, err := os.MkdirTemp("", "baton-*")
	if err != nil {
		return report{}, fmt.Errorf("임시 폴더 생성: %w", err)
	}
	defer os.RemoveAll(dir)
	if err = os.WriteFile(filepath.Join(dir, "schema.json"), []byte(schema), 0600); err != nil {
		return report{}, fmt.Errorf("응답 형식 저장: %w", err)
	}
	cmd := exec.CommandContext(ctx, r.Agent.Provider, adapter.args(r, dir)...)
	if cmd.Err != nil {
		return report{}, fmt.Errorf("%s CLI를 찾지 못했습니다. 설치 및 PATH를 확인하세요", r.Agent.Provider)
	}
	cmd.Dir = r.Dir
	cmd.Stdin = strings.NewReader(r.Prompt)
	cmd.Env = append(cmd.Environ(), "DEV_BOT_WORKER=1")
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	cmd.WaitDelay = 2 * time.Second
	// Use a private pipe and a bounded scanner. Only the scanner owns the read end.
	reader, writer := io.Pipe()
	cmd.Stdout = writer
	if err = cmd.Start(); err != nil {
		return report{}, fmt.Errorf("%s 실행 실패: %w", r.Agent.Provider, err)
	}
	finished := make(chan error, 1)
	go func() {
		err := cmd.Wait()
		// Also reap descendants that closed their stdio and outlived the CLI.
		if killErr := cmd.Cancel(); killErr != nil && !errors.Is(killErr, syscall.ESRCH) {
			err = errors.Join(err, fmt.Errorf("CLI 프로세스 그룹 종료 실패: %w", killErr))
		}
		writer.Close()
		finished <- err
	}()
	scanner := bufio.NewScanner(reader)
	scanner.Buffer(make([]byte, 65536), 4<<20)
	var reply []byte
	decode := adapter.decode
	if decode == nil {
		decode = event
	}
	for scanner.Scan() {
		if adapter.observe != nil && r.Limit != nil {
			adapter.observe(scanner.Bytes(), r.Limit)
		}
		detail, body := decode(scanner.Bytes(), r.Usage)
		if detail != "" {
			progress(detail)
		}
		if body != nil {
			reply = bytes.Clone(body)
		}
	}
	reader.Close()
	if scanner.Err() != nil {
		if err := cmd.Cancel(); err != nil && !errors.Is(err, syscall.ESRCH) {
			progress("프로세스 종료 실패")
		}
	}
	err = <-finished
	if ctx.Err() != nil {
		return report{}, ctx.Err()
	}
	if scanner.Err() != nil {
		return report{}, fmt.Errorf("CLI 출력 크기 또는 읽기 오류: %w", scanner.Err())
	}
	if err != nil {
		return report{}, fmt.Errorf("%s 실행 실패 (%v). 로그인, 모델, effort 및 권한을 확인하세요", r.Agent.Provider, err)
	}
	raw, err := adapter.response(dir, reply)
	if err != nil {
		return report{}, fmt.Errorf("결과를 읽을 수 없습니다: %w", err)
	}
	var out struct {
		report
		Tests string `json:"tests"`
	}
	if json.Unmarshal(raw, &out) != nil || strings.TrimSpace(out.Summary) == "" || (out.Status != "ok" && out.Status != "fix" && out.Status != "blocked") {
		return report{}, errors.New("CLI 응답 형식이 올바르지 않습니다")
	}
	if r.Tests != nil {
		switch out.Tests {
		case "passed", "failed", "not_run", "not_applicable":
			r.Tests(out.Tests)
		}
	}
	// An inconsistent verdict cannot certify success or authorize a repair.
	if out.Status == "ok" && out.Tests == "failed" {
		out.Status = "blocked"
		out.Summary = "테스트 실패가 보고되어 단계를 보류했습니다.\n\n" + out.Summary
	}
	out.Summary = clip(redact(out.Summary), 16000)
	return out.report, nil
}
