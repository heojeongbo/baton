package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

type Change struct {
	Path    string `json:"path"`
	Patch   string `json:"patch"`
	Added   int    `json:"added"`
	Removed int    `json:"removed"`
	Kind    string `json:"kind"`
}
type Diff struct {
	Branch    string   `json:"branch"`
	Files     []Change `json:"files"`
	Truncated bool     `json:"truncated"`
}

func sensitive(name string) bool {
	lower := strings.ToLower(name)
	base := filepath.Base(lower)
	return strings.HasPrefix(base, ".env") || strings.HasPrefix(base, "id_rsa") || strings.HasPrefix(base, "id_ed25519") ||
		strings.Contains(base, "credential") || strings.Contains(base, "secret") || strings.Contains(lower, ".ssh/") ||
		slices.Contains([]string{".key", ".pem", ".p12", ".pfx", ".keystore"}, filepath.Ext(base)) ||
		slices.Contains([]string{".npmrc", ".netrc", ".pypirc", "auth.json"}, base)
}

type capped struct {
	buf       bytes.Buffer
	limit     int
	truncated bool
}

func (b *capped) Write(p []byte) (int, error) {
	n := min(b.limit-b.buf.Len(), len(p))
	b.truncated = b.truncated || n < len(p)
	if _, err := b.buf.Write(p[:n]); err != nil {
		return 0, err
	}
	return len(p), nil
}

func git(ctx context.Context, dir string, args ...string) (string, bool, error) {
	cmd := exec.CommandContext(ctx, "git", append([]string{"--no-pager", "-c", "core.fsmonitor=false", "-c", "core.quotePath=false", "--literal-pathspecs"}, args...)...)
	cmd.Dir = dir
	out := &capped{limit: 512 << 10}
	cmd.Stdout = out
	err := cmd.Run()
	return out.buf.String(), out.truncated, err
}

func branch(ctx context.Context, dir string) string {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	s, _, err := git(ctx, dir, "symbolic-ref", "--short", "HEAD")
	if err != nil {
		s, _, err = git(ctx, dir, "rev-parse", "--short", "HEAD")
		if err != nil {
			return ""
		}
	}
	return strings.TrimSpace(s)
}

func (a *App) Changes(id string, expanded []string) (Diff, error) {
	p, err := a.project(id)
	if err != nil {
		return Diff{}, err
	}
	return changes(a.ctx, p.Path, expanded)
}

// The diff is for the selected working directory, including user edits made before a run.
func changes(ctx context.Context, dir string, expanded []string) (Diff, error) {
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	d := Diff{Branch: branch(ctx, dir), Files: []Change{}}
	if d.Branch == "" {
		return d, errors.New("Git 저장소에서 변경 사항을 확인할 수 있습니다")
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return d, fmt.Errorf("프로젝트 열기: %w", err)
	}
	defer root.Close()
	_, _, headErr := git(ctx, dir, "rev-parse", "--verify", "HEAD")
	list := []string{"diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--relative", "--numstat", "-z", "HEAD", "--", "."}
	if headErr != nil {
		list = []string{"ls-files", "--cached", "-z", "--", "."}
	}
	total := 0
	var scratch []byte
	requested := make(map[string]bool)
	for _, name := range expanded {
		requested[name] = true
	}
	seen := map[string]bool{}
	for i, args := range [][]string{list, {"ls-files", "--others", "--exclude-standard", "-z", "--", "."}} {
		names, truncated, err := git(ctx, dir, args...)
		if err != nil {
			return d, errors.New("Git 파일 목록을 불러오지 못했습니다")
		}
		d.Truncated = d.Truncated || truncated
		for _, name := range strings.Split(names, "\x00") {
			var added, removed int
			if i == 0 && headErr == nil {
				// --numstat -z keeps tabs and newlines in the pathname intact.
				a, rest, ok := strings.Cut(name, "\t")
				if !ok {
					continue
				}
				b, file, ok := strings.Cut(rest, "\t")
				if !ok {
					continue
				}
				name = file
				added, _ = strconv.Atoi(a)
				removed, _ = strconv.Atoi(b)
			}
			if name == "" || seen[name] || !filepath.IsLocal(name) {
				continue
			}
			if len(d.Files) >= 100 {
				d.Truncated = true
				return d, nil
			}
			seen[name] = true
			c := Change{Path: name, Kind: "modified"}
			info, statErr := root.Lstat(name)
			if errors.Is(statErr, os.ErrNotExist) {
				c.Kind = "deleted"
			}
			if i == 1 || headErr != nil {
				c.Kind = "added"
			}
			switch {
			case sensitive(name):
				c.Kind = "hidden"
			case statErr != nil && !errors.Is(statErr, os.ErrNotExist), info != nil && (!info.Mode().IsRegular() || info.Size() > 512<<10):
				c.Kind = "skipped"
			case !requested[name] || total >= 2<<20:
				if requested[name] {
					d.Truncated = true
				}
				if c.Kind == "added" && info != nil {
					// Count untracked lines with a single reusable buffer. Git need not
					// spawn one process per new file just to draw the collapsed list.
					if scratch == nil {
						scratch = make([]byte, 512<<10)
					}
					f, e := root.Open(name)
					if e != nil {
						c.Kind = "skipped"
						break
					}
					n, e := io.ReadFull(f, scratch[:int(info.Size())])
					f.Close()
					data := scratch[:n]
					if e != nil || bytes.IndexByte(data, 0) >= 0 || !utf8.Valid(data) {
						c.Kind = "skipped"
						break
					}
					added = bytes.Count(data, []byte{'\n'})
					if n > 0 && data[n-1] != '\n' {
						added++
					}
				}
				c.Added = added
				c.Removed = removed
			default:
				diffArgs := []string{"diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--relative"}
				if c.Kind == "added" {
					diffArgs = append(diffArgs, "--no-index", "--", "/dev/null", name)
				} else {
					diffArgs = append(diffArgs, "HEAD", "--", name)
				}
				patch, cut, err := git(ctx, dir, diffArgs...)
				if e, ok := errors.AsType[*exec.ExitError](err); ok && c.Kind == "added" && e.ExitCode() == 1 {
					err = nil
				}
				if ctx.Err() != nil {
					return d, errors.New("변경 내역 조회 시간 초과")
				}
				if err != nil || !utf8.ValidString(patch) || strings.Contains(patch, "\nBinary files ") {
					c.Kind = "skipped"
				} else {
					c.Patch = redact(patch)
					total += len(patch)
					d.Truncated = d.Truncated || cut
					_, body, _ := strings.Cut(c.Patch, "\n@@ ")
					_, body, _ = strings.Cut(body, "\n")
					for line := range strings.SplitSeq(body, "\n") {
						if strings.HasPrefix(line, "+") {
							c.Added++
						}
						if strings.HasPrefix(line, "-") {
							c.Removed++
						}
					}
				}
			}
			d.Files = append(d.Files, c)
		}
	}
	return d, nil
}
