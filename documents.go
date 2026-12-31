package main

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"unicode"
	"unicode/utf8"
)

const documentLimit = 512 << 10
const directoryLimit = 1500

type documentEntry struct {
	Name      string `json:"name"`
	Directory bool   `json:"directory"`
}
type documentListing struct {
	Items   []documentEntry `json:"items"`
	Partial bool            `json:"partial"`
}

var errDocument = errors.New("프로젝트 안에서 읽을 수 있는 문서를 선택하세요")

func allowedDocument(name string) bool {
	switch strings.ToLower(path.Ext(name)) {
	case ".md", ".markdown", ".mdx", ".mermaid", ".mmd", ".txt", ".json", ".yaml", ".yml", ".toml":
		return true
	}
	return false
}

func visibleName(name string) bool {
	if name == "" || name[0] == '.' || !utf8.ValidString(name) || strings.Contains(name, `\`) || strings.IndexFunc(name, unicode.IsControl) >= 0 {
		return false
	}
	switch strings.ToLower(name) {
	case "node_modules", "vendor", "target", "dist", "credentials.json", "secrets.json", "secrets.yml", "secrets.yaml":
		return false
	}
	return true
}

// Check each path component, including names entered through a Markdown link.
// The descriptor-relative open keeps the final read within the registered root.
func (a *App) documentFile(id, name string, directory bool) (*os.File, error) {
	p, err := a.project(id)
	if err != nil {
		return nil, err
	}
	if !fs.ValidPath(name) || len(name) > 4096 || (!directory && !allowedDocument(name)) {
		return nil, errDocument
	}
	real, err := filepath.EvalSymlinks(p.Path)
	if err != nil || real != p.Path {
		return nil, errDocument
	}
	root, err := os.OpenRoot(p.Path)
	if err != nil {
		return nil, errDocument
	}
	defer root.Close()
	if name != "." {
		var current string
		for part := range strings.SplitSeq(name, "/") {
			if !visibleName(part) {
				return nil, errDocument
			}
			current = path.Join(current, part)
			info, err := root.Lstat(current)
			if err != nil || !info.IsDir() && !info.Mode().IsRegular() {
				return nil, errDocument
			}
		}
	}
	f, err := root.OpenFile(name, os.O_RDONLY|syscall.O_NONBLOCK|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return nil, errDocument
	}
	info, err := f.Stat()
	if err != nil || directory != info.IsDir() || !directory && !info.Mode().IsRegular() {
		f.Close()
		return nil, errDocument
	}
	return f, nil
}

// DocumentEntries reads one level only. Large dependency trees are never traversed.
func (a *App) DocumentEntries(id, directory string) (documentListing, error) {
	var list documentListing
	f, err := a.documentFile(id, directory, true)
	if err != nil {
		return list, err
	}
	defer f.Close()
	return listDocuments(f, func(name string, dir bool) bool { return visibleName(name) && (dir || allowedDocument(name)) })
}

func listDocuments(f *os.File, allow func(string, bool) bool) (documentListing, error) {
	var list documentListing
	entries, err := f.ReadDir(directoryLimit + 1)
	if err != nil && !errors.Is(err, io.EOF) {
		return list, errDocument
	}
	list.Partial = len(entries) > directoryLimit
	list.Items = []documentEntry{}
	for _, entry := range entries[:min(len(entries), directoryLimit)] {
		if (entry.IsDir() || entry.Type().IsRegular()) && allow(entry.Name(), entry.IsDir()) {
			list.Items = append(list.Items, documentEntry{Name: entry.Name(), Directory: entry.IsDir()})
		}
	}
	slices.SortFunc(list.Items, func(a, b documentEntry) int {
		if a.Directory != b.Directory {
			if a.Directory {
				return -1
			}
			return 1
		}
		return strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name))
	})
	return list, nil
}

func (a *App) ReadDocument(id, name string) (string, error) {
	f, err := a.documentFile(id, name, false)
	if err != nil {
		return "", err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, documentLimit+1))
	if err != nil {
		return "", errDocument
	}
	if len(data) > documentLimit || !utf8.Valid(data) || slices.Contains(data, byte(0)) {
		return "", errors.New("UTF-8 텍스트 파일만 열 수 있습니다 (최대 512 KiB)")
	}
	return string(data), nil
}
