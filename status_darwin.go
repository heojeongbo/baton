//go:build darwin && !cli

package main

/*
#cgo CFLAGS: -fblocks -fobjc-arc
#cgo LDFLAGS: -framework Cocoa -framework UserNotifications
#include <stdlib.h>
void batonRender(const char *);
void batonAlert(const char *,const char *,const char *);
*/
import "C"

import (
	"github.com/wailsapp/wails/v2/pkg/runtime"
	"sync/atomic"
	"unsafe"
)

var desktopApp atomic.Pointer[App]

func installDesktop(a *App) {
	desktopApp.Store(a)
	publish := a.menuPublisher(func(s string) {
		data := C.CString(s)
		defer C.free(unsafe.Pointer(data))
		C.batonRender(data)
	})
	a.terminalsChanged = func() { publish(); runtime.EventsEmit(a.ctx, "baton:terminals") }
	a.limitsChanged = func(id string) { runtime.EventsEmit(a.ctx, "baton:limits", id) }
	a.notify = func() { publish(); runtime.EventsEmit(a.ctx, "baton:changed") }
	a.alert = func(project, thread, status string) {
		p, t, s := C.CString(project), C.CString(thread), C.CString(status)
		defer C.free(unsafe.Pointer(p))
		defer C.free(unsafe.Pointer(t))
		defer C.free(unsafe.Pointer(s))
		C.batonAlert(p, t, s)
	}
	publish()
}

//export batonNavigate
func batonNavigate(project, thread *C.char) {
	if a := desktopApp.Load(); a != nil {
		p, t := C.GoString(project), C.GoString(thread)
		go runtime.EventsEmit(a.ctx, "baton:open", p, t)
	}
}
