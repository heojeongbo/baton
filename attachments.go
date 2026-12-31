package main

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"unicode/utf8"
)

const (
	roleFileLimit  = 64 << 10
	roleTotalLimit = 256 << 10
	roleEntryLimit = 8
)

var skillDirectories = []string{".agents/skills", ".claude/skills"}

type roleFile struct {
	Name string `json:"name"`
	Text string `json:"text"`
}

type roleGuidance struct {
	Context []roleFile
	Skills  []roleFile
}

type roleFiles struct {
	Context []string `json:"context"`
	Skills  []string `json:"skills"`
}

func validSkillName(name string) bool {
	return identifier.MatchString(name) && visibleName(name) && !sensitive(name)
}

func validRolePath(name string, skill bool) bool {
	if strings.HasPrefix(name, "@") {
		return validLinkedFile(name, skill)
	}
	if !fs.ValidPath(name) || len(name) > 4096 || strings.ContainsAny(name, ":\\") {
		return false
	}
	if skill {
		if validSkillName(name) {
			return true
		}
		if filepath.Base(name) != "SKILL.md" {
			return false
		}
		for _, prefix := range skillDirectories {
			if strings.HasPrefix(name, prefix+"/") {
				name = strings.TrimPrefix(name, prefix+"/")
				if name == "SKILL.md" {
					return false
				}
				break
			}
		}
	} else if ext := strings.ToLower(filepath.Ext(name)); ext != ".md" && ext != ".markdown" {
		return false
	}
	for part := range strings.SplitSeq(name, "/") {
		if !visibleName(part) || sensitive(part) || part == "~" {
			return false
		}
	}
	return true
}

func (a Agent) validateAttachments() error {
	if len(a.Context)+len(a.Skills) > roleEntryLimit {
		return fmt.Errorf("역할마다 Markdown과 스킬을 합쳐 최대 %d개까지 연결할 수 있습니다", roleEntryLimit)
	}
	seen := map[string]bool{}
	for _, group := range []struct {
		names []string
		skill bool
	}{{a.Context, false}, {a.Skills, true}} {
		for _, name := range group.names {
			if !validRolePath(name, group.skill) || seen[name] {
				return fmt.Errorf("허용되지 않거나 중복된 역할 파일 %q", name)
			}
			seen[name] = true
		}
	}
	return nil
}

func openRolePath(base, name string, directory bool) (*os.File, error) {
	if !filepath.IsAbs(base) || base == "/" || !fs.ValidPath(name) {
		return nil, fs.ErrInvalid
	}
	fd, err := openRoleDescriptor(base, name, directory)
	if err != nil {
		return nil, err
	}
	file := os.NewFile(uintptr(fd), filepath.Join(base, name))
	if !directory {
		info, err := file.Stat()
		if err != nil || !info.Mode().IsRegular() || info.Size() > roleFileLimit || info.Size() == 0 {
			file.Close()
			return nil, fs.ErrInvalid
		}
	}
	return file, nil
}

type attachmentLoader struct {
	project   string
	sourceDir string
	links     map[string]string
	cache     map[string]string
	total     int
}

func (l *attachmentLoader) read(base, path string) (string, error) {
	key := filepath.Join(base, path)
	if text, ok := l.cache[key]; ok {
		return text, nil
	}
	f, err := openRolePath(base, path, false)
	if err != nil {
		return "", err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, roleFileLimit+1))
	if err != nil || len(data) > roleFileLimit || !utf8.Valid(data) || bytes.IndexByte(data, 0) >= 0 || len(bytes.TrimSpace(data)) == 0 {
		return "", fs.ErrInvalid
	}
	l.total += len(data)
	if l.total > roleTotalLimit {
		return "", errors.New("역할 파일 합계가 256 KiB를 초과했습니다")
	}
	text := redact(string(data))
	l.cache[key] = text
	return text, nil
}

// A bare skill name resolves in project scope first. Only absence allows
// fallback. An invalid closer match must never silently select another file.
func (l *attachmentLoader) load(name string, skill bool) (roleFile, error) {
	if !validRolePath(name, skill) {
		return roleFile{}, fs.ErrInvalid
	}
	if strings.HasPrefix(name, "@") {
		if l.links == nil {
			sources, err := readRoleSources(l.sourceDir)
			if err != nil {
				return roleFile{}, err
			}
			l.links = sources.Files
		}
		path := l.links[name]
		if path == "" || filepath.Base(path) != filepath.Base(name) {
			return roleFile{}, errors.New("이 Mac에서 파일을 다시 선택하세요")
		}
		base, part, err := linkedLocation(path)
		if err != nil {
			return roleFile{}, err
		}
		text, err := l.read(base, part)
		return roleFile{Name: filepath.Base(name), Text: text}, err
	}
	if !skill || !validSkillName(name) {
		text, err := l.read(l.project, name)
		return roleFile{Name: name, Text: text}, err
	}
	home, _ := os.UserHomeDir()
	for _, base := range []string{l.project, home} {
		if base == "" {
			continue
		}
		for _, dir := range skillDirectories {
			text, err := l.read(base, filepath.Join(dir, name, "SKILL.md"))
			if errors.Is(err, fs.ErrNotExist) {
				continue
			}
			return roleFile{Name: name, Text: text}, err
		}
	}
	return roleFile{}, fs.ErrNotExist
}

// Snapshot the selected workflow before any worker starts. The chat role
// also handles questions that may arrive while a step is in progress.
func (c Config) roleAttachments(dir string, w Workflow, sourceDir string) (map[string]roleGuidance, error) {
	roles := map[string]bool{c.Chat: true}
	include := func(step Step) {
		roles[step.Agent] = true
		for _, key := range step.Assistants {
			roles[key] = true
		}
	}
	for _, step := range w.Steps {
		include(step)
	}
	if w.Repair != nil {
		include(w.Repair.Step)
	}
	loader := attachmentLoader{project: dir, sourceDir: sourceDir, cache: map[string]string{}}
	result := make(map[string]roleGuidance)
	for _, key := range slices.Sorted(maps.Keys(roles)) {
		role := c.Agents[key]
		if len(role.Context)+len(role.Skills) == 0 {
			continue
		}
		var refs roleGuidance
		for i, name := range append(slices.Clone(role.Context), role.Skills...) {
			skill := i >= len(role.Context)
			file, err := loader.load(name, skill)
			if err != nil {
				return nil, fmt.Errorf("agents.%s 파일 %q을 확인하세요 (심볼릭 링크 제외, UTF-8 Markdown 64 KiB 이하): %w", key, name, err)
			}
			if skill {
				refs.Skills = append(refs.Skills, file)
			} else {
				refs.Context = append(refs.Context, file)
			}
		}
		result[key] = refs
	}
	return result, nil
}

// RoleFiles suggests names only. Manual paths are validated separately at
// launch. Default settings can suggest user skills but have no project.
func (a *App) RoleFiles(id string) (roleFiles, error) {
	list := roleFiles{Context: []string{}, Skills: []string{}}
	seen := map[string]bool{}
	scan := func(base, dir string, skills bool) {
		f, err := openRolePath(base, dir, true)
		if err != nil {
			return
		}
		defer f.Close()
		entries, err := f.ReadDir(256)
		if err != nil && !errors.Is(err, io.EOF) {
			return
		}
		for _, entry := range entries {
			name := entry.Name()
			path := filepath.Join(dir, name)
			if skills {
				if !entry.IsDir() || !validSkillName(name) || seen[name] || len(list.Skills) >= 128 {
					continue
				}
				path = filepath.Join(path, "SKILL.md")
			} else if !entry.Type().IsRegular() || !validRolePath(path, false) || len(list.Context) >= 64 {
				continue
			}
			file, err := openRolePath(base, path, false)
			if err != nil {
				continue
			}
			file.Close()
			if skills {
				seen[name] = true
				list.Skills = append(list.Skills, name)
			} else {
				list.Context = append(list.Context, path)
			}
		}
	}
	if id != "" {
		p, err := a.project(id)
		if err != nil {
			return list, err
		}
		real, err := filepath.EvalSymlinks(p.Path)
		if err != nil || real != p.Path {
			return list, errors.New("프로젝트 폴더 경로를 확인하세요")
		}
		scan(real, ".", false)
		scan(real, "docs", false)
		for _, dir := range skillDirectories {
			scan(real, dir, true)
		}
	}
	if home, err := os.UserHomeDir(); err == nil {
		for _, dir := range skillDirectories {
			scan(home, dir, true)
		}
	}
	slices.Sort(list.Context)
	slices.Sort(list.Skills)
	return list, nil
}
