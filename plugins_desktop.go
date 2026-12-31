//go:build !cli

package main

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// Serialize cache ownership and CLI changes. Shutdown cancels the child process
// and waits for it without holding the application lock.
func (a *App) pluginOperation(do func(context.Context) error) error {
	const key = ":plugins"
	a.mu.Lock()
	if a.closing || a.probing[key] != nil {
		a.mu.Unlock()
		return errors.New("진행 중인 플러그인 작업이 있습니다. 잠시 후 새로고침하세요.")
	}
	if a.probing == nil {
		a.probing = map[string]context.CancelFunc{}
	}
	ctx, cancel := context.WithTimeout(a.ctx, 90*time.Second)
	a.probing[key] = cancel
	a.wg.Add(1)
	a.mu.Unlock()
	defer func() {
		cancel()
		a.mu.Lock()
		delete(a.probing, key)
		a.mu.Unlock()
		a.wg.Done()
	}()
	return do(ctx)
}

func (a *App) PluginPage(provider string, full bool, query string, offset int, refresh bool) (pluginPage, error) {
	var page pluginPage
	if offset < 0 || len(query) > 512 {
		return page, errors.New("검색어나 페이지를 확인하세요")
	}
	err := a.pluginOperation(func(ctx context.Context) error {
		if err := a.plugins.load(ctx, a.dir, provider, full, refresh); err != nil {
			return err
		}
		page = a.plugins.page(full, query, offset)
		if providers[provider].chrome == "devtools" {
			_, page.Connector = connectorPath(a.dir)
			page.Package = chromePackage
		}
		return nil
	})
	return page, err
}

func (a *App) confirmPlugin(provider, id, action string) (bool, error) {
	if !a.beginPicker() {
		return false, pickerBusy
	}
	defer a.pickerMu.Unlock()
	label := pluginActions[action]
	scope := "CLI 사용자 설정이 바뀌며 다른 프로젝트에도 적용됩니다. 플러그인에는 실행 코드와 외부 서비스가 포함될 수 있습니다. 출처를 확인하세요."
	if action == "remove" {
		scope = "CLI 사용자 범위에서 삭제됩니다. 다른 프로젝트에서 이 플러그인을 사용할 수 없게 됩니다."
		if providers[provider].plugins == claudePlugins {
			scope += " Claude의 플러그인 데이터는 유지됩니다."
		}
	}
	if provider == "connector" {
		scope = "Baton 전용 Chrome 도구를 npm으로 관리합니다. 설치 시 npm 공식 레지스트리에서 코드를 내려받습니다. 기존 Chrome 프로필과 전역 설정은 변경하지 않습니다."
	}
	choice, err := runtime.MessageDialog(a.ctx, runtime.MessageDialogOptions{
		Type: runtime.WarningDialog, Title: "플러그인 " + label, Message: fmt.Sprintf("%s · %s\n\n%s", provider, id, scope),
		Buttons: []string{"취소", label}, DefaultButton: "취소", CancelButton: "취소",
	})
	if err != nil {
		return false, errors.New("변경 확인 창을 열 수 없습니다")
	}
	return choice == label, nil
}

// The renderer can request only a catalog ID and a known verb. Re-read the
// CLI's current inventory before applying a confirmed action.
func (a *App) ChangePlugin(provider, id, action string) (bool, error) {
	if pluginActions[action] == "" || !pluginID.MatchString(id) {
		return false, errors.New("잘못된 플러그인 또는 작업입니다")
	}
	if provider == "connector" {
		if id != chromePackage || (action != "install" && action != "remove") {
			return false, errors.New("지원하지 않는 Chrome 도구입니다")
		}
	} else if providers[provider].plugins == nil {
		return false, errors.New("지원하지 않는 CLI입니다")
	}
	ok, err := a.confirmPlugin(provider, id, action)
	if !ok || err != nil {
		return false, err
	}
	err = a.pluginOperation(func(ctx context.Context) error {
		if provider == "connector" {
			_, scope := connectorPath(a.dir)
			if action == "install" && scope != "" || action == "remove" && scope != "baton" {
				return errors.New("Chrome 도구 상태가 변경되었습니다. 새로고침하세요.")
			}
			return connectorAction(ctx, a.dir, action)
		}
		if err := a.plugins.load(ctx, a.dir, provider, action == "install", true); err != nil {
			return err
		}
		for _, item := range a.plugins.items {
			if item.ID != id {
				continue
			}
			args, err := pluginArgs(provider, item, action)
			if err != nil {
				return err
			}
			a.plugins = pluginStore{}
			_, err = pluginCommand(ctx, a.dir, provider, args, false)
			return err
		}
		return errors.New("목록에서 플러그인을 찾지 못했습니다. 새로고침하세요.")
	})
	return err == nil, err
}
