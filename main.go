//go:build !cli

package main

import (
	"context"
	"embed"
	"errors"
	"log"
	"os"
	"path/filepath"
	"strings"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	home, err := os.UserHomeDir()
	if err != nil {
		log.Fatal(err)
	}
	// Finder's PATH normally excludes Homebrew and user-installed CLIs.
	path := strings.Join([]string{os.Getenv("PATH"), "/opt/homebrew/bin", "/usr/local/bin", filepath.Join(home, ".local/bin")}, ":")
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

func (a *App) ChooseProject() (string, error) {
	dir, err := runtime.OpenDirectoryDialog(a.ctx, runtime.OpenDialogOptions{Title: "프로젝트 폴더 선택"})
	if err != nil {
		return "", errors.New("폴더 선택기를 열 수 없습니다")
	}
	if dir == "" {
		return "", nil
	}
	return a.addProject(dir)
}
