package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"time"
)

// Keep CLI-specific configuration, MCP arguments and local paths out of WebKit.
type plugin struct {
	ID          string   `json:"id"`
	Version     string   `json:"version,omitempty"`
	Description string   `json:"description,omitempty"`
	Installed   bool     `json:"installed"`
	Enabled     bool     `json:"enabled"`
	Actions     []string `json:"actions"`
}
type pluginPage struct {
	Items     []plugin `json:"items"`
	Total     int      `json:"total"`
	Installed int      `json:"installed"`
	Connector string   `json:"connector,omitempty"`
	Package   string   `json:"package,omitempty"`
}
type pluginStore struct {
	provider string
	full     bool
	until    time.Time
	items    []plugin
}

// Providers that share the list protocol still own their allowed operations.
type pluginAdapter struct {
	arrayList bool
	actions   func(pluginEntry, bool) []string
	args      func(string, string) []string
}

var codexPlugins = &pluginAdapter{
	actions: func(e pluginEntry, installed bool) []string {
		if e.Policy != "AVAILABLE" {
			return nil
		}
		if installed {
			return []string{"remove"}
		}
		return []string{"install"}
	},
	args: func(id, action string) []string {
		cmd := map[string]string{"install": "add", "remove": "remove"}[action]
		if cmd == "" {
			return nil
		}
		return []string{"plugin", cmd, id, "--json"}
	},
}
var claudePlugins = &pluginAdapter{
	arrayList: true,
	actions: func(e pluginEntry, installed bool) []string {
		if !installed {
			return []string{"install"}
		}
		if e.Scope != "user" {
			return nil
		}
		toggle := "enable"
		if e.Enabled {
			toggle = "disable"
		}
		return []string{toggle, "update", "remove"}
	},
	args: func(id, action string) []string {
		args := []string{"plugin", action, id, "--scope", "user", "--json"}
		if action == "remove" {
			args[1] = "uninstall"
			args = append(args, "--keep-data")
		}
		return args
	},
}

type pluginEntry struct {
	ID          string `json:"id"`
	PluginID    string `json:"pluginId"`
	Version     string `json:"version"`
	Description string `json:"description"`
	Scope       string `json:"scope"`
	Policy      string `json:"installPolicy"`
	Enabled     bool   `json:"enabled"`
}

var pluginID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}@[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$`)
var pluginActions = map[string]string{"install": "설치", "remove": "삭제", "enable": "활성화", "disable": "비활성화", "update": "업데이트"}

func (e pluginEntry) actions(provider, id string, installed bool) []string {
	_, market, _ := strings.Cut(id, "@")
	if market == "inline" || market == "builtin" || market == "openai-bundled" || market == "openai-primary-runtime" {
		return nil
	}
	return providers[provider].plugins.actions(e, installed)
}

func decodePlugins(provider string, data []byte) ([]plugin, error) {
	adapter := providers[provider].plugins
	if adapter == nil {
		return nil, errors.New("지원하지 않는 CLI입니다")
	}
	var result struct{ Installed, Available []pluginEntry }
	data = bytes.TrimSpace(data)
	var err error
	if adapter.arrayList && bytes.HasPrefix(data, []byte("[")) {
		err = json.Unmarshal(data, &result.Installed)
	} else {
		err = json.Unmarshal(data, &result)
	}
	if err != nil || result.Installed == nil && result.Available == nil {
		return nil, errors.New("플러그인 목록 형식을 확인할 수 없습니다. CLI 버전을 확인하세요.")
	}
	rows := make([]plugin, 0, len(result.Installed)+len(result.Available))
	seen := make(map[string]int)
	add := func(e pluginEntry, installed bool) {
		id := e.PluginID
		if id == "" && adapter.arrayList {
			id = e.ID
		}
		if !pluginID.MatchString(id) {
			return
		}
		if i, ok := seen[id]; ok {
			// Multiple sources with the same selector cannot be distinguished safely.
			if installed == rows[i].Installed {
				rows[i].Actions = nil
			}
			return
		}
		seen[id] = len(rows)
		rows = append(rows, plugin{ID: id, Version: clip(redact(e.Version), 48), Description: clip(redact(e.Description), 220), Installed: installed, Enabled: installed && e.Enabled, Actions: e.actions(provider, id, installed)})
	}
	for _, item := range result.Installed {
		add(item, true)
	}
	for _, item := range result.Available {
		add(item, false)
	}
	return rows, nil
}

// Use a private working directory so the current project cannot supply CLI settings.
func pluginCommand(ctx context.Context, dir, name string, args []string, read bool) ([]byte, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	if cmd.Err != nil {
		return nil, fmt.Errorf("%s 실행 파일을 찾을 수 없습니다. PATH를 확인하세요.", name)
	}
	cmd.Dir = dir
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	cmd.WaitDelay = 2 * time.Second
	out := &capped{limit: 32 << 20}
	if read {
		cmd.Stdout = out
	}
	err := cmd.Run()
	if ctx.Err() != nil {
		return nil, errors.New("요청이 중단되었습니다. 다시 시도하기 전에 목록을 새로고침하세요.")
	}
	if err != nil {
		return nil, fmt.Errorf("%s 요청 실패. CLI 버전, 로그인과 마켓플레이스 권한을 확인하세요. 별도 승인이 필요한 경우 터미널을 사용하세요.", name)
	}
	if out.truncated {
		return nil, errors.New("플러그인 목록이 32 MiB를 초과했습니다. CLI에서 확인하세요.")
	}
	return out.buf.Bytes(), nil
}

func (s *pluginStore) load(ctx context.Context, dir, provider string, full, refresh bool) error {
	if providers[provider].plugins == nil {
		return errors.New("지원하지 않는 CLI입니다")
	}
	if !refresh && s.provider == provider && (!full || s.full) && time.Now().Before(s.until) {
		return nil
	}
	args := []string{"plugin", "list", "--json"}
	if full {
		args = append(args, "--available")
	}
	data, err := pluginCommand(ctx, dir, provider, args, true)
	if err != nil {
		return err
	}
	items, err := decodePlugins(provider, data)
	if err != nil {
		return err
	}
	s.items, s.provider, s.full, s.until = items, provider, full, time.Now().Add(2*time.Minute)
	return nil
}

const pluginPageSize = 32

func (s *pluginStore) page(full bool, query string, offset int) pluginPage {
	page := pluginPage{Items: []plugin{}}
	q := strings.ToLower(strings.TrimSpace(query))
	for _, item := range s.items {
		if item.Installed {
			page.Installed++
		}
		if !full && !item.Installed {
			continue
		}
		if q != "" && !strings.Contains(strings.ToLower(item.ID), q) && !strings.Contains(strings.ToLower(item.Description), q) {
			continue
		}
		if page.Total >= offset && len(page.Items) < pluginPageSize {
			page.Items = append(page.Items, item)
		}
		page.Total++
	}
	return page
}

func pluginArgs(provider string, item plugin, action string) ([]string, error) {
	if !pluginID.MatchString(item.ID) || !slices.Contains(item.Actions, action) || pluginActions[action] == "" {
		return nil, errors.New("허용되지 않은 플러그인 작업입니다")
	}
	if adapter := providers[provider].plugins; adapter != nil {
		if args := adapter.args(item.ID, action); len(args) > 0 {
			return args, nil
		}
	}
	return nil, errors.New("지원하지 않는 CLI 작업입니다")
}

const chromePackage = "chrome-devtools-mcp@1.17.0"

func connectorPath(base string) (string, string) {
	path := filepath.Join(base, "chrome", "node_modules", ".bin", "chrome-devtools-mcp")
	if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() && info.Mode().Perm()&0111 != 0 {
		return path, "baton"
	}
	if path, err := exec.LookPath("chrome-devtools-mcp"); err == nil && filepath.IsAbs(path) {
		return path, "system"
	}
	return "", ""
}

func connectorAction(ctx context.Context, base, action string) error {
	dir := filepath.Join(base, "chrome")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return errors.New("Chrome 도구 폴더를 열 수 없습니다")
	}
	if fi, err := os.Lstat(dir); err != nil || !fi.IsDir() {
		return errors.New("Chrome 도구 폴더를 확인하세요")
	}
	args := []string{"install", chromePackage, "--ignore-scripts", "--no-fund", "--no-audit", "--prefix", dir, "--registry=https://registry.npmjs.org"}
	if action == "remove" {
		args[0], args[1] = "uninstall", "chrome-devtools-mcp"
	} else if action != "install" {
		return errors.New("지원하지 않는 Chrome 작업입니다")
	}
	if _, err := pluginCommand(ctx, dir, "npm", args, false); err != nil {
		return err
	}
	if _, scope := connectorPath(base); (scope == "baton") != (action == "install") {
		return errors.New("Chrome 도구 설치 상태를 확인할 수 없습니다")
	}
	return nil
}
