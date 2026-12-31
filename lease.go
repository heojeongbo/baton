package main

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall"
)

func folderKey(project string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(strings.ToLower(project))))
}

type projectLease struct{ file *os.File }

// Release explicitly so a concurrent fork cannot prolong this lease before exec.
func (l *projectLease) Close() error {
	return errors.Join(syscall.Flock(int(l.file.Fd()), syscall.LOCK_UN), l.file.Close())
}

// App and CLI use the same advisory lock. Closing the descriptor releases it,
// including when macOS terminates the process unexpectedly.
func lease(folder, project string, write bool) (*projectLease, error) {
	dir := filepath.Join(folder, "locks")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, fmt.Errorf("잠금 폴더 생성: %w", err)
	}
	key := folderKey(project)
	f, err := os.OpenFile(filepath.Join(dir, key), os.O_RDWR|os.O_CREATE, 0600)
	if err != nil {
		return nil, fmt.Errorf("프로젝트 잠금 열기: %w", err)
	}
	flag := syscall.LOCK_SH
	if write {
		flag = syscall.LOCK_EX
	}
	if err := syscall.Flock(int(f.Fd()), flag|syscall.LOCK_NB); err != nil {
		f.Close()
		if errors.Is(err, syscall.EWOULDBLOCK) {
			return nil, errors.New("앱이나 터미널에서 같은 폴더를 사용 중입니다. 별도 Git worktree를 선택하세요")
		}
		return nil, fmt.Errorf("프로젝트 잠금: %w", err)
	}
	return &projectLease{file: f}, nil
}
