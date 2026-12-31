package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// Checks are declarative. Project files and model responses never become
// shell commands. A failed check enters the existing bounded repair loop.
type Checks struct {
	GitDiff bool     `yaml:"git_diff_check,omitempty" json:"git_diff_check,omitempty"`
	Files   []string `yaml:"files_exist,omitempty" json:"files_exist,omitempty"`
}

func (c Checks) validate() error {
	if len(c.Files) > 32 {
		return errors.New("files_exist에는 파일을 최대 32개까지 지정하세요")
	}
	for _, f := range c.Files {
		if !filepath.IsLocal(f) || filepath.Clean(f) != f || f == "." || strings.ContainsAny(f, "\r\n\x00\\") {
			return fmt.Errorf("프로젝트 내부 파일 경로가 필요합니다: %q", f)
		}
		for _, p := range strings.Split(f, "/") {
			if sensitive(p) || strings.EqualFold(p, ".git") {
				return errors.New("민감한 파일은 검사할 수 없습니다")
			}
		}
	}
	return nil
}
func (c Checks) verify(ctx context.Context, dir string, result report) report {
	if !c.GitDiff && len(c.Files) == 0 {
		return result
	}
	var notes []string
	if len(c.Files) > 0 {
		root, err := os.OpenRoot(dir)
		if err != nil {
			return report{"blocked", result.Summary + "\n\n검사할 폴더를 열 수 없습니다."}
		}
		defer root.Close()
		for _, f := range c.Files {
			info, err := root.Lstat(f)
			if err != nil && !errors.Is(err, os.ErrNotExist) {
				return report{"blocked", result.Summary + "\n\n파일을 확인할 수 없습니다. " + f}
			}
			if err != nil || !info.Mode().IsRegular() {
				result.Status = "fix"
				notes = append(notes, "일반 파일 필요 · "+f)
			}
		}
		if len(notes) == 0 {
			notes = append(notes, fmt.Sprintf("필수 파일 %d개 확인", len(c.Files)))
		}
	}
	if c.GitDiff {
		text, _, err := git(ctx, dir, "diff", "--check", "--no-ext-diff", "--no-textconv", "HEAD", "--", ".")
		if err == nil {
			notes = append(notes, "`git diff --check HEAD` 통과")
		} else {
			var exit *exec.ExitError
			if !errors.As(err, &exit) || exit.ExitCode() != 2 || text == "" {
				result.Status = "blocked"
				notes = append(notes, "Git 검사를 실행하지 못했습니다. HEAD와 저장소 상태를 확인하세요.")
			} else {
				result.Status = "fix"
				// No file contents in feedback. Git marks its matching source lines with '+'.
				for _, s := range strings.Split(text, "\n") {
					if s != "" && !strings.HasPrefix(s, "+") {
						notes = append(notes, clip(redact(s), 200))
						if len(notes) >= 40 {
							break
						}
					}
				}
			}
		}
	}
	result.Summary += "\n\n**Baton 검사**\n- " + strings.Join(notes, "\n- ")
	return result
}
