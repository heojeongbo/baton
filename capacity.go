package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"math"
	"os/exec"
	"slices"
	"strings"
	"time"
)

// Only descriptors cross the UI boundary. Executable paths, flags and decoders
// stay in the registered adapter, outside the user-editable workflow.
type providerInfo struct {
	Interactive bool             `json:"interactive,omitempty"`
	Chrome      string           `json:"chrome,omitempty"`
	Plugins     bool             `json:"plugins,omitempty"`
	Modes       permissionPolicy `json:"modes"`
	StatusLine  bool             `json:"statusLine,omitempty"`
	Name        string           `json:"name"`
	Levels      []string         `json:"levels"`
	Models      []string         `json:"models,omitempty"`
}
type modelChoice struct {
	ID      string   `json:"id"`
	Default bool     `json:"default,omitempty"`
	Levels  []string `json:"levels,omitempty"`
}
type limitWindow struct {
	Scope     string  `json:"scope"`
	Label     string  `json:"label"`
	Remaining float64 `json:"remaining"`
	Reset     int64   `json:"reset"`
	Observed  int64   `json:"observed"`
	Source    string  `json:"source"`
}
type providerStatus struct {
	Reason  string        `json:"reason,omitempty"`
	Windows []limitWindow `json:"windows,omitempty"`
	Models  []modelChoice `json:"models,omitempty"`
	Note    string        `json:"note,omitempty"`
}

func providerCatalog() map[string]providerInfo {
	result := make(map[string]providerInfo, len(providers))
	for key, p := range providers {
		result[key] = providerInfo{Interactive: p.interactive, Chrome: p.chrome, Plugins: p.plugins != nil, Modes: p.permissionPolicy, Name: p.name, StatusLine: p.statusLine, Levels: p.levels, Models: p.models}
	}
	return result
}
func window(scope, label, source string, used float64, reset, observed int64) (limitWindow, bool) {
	if math.IsNaN(used) || used < 0 || used > 100 || reset < 0 || reset > 253402300799 || observed <= 0 || reset > 0 && reset <= observed {
		return limitWindow{}, false
	}
	return limitWindow{Scope: scope, Label: label, Source: source, Remaining: 100 - used, Reset: reset, Observed: observed}, true
}

func inspectProvider(ctx context.Context, base, id string, adapter provider) providerStatus {
	if _, err := exec.LookPath(id); err != nil {
		return providerStatus{Reason: "missing_cli", Note: "CLI not found. Check installation and PATH."}
	}
	if adapter.inspect == nil {
		return providerStatus{Reason: "unsupported", Note: "This provider does not expose remaining limits."}
	}
	return adapter.inspect(ctx, base)
}

// ProviderStatus is independent of Snapshot. A slow account lookup does not
// take the job lock, serialize conversations, or delay other providers.
func (a *App) ProviderStatus(id string) (providerStatus, error) {
	adapter, ok := providers[id]
	if !ok {
		return providerStatus{}, errors.New("Unknown provider")
	}
	a.mu.Lock()
	if a.closing || a.probing[id] != nil {
		a.mu.Unlock()
		return providerStatus{}, errors.New("A lookup is already running or Baton is closing.")
	}
	if a.probing == nil {
		a.probing = map[string]context.CancelFunc{}
	}
	ctx, cancel := context.WithTimeout(a.ctx, 9*time.Second)
	a.probing[id] = cancel
	a.wg.Add(1)
	a.mu.Unlock()
	defer func() {
		cancel()
		a.mu.Lock()
		delete(a.probing, id)
		a.mu.Unlock()
		a.wg.Done()
	}()
	return inspectProvider(ctx, a.dir, id, adapter), nil
}

func printProviders(ctx context.Context, dir string, models bool, out io.Writer) {
	ids := make([]string, 0, len(providers))
	for id := range providers {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	for _, id := range ids {
		p := providers[id]
		fmt.Fprintln(out, p.name)
		child, cancel := context.WithTimeout(ctx, 9*time.Second)
		status := inspectProvider(child, dir, id, p)
		cancel()
		if models {
			if len(status.Models) == 0 {
				for _, model := range p.models {
					status.Models = append(status.Models, modelChoice{ID: model})
				}
			}
			for _, m := range status.Models {
				levels := m.Levels
				if len(levels) == 0 {
					levels = p.levels
				}
				tag := ""
				if m.Default {
					tag = " (default)"
				}
				fmt.Fprintf(out, "  %s%s · %s\n", m.ID, tag, strings.Join(levels, ", "))
			}
			if len(status.Models) > 0 {
				continue
			}
		}
		for _, w := range status.Windows {
			reset := "reset time unavailable"
			if w.Reset > 0 {
				reset = time.Unix(w.Reset, 0).Local().Format("01/02 15:04 MST") + " reset"
			}
			fmt.Fprintf(out, "  %s · %s · %.1f%% left · %s · checked %s\n", w.Scope, w.Label, w.Remaining, reset, time.Unix(w.Observed, 0).Local().Format("15:04"))
		}
		if status.Note != "" {
			fmt.Fprintln(out, "  "+status.Note)
		}
	}
}
