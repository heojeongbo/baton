package main

import (
	_ "embed"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"go.yaml.in/yaml/v3"
)

//go:embed workflows/default.yaml
var defaults string

type Agent struct {
	Provider     string   `yaml:"provider" json:"provider"`
	Model        string   `yaml:"model" json:"model"`
	Effort       string   `yaml:"effort" json:"effort"`
	Instructions string   `yaml:"instructions" json:"instructions"`
	Context      []string `yaml:"context,omitempty" json:"context,omitempty"`
	Skills       []string `yaml:"skills,omitempty" json:"skills,omitempty"`
}
type Step struct {
	Permission string   `yaml:"permission,omitempty" json:"permission,omitempty"`
	Checks     Checks   `yaml:"checks,omitempty" json:"checks,omitempty"`
	ID         string   `yaml:"id" json:"id"`
	Name       string   `yaml:"name" json:"name"`
	Agent      string   `yaml:"agent" json:"agent"`
	Assistants []string `yaml:"assistants" json:"assistants"`
	Prompt     string   `yaml:"prompt" json:"prompt"`
	Access     string   `yaml:"access" json:"access"`
	Approval   bool     `yaml:"approval" json:"approval"`
	Timeout    int      `yaml:"timeout_seconds" json:"timeout_seconds"`
}
type Repair struct {
	Max     int    `yaml:"max_attempts" json:"max_attempts"`
	Restart string `yaml:"restart_at" json:"restart_at"`
	Step    Step   `yaml:"step" json:"step"`
}
type Workflow struct {
	Shortcut string  `yaml:"shortcut,omitempty" json:"shortcut,omitempty"`
	ID       string  `yaml:"id" json:"id"`
	Name     string  `yaml:"name" json:"name"`
	Steps    []Step  `yaml:"steps" json:"steps"`
	Repair   *Repair `yaml:"repair" json:"repair,omitempty"`
}
type GitRules struct {
	RulesFile  string   `yaml:"rules_file,omitempty" json:"rules_file,omitempty"`
	Rules      string   `yaml:"rules" json:"rules"`
	Types      []string `yaml:"types" json:"types"`
	SubjectMax int      `yaml:"subject_max" json:"subject_max"`
	Commit     string   `yaml:"commit" json:"commit"`
	PRTitle    string   `yaml:"pr_title" json:"pr_title"`
	PRBody     string   `yaml:"pr_body" json:"pr_body"`
	Sections   []string `yaml:"required_sections" json:"required_sections"`
}
type Config struct {
	Version      int              `yaml:"version" json:"version"`
	Files        []string         `yaml:"context" json:"context"`
	Instructions string           `yaml:"instructions" json:"instructions"`
	Timeout      int              `yaml:"timeout_seconds" json:"timeout_seconds"`
	Agents       map[string]Agent `yaml:"agents" json:"agents"`
	Chat         string           `yaml:"chat" json:"chat"`
	Workflows    []Workflow       `yaml:"workflows" json:"workflows"`
	Git          GitRules         `yaml:"git" json:"git"`
}
type Settings struct {
	Raw    string `json:"raw"`
	Config Config `json:"config"`
	Path   string `json:"path"`
}

var identifier = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`)
var modelID = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9.:+_/@\[\]-]{0,199}$`)

const configLimit = 256 << 10

func parseConfig(raw string) (Config, error) {
	var c Config
	if len(raw) > configLimit {
		return c, errors.New("YAML은 256 KB 이하여야 합니다")
	}
	decoder := yaml.NewDecoder(strings.NewReader(raw))
	decoder.KnownFields(true)
	if err := decoder.Decode(&c); err != nil {
		return c, fmt.Errorf("YAML 구문 오류: %w", err)
	}
	if err := decoder.Decode(new(any)); !errors.Is(err, io.EOF) {
		return c, errors.New("YAML 문서는 한 개만 허용됩니다")
	}
	return c, c.validate()
}
func (c Config) validate() error {
	if c.Version != 1 || c.Timeout < 1 || c.Timeout > 14400 {
		return errors.New("version은 1, timeout_seconds는 1~14400이어야 합니다")
	}
	if len(c.Files) > 16 {
		return errors.New("context 파일은 최대 16개입니다")
	}
	for _, name := range c.Files {
		if !filepath.IsLocal(name) || sensitive(name) || !slices.Contains([]string{".md", ".txt"}, strings.ToLower(filepath.Ext(name))) {
			return fmt.Errorf("허용되지 않는 context 경로 %q", name)
		}
	}
	if _, ok := c.Agents[c.Chat]; !ok {
		return errors.New("chat에 등록된 에이전트를 지정하세요")
	}
	for key, a := range c.Agents {
		adapter, ok := providers[a.Provider]
		if !identifier.MatchString(key) || !ok {
			return fmt.Errorf("agents.%s 이름 또는 등록된 provider를 확인하세요", key)
		}
		if a.Model != "" && !modelID.MatchString(a.Model) {
			return fmt.Errorf("agents.%s.model 값이 올바르지 않습니다", key)
		}
		if a.Effort != "" && !slices.Contains(adapter.levels, a.Effort) {
			return fmt.Errorf("agents.%s.effort 허용값: %s", key, strings.Join(adapter.levels, ", "))
		}
		if err := a.validateAttachments(); err != nil {
			return fmt.Errorf("agents.%s: %w", key, err)
		}
	}
	if len(c.Workflows) < 1 || len(c.Workflows) > 32 {
		return errors.New("workflows는 1~32개여야 합니다")
	}
	names := map[string]bool{"chat": true}
	for _, w := range c.Workflows {
		if !identifier.MatchString(w.ID) || names[w.ID] || strings.TrimSpace(w.Name) == "" || len(w.Steps) < 1 || len(w.Steps) > 24 {
			return fmt.Errorf("워크플로 이름, ID 또는 단계 수를 확인하세요 (%q)", w.ID)
		}
		if len(w.Shortcut) > 8000 {
			return fmt.Errorf("%s shortcut은 8000바이트 이하여야 합니다", w.ID)
		}
		names[w.ID] = true
		seen := map[string]bool{}
		check := func(s Step) error {
			if !identifier.MatchString(s.ID) || seen[s.ID] || s.Name == "" || strings.TrimSpace(s.Prompt) == "" {
				return fmt.Errorf("%s 단계 ID, 이름 또는 프롬프트 오류 (%q)", w.ID, s.ID)
			}
			if err := s.Checks.validate(); err != nil {
				return fmt.Errorf("%s 검사: %w", s.ID, err)
			}
			seen[s.ID] = true
			if s.Access != "" && s.Access != "read" && s.Access != "write" || s.Timeout < 0 || s.Timeout > 14400 || len(s.Assistants) > 4 {
				return fmt.Errorf("%s의 access, timeout_seconds 또는 서브에이전트 수를 확인하세요", s.ID)
			}
			if s.Permission != "" && (s.Access != "write" || (s.Permission != "auto" && s.Permission != "yolo") || providers[c.Agents[s.Agent].Provider].mode(true, s.Permission) == "") {
				return fmt.Errorf("%s의 permission은 쓰기 단계에서 지원하는 모드만 선택하세요", s.ID)
			}
			used := map[string]bool{}
			for _, key := range append([]string{s.Agent}, s.Assistants...) {
				if _, ok := c.Agents[key]; !ok || used[key] {
					return fmt.Errorf("%s에 등록되지 않거나 중복된 에이전트 %q", s.ID, key)
				}
				used[key] = true
			}
			return nil
		}
		for _, s := range w.Steps {
			if err := check(s); err != nil {
				return err
			}
		}
		if r := w.Repair; r != nil {
			if r.Max < 1 || r.Max > 10 || !seen[r.Restart] {
				return fmt.Errorf("%s의 repair.restart_at 또는 max_attempts(1~10)를 확인하세요", w.ID)
			}
			if err := check(r.Step); err != nil {
				return err
			}
		}
	}
	g := c.Git
	if name := g.RulesFile; name != "" {
		if !filepath.IsLocal(name) || filepath.Clean(name) != name || strings.ContainsAny(name, "\x00\n\r\\") || !strings.EqualFold(filepath.Ext(name), ".md") || sensitive(name) {
			return errors.New("git.rules_file에는 프로젝트 내부의 Markdown 상대 경로를 입력하세요")
		}
		for _, part := range strings.Split(name, "/") {
			if strings.EqualFold(part, ".git") || sensitive(part) {
				return errors.New("git.rules_file에 민감한 경로를 사용할 수 없습니다")
			}
		}
	}
	if len(g.Types) == 0 || g.SubjectMax < 1 || g.SubjectMax > 500 || g.Commit == "" || g.PRTitle == "" || g.PRBody == "" {
		return errors.New("git 종류, 제목 길이, 커밋과 PR 서식을 확인하세요")
	}
	for _, field := range append(slices.Clone(g.Types), g.Sections...) {
		if strings.TrimSpace(field) == "" {
			return errors.New("git 종류와 필수 섹션은 비워둘 수 없습니다")
		}
	}
	return nil
}

func (s Step) duration(c Config) time.Duration {
	timeout := s.Timeout
	if timeout == 0 {
		timeout = c.Timeout
	}
	return time.Duration(timeout) * time.Second
}

func (c Config) reference(dir string) (string, error) {
	if len(c.Files) == 0 {
		return "", nil
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return "", fmt.Errorf("프로젝트 열기: %w", err)
	}
	defer root.Close()
	var text strings.Builder
	for _, name := range c.Files {
		info, e := root.Lstat(name)
		if e != nil || !info.Mode().IsRegular() || info.Size() > 65536 {
			return "", fmt.Errorf("context를 읽을 수 없습니다 (%s, 일반 파일 64 KB 이하)", name)
		}
		data, e := root.ReadFile(name)
		if e != nil {
			return "", fmt.Errorf("context %s 읽기: %w", name, e)
		}
		text.WriteString("\n" + name + "\n" + redact(string(data)))
	}
	return text.String(), nil
}

// External rules stay project-relative. Load once per run, before starting workers.
func (g GitRules) markdown(dir string) (string, error) {
	inline := redact(g.Rules)
	name := g.RulesFile
	if name == "" {
		return inline, nil
	}
	real, err := filepath.EvalSymlinks(dir)
	if err != nil || real != dir {
		return "", errors.New("프로젝트 폴더 경로가 변경되었습니다. 다시 등록하세요")
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return "", fmt.Errorf("프로젝트 열기: %w", err)
	}
	defer root.Close()
	path := ""
	for _, part := range strings.Split(name, "/") {
		path = filepath.Join(path, part)
		info, err := root.Lstat(path)
		if err != nil || info.Mode()&os.ModeSymlink != 0 || path == name && !info.Mode().IsRegular() {
			return "", fmt.Errorf("Git 규칙 파일 %q을 열 수 없습니다. 파일과 경로를 확인하세요. 심볼릭 링크는 지원하지 않습니다", name)
		}
	}
	f, err := root.Open(name)
	if err != nil {
		return "", fmt.Errorf("Git 규칙 파일 열기: %w", err)
	}
	defer f.Close()
	const limit = 64 << 10
	data, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil {
		return "", fmt.Errorf("Git 규칙 파일 읽기: %w", err)
	}
	if len(data) > limit || !utf8.Valid(data) || strings.ContainsRune(string(data), 0) || strings.TrimSpace(string(data)) == "" {
		return "", errors.New("Git 규칙은 내용이 있는 64 KiB 이하의 UTF-8 Markdown 파일이어야 합니다")
	}
	fromFile := redact(string(data))
	if strings.TrimSpace(inline) == "" {
		return fromFile, nil
	}
	return inline + "\n\n---\n\n" + fromFile, nil
}
