//go:build !cli

package main

import (
	"context"
	"embed"
	"errors"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

//go:embed all:frontend/dist
var assets embed.FS

var nvmVersion = regexp.MustCompile(`^[0-9]+\.[0-9]+\.[0-9]+$`)

// Finder does not source shell profiles. Only resolve a concrete local nvm
// default, never evaluate aliases, launch a shell or follow a project .nvmrc.
func desktopPath(home, current string) string {
	parts := []string{current, "/opt/homebrew/bin", "/usr/local/bin", filepath.Join(home, ".local", "bin")}
	nvm := filepath.Join(home, ".nvm")
	if raw, err := os.ReadFile(filepath.Join(nvm, "alias", "default")); err == nil {
		version := strings.TrimPrefix(strings.TrimSpace(string(raw)), "v")
		if nvmVersion.MatchString(version) {
			parts = append(parts, filepath.Join(nvm, "versions", "node", "v"+version, "bin"))
		}
	}
	return strings.Trim(strings.Join(parts, ":"), ":")
}

func main() {
	home, err := os.UserHomeDir()
	if err != nil {
		log.Fatal(err)
	}
	// Finder's PATH normally excludes Homebrew and user-installed CLIs.
	path := desktopPath(home, os.Getenv("PATH"))
	if err = os.Setenv("PATH", path); err != nil {
		log.Fatal(err)
	}
	app, err := newApp(filepath.Join(home, ".config", "baton"))
	if err != nil {
		log.Fatal(err)
	}
	err = wails.Run(&options.App{
		HideWindowOnClose: true, Title: "Baton", Width: 1320, Height: 860, MinWidth: 840, MinHeight: 600,
		Mac:              &mac.Options{TitleBar: mac.TitleBarHiddenInset(), DisableEscapeExitsFullscreen: true},
		AssetServer:      &assetserver.Options{Assets: assets},
		BackgroundColour: options.NewRGB(249, 249, 249),
		OnStartup: func(ctx context.Context) {
			app.ctx = ctx
			installDesktop(app)
		},
		OnShutdown:         func(context.Context) { app.shutdown() },
		SingleInstanceLock: &options.SingleInstanceLock{UniqueId: "90eb9245-baf2-44b3-bbfe-7e0923f1348d"},
		Bind:               []any{app},
	})
	if err != nil {
		log.Fatal(err)
	}
}

// AppKit can defer a sheet's completion while the host window is inactive.
// Bring the window forward on the explicit picker action. Wails shares a
// response channel across open dialogs, so never start two at once.
func (a *App) beginPicker() bool {
	if !a.pickerMu.TryLock() {
		return false
	}
	runtime.WindowShow(a.ctx)
	return true
}

var pickerBusy = errors.New("이미 열려 있는 선택기를 먼저 닫으세요")

func (a *App) ChooseProject() (string, error) {
	if !a.beginPicker() {
		return "", pickerBusy
	}
	defer a.pickerMu.Unlock()
	dir, err := runtime.OpenDirectoryDialog(a.ctx, runtime.OpenDialogOptions{Title: "프로젝트 폴더 선택"})
	if err != nil {
		return "", errors.New("폴더 선택기를 열 수 없습니다")
	}
	if dir == "" {
		return "", nil
	}
	return a.addProject(dir)
}

func (a *App) ChooseRoleFolder() (roleSources, error) {
	if !a.beginPicker() {
		return roleSources{}, pickerBusy
	}
	defer a.pickerMu.Unlock()
	dir, err := runtime.OpenDirectoryDialog(a.ctx, runtime.OpenDialogOptions{Title: "자료 폴더 연결", ShowHiddenFiles: true})
	if err != nil {
		return roleSources{}, errors.New("폴더 선택기를 열 수 없습니다")
	}
	if dir == "" {
		return a.RoleSources()
	}
	return a.changeRoleFolder(dir, false)
}

func (a *App) ChooseRoleFiles(id, folder string) (roleSelection, error) {
	project := ""
	if id != "" {
		p, err := a.project(id)
		if err != nil {
			return roleSelection{}, err
		}
		project = p.Path
	}
	if folder != "" {
		s, err := a.RoleSources()
		if err != nil || !slices.Contains(s.Folders, folder) {
			return roleSelection{}, errors.New("연결한 폴더를 확인하세요")
		}
	} else if info, err := os.Stat(project); err == nil && info.IsDir() {
		folder = project
	}
	if !a.beginPicker() {
		return roleSelection{}, pickerBusy
	}
	defer a.pickerMu.Unlock()
	files, err := runtime.OpenMultipleFilesDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Markdown 및 SKILL.md 파일 선택", DefaultDirectory: folder, ShowHiddenFiles: true,
		Filters: []runtime.FileFilter{{DisplayName: "Markdown", Pattern: "*.md;*.markdown"}},
	})
	if err != nil {
		return roleSelection{}, errors.New("파일 선택기를 열 수 없습니다. 연결한 폴더 경로를 확인하세요")
	}
	return a.linkRoleFiles(project, files)
}
