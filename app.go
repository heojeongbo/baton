package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

type Project struct {
	ID     string `json:"id"`
	Path   string `json:"path"`
	Name   string `json:"name"`
	Branch string `json:"branch"`
}
type Activity struct {
	Mode       string `json:"mode,omitempty"`
	Permission string `json:"permission,omitempty"`
	Tests      string `json:"tests,omitempty"`
	Usage      *Usage `json:"usage,omitempty"`
	ID         string `json:"id"`
	Step       string `json:"step"`
	Name       string `json:"name"`
	Agent      string `json:"agent"`
	Provider   string `json:"provider"`
	Model      string `json:"model"`
	Effort     string `json:"effort"`
	Parent     string `json:"parent,omitempty"`
	Status     string `json:"status"`
	Started    int64  `json:"started"`
	Ended      int64  `json:"ended"`
	Detail     string `json:"detail"`
	Report     string `json:"report"`
}
type Author struct {
	Name     string `json:"name"`
	Provider string `json:"provider"`
	Agent    string `json:"agent"`
}
type Message struct {
	Author   *Author `json:"author,omitempty"`
	Role     string  `json:"role"`
	Text     string  `json:"text"`
	Activity string  `json:"activity,omitempty"`
}
type Thread struct {
	Older          int         `json:"older,omitempty"`
	Saved          bool        `json:"saved,omitempty"`
	ID             string      `json:"id"`
	Project        string      `json:"project"`
	Title          string      `json:"title"`
	Workflow       string      `json:"workflow"`
	Status         string      `json:"status"`
	Updated        int64       `json:"updated"`
	Activities     []*Activity `json:"activities"`
	Messages       []Message   `json:"messages"`
	PauseRequested bool        `json:"pause_requested"`
	Reason         string      `json:"reason"`
	Stages         []string    `json:"stages"`
}
type State struct {
	Catalog   map[string]providerInfo `json:"catalog,omitempty"`
	Projects  []Project               `json:"projects"`
	Threads   []*Thread               `json:"threads"`
	Providers map[string]bool         `json:"providers"`
	Dir       string                  `json:"config_dir"`
	Warning   string                  `json:"warning"`
}

// App owns the process lifetime. All shared thread data is protected by mu.
// Persistence is serialized separately, so disk writes never stall a worker update.
type App struct {
	plugins          pluginStore
	pickerMu         sync.Mutex
	sourcesMu        sync.Mutex
	terminals        terminalHub
	probing          map[string]context.CancelFunc
	lockDir          string
	ctx              context.Context
	dir              string
	mu               sync.Mutex
	saveMu           sync.Mutex
	wg               sync.WaitGroup
	closing          bool
	state            State
	jobs             map[string]*job
	notify           func()
	limitsChanged    func(string)
	terminalsChanged func()
	alert            func(string, string, string)
	execute          runner
}

func newApp(dir string) (*App, error) {
	if err := os.MkdirAll(filepath.Join(dir, "projects"), 0700); err != nil {
		return nil, fmt.Errorf("설정 폴더 생성: %w", err)
	}
	app := &App{dir: dir, lockDir: dir, jobs: map[string]*job{}, notify: func() {}, limitsChanged: func(string) {}, terminalsChanged: func() {}, alert: func(string, string, string) {}, execute: runCLI}
	app.state.Projects = []Project{}
	app.state.Threads = []*Thread{}
	data, err := os.ReadFile(filepath.Join(dir, "state.json"))
	if err == nil {
		if err = json.Unmarshal(data, &app.state); err != nil {
			return nil, fmt.Errorf("로컬 기록 읽기: %w", err)
		}
		for _, t := range app.state.Threads {
			if busy(t.Status) {
				t.Status = "stopped"
				t.PauseRequested = false
				t.Reason = "앱이 종료되어 실행이 중단되었습니다."
				for _, a := range t.Activities {
					if busy(a.Status) {
						a.Status = "stopped"
						a.Ended = now()
					}
				}
			}
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, fmt.Errorf("로컬 기록 열기: %w", err)
	}
	app.state.Dir = dir
	app.state.Providers = map[string]bool{}
	for name := range providers {
		_, err := exec.LookPath(name)
		app.state.Providers[name] = err == nil
	}
	// Convert inline histories from older releases once, keeping the original index
	// intact until all new body files have been written.
	if slices.ContainsFunc(app.state.Threads, func(t *Thread) bool { return !t.Saved }) {
		app.save()
	}
	return app, nil
}

func atomicWrite(path string, data []byte) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".baton-*")
	if err != nil {
		return fmt.Errorf("임시 파일 생성: %w", err)
	}
	defer os.Remove(f.Name())
	_, err = f.Write(data)
	if err = errors.Join(err, f.Close()); err != nil {
		return fmt.Errorf("파일 쓰기: %w", err)
	}
	if err = os.Rename(f.Name(), path); err != nil {
		return fmt.Errorf("파일 저장: %w", err)
	}
	return nil
}

func now() int64 { return time.Now().UnixMilli() }
func busy(status string) bool {
	return status == "running" || status == "paused" || status == "stopping" || status == "waiting"
}

func (a *App) save() error {
	a.saveMu.Lock()
	defer a.saveMu.Unlock()
	err := a.archive()
	if err == nil {
		a.mu.Lock()
		data, marshalErr := json.Marshal(&a.state)
		a.mu.Unlock()
		err = marshalErr
		if err == nil {
			err = atomicWrite(filepath.Join(a.dir, "state.json"), data)
		}
	}
	a.mu.Lock()
	a.state.Warning = ""
	if err != nil {
		a.state.Warning = "로컬 기록을 저장하지 못했습니다. 디스크 공간과 접근 권한을 확인하세요."
	}
	a.mu.Unlock()
	a.notify()
	return err
}

func (a *App) project(id string) (Project, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	for _, p := range a.state.Projects {
		if p.ID == id && identifier.MatchString(id) {
			return p, nil
		}
	}
	return Project{}, errors.New("등록된 프로젝트를 선택하세요")
}
func (a *App) configPath(id string) string { return filepath.Join(a.dir, "projects", id+".yaml") }

func (a *App) addProject(path string) (string, error) {
	return a.registerProject(path, nil)
}

func (a *App) registerProject(path string, inherited *Settings) (string, error) {
	real, err := filepath.EvalSymlinks(path)
	if err != nil || !filepath.IsAbs(real) || real == "/" {
		return "", errors.New("프로젝트 경로를 확인하세요")
	}
	info, err := os.Stat(real)
	if err != nil || !info.IsDir() {
		return "", errors.New("접근 가능한 폴더를 선택하세요")
	}
	a.mu.Lock()
	for _, p := range a.state.Projects {
		if p.Path == real {
			a.mu.Unlock()
			return p.ID, nil
		}
	}
	a.mu.Unlock()
	var template Settings
	if inherited != nil {
		template = *inherited
	} else {
		local := filepath.Join(a.dir, "cli", folderKey(real)+".yaml")
		if _, statErr := os.Stat(local); errors.Is(statErr, os.ErrNotExist) {
			template, err = a.DefaultSettings()
		} else {
			template, err = readSettings(local, false)
		}
	}
	if err != nil {
		return "", err
	}
	if template.Config.Version != 1 {
		return "", errors.New("새 프로젝트 기본 설정을 수정한 후 다시 시도하세요")
	}
	p := Project{ID: rand.Text(), Path: real, Name: filepath.Base(real), Branch: branch(a.ctx, real)}
	if err := atomicWrite(a.configPath(p.ID), []byte(template.Raw)); err != nil {
		return "", err
	}
	a.mu.Lock()
	for _, existing := range a.state.Projects {
		if existing.Path == real {
			a.mu.Unlock()
			if err := os.Remove(a.configPath(p.ID)); err != nil {
				return "", fmt.Errorf("중복 설정 삭제: %w", err)
			}
			return existing.ID, nil
		}
	}
	a.state.Projects = append(a.state.Projects, p)
	a.mu.Unlock()
	if err := a.save(); err != nil {
		return "", err
	}
	return p.ID, nil
}

func (a *App) RemoveProject(id string) error {
	a.mu.Lock()
	if a.hasProjectTerminals(id) {
		a.mu.Unlock()
		return errors.New("이 프로젝트의 터미널 탭을 먼저 닫으세요")
	}
	for _, j := range a.jobs {
		if j.project.ID == id {
			a.mu.Unlock()
			return errors.New("실행 중인 작업을 먼저 중지하세요")
		}
	}
	var removed []string
	for _, th := range a.state.Threads {
		if th.Project == id && identifier.MatchString(th.ID) {
			removed = append(removed, th.ID)
		}
	}
	a.state.Projects = slices.DeleteFunc(a.state.Projects, func(p Project) bool { return p.ID == id })
	a.state.Threads = slices.DeleteFunc(a.state.Threads, func(t *Thread) bool { return t.Project == id })
	a.mu.Unlock()
	if err := a.save(); err != nil {
		return fmt.Errorf("프로젝트 제거 저장: %w", err)
	}
	for _, tid := range removed {
		if err := os.RemoveAll(filepath.Join(a.dir, "history", tid)); err != nil {
			return fmt.Errorf("대화 기록 제거: %w", err)
		}
	}
	return nil
}

func (a *App) Settings(id string) (Settings, error) {
	if _, err := a.project(id); err != nil {
		return Settings{}, err
	}
	return readSettings(a.configPath(id), false)
}

func (a *App) DefaultSettings() (Settings, error) {
	return readSettings(filepath.Join(a.dir, "default.yaml"), true)
}
func (a *App) SaveDefault(raw string) error {
	if _, err := parseConfig(raw); err != nil {
		return err
	}
	return atomicWrite(filepath.Join(a.dir, "default.yaml"), []byte(raw))
}
func readSettings(path string, fallback bool) (Settings, error) {
	raw, err := os.ReadFile(path)
	if fallback && errors.Is(err, os.ErrNotExist) {
		raw = []byte(defaults)
		err = nil
	}
	if err != nil {
		return Settings{}, fmt.Errorf("설정 열기: %w", err)
	}
	// Preserve the source in the editor even if someone saved invalid YAML externally.
	c, err := parseConfig(string(raw))
	if err != nil {
		c = Config{}
	}
	return Settings{Raw: string(raw), Config: c, Path: path}, nil
}
func (a *App) Validate(raw string) (Config, error) { return parseConfig(raw) }
func (a *App) DefaultConfig() string               { return defaults }
func (a *App) SaveConfig(id, raw string) error {
	if _, err := a.project(id); err != nil {
		return err
	}
	if _, err := parseConfig(raw); err != nil {
		return err
	}
	return atomicWrite(a.configPath(id), []byte(raw))
}

// Preview and execution resolve the same Markdown from the registered project.
func (a *App) PreviewGitRules(id, raw string) (string, error) {
	p, err := a.project(id)
	if err != nil {
		return "", err
	}
	c, err := parseConfig(raw)
	if err != nil {
		return "", err
	}
	return c.Git.markdown(p.Path)
}

func overlaps(a, b string) bool {
	a, b = strings.ToLower(a), strings.ToLower(b)
	return a == b || strings.HasPrefix(a, b+"/") || strings.HasPrefix(b, a+"/")
}

func (a *App) Start(projectID, threadID, workflowID, input string) (string, error) {
	p, err := a.project(projectID)
	if err != nil {
		return "", err
	}
	real, err := filepath.EvalSymlinks(p.Path)
	if err != nil || real != p.Path {
		return "", errors.New("프로젝트 폴더 경로가 변경되었습니다. 다시 등록하세요")
	}
	input = strings.TrimSpace(input)
	if input == "" || len(input) > 32000 {
		return "", errors.New("요청은 1~32000 바이트로 입력하세요")
	}
	settings, err := a.Settings(projectID)
	if err != nil {
		return "", err
	}
	c, err := parseConfig(settings.Raw)
	if err != nil {
		return "", err
	}
	w, err := c.workflow(workflowID)
	if err != nil {
		return "", err
	}
	c.Git.Rules, err = c.Git.markdown(p.Path)
	if err != nil {
		return "", err
	}
	ref, err := c.reference(p.Path)
	if err != nil {
		return "", err
	}
	attachments, err := c.roleAttachments(p.Path, w, a.lockDir)
	if err != nil {
		return "", err
	}
	a.mu.Lock()
	if a.closing || !slices.Contains(a.state.Projects, p) {
		a.mu.Unlock()
		return "", errors.New("프로젝트가 닫혔습니다")
	}
	for _, active := range a.jobs {
		if active.t.ID == threadID || overlaps(active.project.Path, p.Path) && (w.writes() || active.flow.writes()) {
			a.mu.Unlock()
			return "", errors.New("같은 작업 폴더에서 실행 중입니다. 다른 폴더나 Git worktree를 선택하세요.")
		}
	}
	lock, err := lease(a.lockDir, p.Path, w.writes())
	if err != nil {
		a.mu.Unlock()
		return "", err
	}
	var t *Thread
	if threadID != "" {
		for _, candidate := range a.state.Threads {
			if candidate.Project == projectID && candidate.ID == threadID {
				t = candidate
				break
			}
		}
		if t == nil {
			lock.Close()
			a.mu.Unlock()
			return "", errors.New("대화를 찾지 못했습니다")
		}
	} else {
		t = &Thread{ID: rand.Text(), Project: projectID, Title: clip(redact(strings.Split(input, "\n")[0]), 60), Messages: []Message{}}
		a.state.Threads = append(a.state.Threads, t)
	}
	if t.Saved {
		body, err := a.readBody(t)
		if err != nil {
			lock.Close()
			a.mu.Unlock()
			return "", err
		}
		t.Messages = body.Messages
		t.Saved = false
	}
	t.Workflow = workflowID
	t.Status = "running"
	t.Updated = now()
	t.PauseRequested = false
	t.Reason = ""
	t.Activities = []*Activity{}
	t.Stages = []string{}
	for _, step := range w.Steps {
		t.Stages = append(t.Stages, step.Name)
	}
	t.Messages = append(t.Messages, Message{Role: "user", Text: redact(input)})
	ctx, cancel := context.WithCancel(a.ctx)
	j := &job{app: a, lock: lock, t: t, cancel: cancel, wake: make(chan struct{}, 1), flow: w, config: c, project: p, ref: ref, task: input, attachments: attachments}
	a.jobs[t.ID] = j
	a.wg.Go(func() { defer cancel(); j.run(ctx) })
	a.mu.Unlock()
	a.save()
	return t.ID, nil
}

func (a *App) Control(id, action, text string) error {
	text = strings.TrimSpace(text)
	if len(text) > 16000 {
		return errors.New("추가 지시가 너무 깁니다")
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	j := a.jobs[id]
	if j == nil || j.t.Status == "stopping" {
		return errors.New("실행 중인 작업이 없습니다")
	}
	switch action {
	case "stop":
		j.t.Status = "stopping"
		j.cancel()
	case "pause":
		j.t.PauseRequested = true
	case "ask":
		if text == "" || len(j.questions) >= 5 {
			return errors.New("한 번에 최대 5개의 질문을 보낼 수 있습니다")
		}
		j.questions = append(j.questions, text)
		j.t.PauseRequested = true
		j.t.Messages = append(j.t.Messages, Message{Role: "user", Text: redact(text)})
	case "unpause":
		if j.approvalPending || j.t.Status != "running" || !j.t.PauseRequested || len(j.questions) > 0 || j.answering {
			return errors.New("대기 요청을 해제할 수 없습니다")
		}
		j.t.PauseRequested = false
	case "resume":
		if len(j.questions) > 0 || j.answering {
			return errors.New("대기 중인 질문에 답한 뒤 계속할 수 있습니다")
		}
		if j.t.Status != "paused" {
			return errors.New("대기 중인 실행이 아닙니다")
		}
		if text != "" {
			j.guidance = append(j.guidance, text)
			j.t.Messages = append(j.t.Messages, Message{Role: "user", Text: redact(text)})
		}
		j.approvalPending = false
		j.t.PauseRequested = false
		j.t.Status = "running"
		j.t.Reason = ""
	default:
		return errors.New("지원하지 않는 작업입니다")
	}
	select {
	case j.wake <- struct{}{}:
	default:
	}
	return nil
}

func (a *App) shutdown() {
	a.mu.Lock()
	a.closing = true
	for _, cancel := range a.probing {
		cancel()
	}
	for _, j := range a.jobs {
		j.cancel()
	}
	a.mu.Unlock()
	a.closeTerminals()
	a.wg.Wait()
}
