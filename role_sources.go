package main

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// Folder bookmarks support on-demand browsing and the native file dialog.
// Each external file needs a separate, explicit selection. A workflow cannot
// turn a file reference into permission to read its siblings.
type roleSources struct {
	Folders []string          `json:"folders"`
	Files   map[string]string `json:"files"`
}
type roleSelection struct {
	Sources roleSources `json:"sources"`
	Context []string    `json:"context"`
	Skills  []string    `json:"skills"`
}

func readRoleSources(dir string) (roleSources, error) {
	s := roleSources{Folders: []string{}, Files: map[string]string{}}
	if dir == "" {
		return s, nil
	}
	raw, err := os.ReadFile(filepath.Join(dir, "role-sources.json"))
	if errors.Is(err, fs.ErrNotExist) {
		return s, nil
	}
	if err != nil || json.Unmarshal(raw, &s) != nil || s.Files == nil || s.Folders == nil {
		return roleSources{}, errors.New("연결한 경로 목록을 읽을 수 없습니다")
	}
	return s, nil
}

func (a *App) RoleSources() (roleSources, error) { return readRoleSources(a.dir) }

func (a *App) saveRoleSources(s roleSources) error {
	data, err := json.Marshal(s)
	if err != nil {
		return err
	}
	return atomicWrite(filepath.Join(a.dir, "role-sources.json"), data)
}

func (a *App) changeRoleFolder(path string, remove bool) (roleSources, error) {
	a.sourcesMu.Lock()
	defer a.sourcesMu.Unlock()
	s, err := a.RoleSources()
	if err != nil {
		return s, err
	}
	if remove {
		s.Folders = slices.DeleteFunc(s.Folders, func(v string) bool { return v == path })
	} else {
		real, err := filepath.EvalSymlinks(path)
		if err != nil || !filepath.IsAbs(real) || real == "/" || filepath.Dir(real) == "/" {
			return s, fs.ErrInvalid
		}
		if _, _, err := linkedLocation(real); err != nil {
			return s, err
		}
		if slices.Contains(s.Folders, real) {
			return s, nil
		}
		if len(s.Folders) >= 32 {
			return s, errors.New("최대 32개의 폴더를 연결할 수 있습니다")
		}
		info, err := os.Stat(real)
		if err != nil || !info.IsDir() {
			return s, fs.ErrInvalid
		}
		s.Folders = append(s.Folders, real)
	}
	return s, a.saveRoleSources(s)
}

func (a *App) UnlinkRoleFolder(path string) (roleSources, error) {
	return a.changeRoleFolder(path, true)
}

// A local token identifies exactly one file. The basename is for readability
// in YAML, and is also checked against the registry before each run.
func validLinkedFile(ref string, skill bool) bool {
	key, name, ok := strings.Cut(strings.TrimPrefix(ref, "@"), "/")
	if !ok || len(key) != 26 || strings.Trim(key, "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567") != "" ||
		strings.Contains(name, "/") || !visibleName(name) || sensitive(name) || strings.Contains(name, ":") {
		return false
	}
	if skill {
		return name == "SKILL.md"
	}
	ext := strings.ToLower(filepath.Ext(name))
	return ext == ".md" || ext == ".markdown"
}

func linkedLocation(path string) (string, string, error) {
	if !filepath.IsAbs(path) || filepath.Clean(path) != path || filepath.Dir(path) == "/" {
		return "", "", fs.ErrInvalid
	}
	// Walk from a single absolute component so symlink swaps in the selected
	// folder's ancestors cannot redirect a later read.
	first, rest, _ := strings.Cut(strings.TrimPrefix(path, "/"), "/")
	for part := range strings.SplitSeq(rest, "/") {
		if sensitive(part) || part == ".ssh" || part == ".gnupg" || part == ".aws" || part == ".git" {
			return "", "", fs.ErrPermission
		}
	}
	return "/" + first, rest, nil
}

func (a *App) linkRoleFiles(project string, paths []string) (roleSelection, error) {
	a.sourcesMu.Lock()
	defer a.sourcesMu.Unlock()
	s, err := a.RoleSources()
	if err != nil {
		return roleSelection{}, err
	}
	result := roleSelection{Sources: s, Skills: []string{}, Context: []string{}}
	if len(paths) > roleEntryLimit {
		return roleSelection{}, errors.New("한 번에 최대 8개까지 선택하세요")
	}
	existing := map[string]string{}
	for ref, path := range s.Files {
		existing[path] = ref
	}
	changed := false
	loader := attachmentLoader{cache: map[string]string{}}
	for _, path := range paths {
		base, part, err := linkedLocation(path)
		if err != nil {
			return roleSelection{}, errors.New("허용되지 않는 경로입니다")
		}
		name := filepath.Base(path)
		skill := name == "SKILL.md"
		ref := existing[path]
		if ref == "" {
			ref = "@" + rand.Text() + "/" + name
		}
		if !validLinkedFile(ref, skill) {
			return roleSelection{}, errors.New("Markdown 또는 SKILL.md 파일을 선택하세요")
		}
		if _, err := loader.read(base, part); err != nil {
			return roleSelection{}, errors.New("읽을 수 있는 UTF-8 Markdown을 선택하세요 (파일당 64 KiB, 합계 256 KiB, 심볼릭 링크 제외)")
		}
		if rel, err := filepath.Rel(project, path); project != "" && err == nil && !strings.HasPrefix(rel, "@") && validRolePath(rel, skill) {
			ref = rel
		} else if existing[path] == "" {
			s.Files[ref] = path
			existing[path] = ref
			changed = true
		}
		if skill {
			result.Skills = append(result.Skills, ref)
		} else {
			result.Context = append(result.Context, ref)
		}
	}
	if changed {
		err = a.saveRoleSources(s)
	}
	return result, err
}

// Browsing never reads file bodies or follows links. The frontend may only
// select descendants of an explicit bookmark, even after a directory rename.
func (a *App) mountedPath(folder, rel string) (string, error) {
	s, err := a.RoleSources()
	if err != nil {
		return "", err
	}
	if !slices.Contains(s.Folders, folder) || !fs.ValidPath(rel) || len(rel) > 4096 {
		return "", fs.ErrPermission
	}
	if rel != "." {
		for part := range strings.SplitSeq(rel, "/") {
			if !visibleName(part) || sensitive(part) || part == "~" || strings.Contains(part, ":") {
				return "", fs.ErrInvalid
			}
		}
	}
	return filepath.Join(folder, rel), nil
}
func (a *App) RoleFolderEntries(folder, rel string) (documentListing, error) {
	path, err := a.mountedPath(folder, rel)
	if err != nil {
		return documentListing{}, err
	}
	base, part, err := linkedLocation(path)
	if err != nil {
		return documentListing{}, err
	}
	dir, err := openRolePath(base, part, true)
	if err != nil {
		return documentListing{}, errors.New("폴더를 열 수 없습니다. 경로와 접근 권한을 확인하세요")
	}
	defer dir.Close()
	return listDocuments(dir, func(name string, directory bool) bool {
		return visibleName(name) && !sensitive(name) && name != "~" && !strings.Contains(name, ":") && (directory || validRolePath(name, false))
	})
}
func (a *App) AttachRoleFile(id, folder, rel string) (roleSelection, error) {
	project := ""
	if id != "" {
		p, err := a.project(id)
		if err != nil {
			return roleSelection{}, err
		}
		project = p.Path
	}
	path, err := a.mountedPath(folder, rel)
	if err != nil || rel == "." {
		return roleSelection{}, fs.ErrPermission
	}
	return a.linkRoleFiles(project, []string{path})
}
