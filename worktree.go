package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// CreateWorktree starts from the current commit. Git owns the new directory
// and branch, even if registering the project later fails.
func (a *App) CreateWorktree(id, name string) (string, error) {
	p, err := a.project(id)
	if err != nil {
		return "", err
	}
	if !identifier.MatchString(name) || !identifier.MatchString(id) {
		return "", errors.New("이름은 영문 또는 숫자로 시작하고 영문, 숫자, -, _만 사용하세요 (최대 64자)")
	}
	if real, err := filepath.EvalSymlinks(p.Path); err != nil || real != p.Path {
		return "", errors.New("프로젝트 경로가 변경되었습니다")
	}
	settings, err := a.Settings(id)
	if err != nil {
		return "", err
	}
	if settings.Config.Version != 1 {
		return "", errors.New("먼저 프로젝트 설정을 확인하세요")
	}
	ctx, cancel := context.WithTimeout(a.ctx, 90*time.Second)
	defer cancel()
	prefix, _, err := git(ctx, p.Path, "rev-parse", "--show-prefix")
	if err != nil || strings.TrimSpace(prefix) != "" {
		return "", errors.New("Git 저장소 최상위 폴더에서만 만들 수 있습니다")
	}
	if _, _, err = git(ctx, p.Path, "rev-parse", "--verify", "HEAD"); err != nil {
		return "", errors.New("커밋이 있는 저장소가 필요합니다")
	}
	realBase, err := filepath.EvalSymlinks(a.dir)
	if err != nil {
		return "", err
	}
	dir := filepath.Join(realBase, "worktrees", id)
	target := filepath.Join(dir, name)
	if overlaps(p.Path, target) {
		return "", errors.New("작업 트리를 프로젝트 폴더 안에 만들 수 없습니다")
	}
	if err = os.MkdirAll(dir, 0700); err != nil {
		return "", fmt.Errorf("작업 트리 경로 준비: %w", err)
	}
	if real, err := filepath.EvalSymlinks(dir); err != nil || real != dir {
		return "", errors.New("작업 트리 상위 경로가 변경되었습니다")
	}
	if _, err = os.Lstat(target); !errors.Is(err, os.ErrNotExist) {
		return "", errors.New("이미 사용 중인 이름입니다")
	}
	if _, _, err = git(ctx, p.Path, "-c", "core.hooksPath=/dev/null", "worktree", "add", "-b", "baton/"+name, target, "HEAD"); err != nil {
		return "", fmt.Errorf("작업 트리 생성 실패. 브랜치 baton/%s 중복과 Git 상태를 확인하세요: %w", name, err)
	}
	newID, err := a.registerProject(target, &settings)
	if err != nil {
		return "", fmt.Errorf("작업 트리는 %s에 생성됐지만 등록에 실패했습니다: %w", target, err)
	}
	return newID, nil
}
