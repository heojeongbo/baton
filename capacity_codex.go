package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"slices"
	"sort"
	"syscall"
	"time"
)

type codexWindow struct {
	Used    *float64 `json:"usedPercent"`
	Minutes int      `json:"windowDurationMins"`
	Reset   int64    `json:"resetsAt"`
}
type codexLimits struct {
	ID        string       `json:"limitId"`
	Primary   *codexWindow `json:"primary"`
	Secondary *codexWindow `json:"secondary"`
}
type codexAccount struct {
	Legacy codexLimits            `json:"rateLimits"`
	Groups map[string]codexLimits `json:"rateLimitsByLimitId"`
}

func period(minutes int) string {
	switch {
	case minutes <= 0 || minutes > 525600:
		return "period unavailable"
	case minutes%1440 == 0:
		return fmt.Sprintf("%d days", minutes/1440)
	case minutes%60 == 0:
		return fmt.Sprintf("%d hours", minutes/60)
	default:
		return fmt.Sprintf("%d min", minutes)
	}
}
func (a codexAccount) windows(now int64) []limitWindow {
	if a.Groups == nil {
		a.Groups = map[string]codexLimits{}
	}
	legacy := a.Legacy.ID
	if legacy == "" {
		legacy = "codex"
	}
	if _, ok := a.Groups[legacy]; !ok {
		a.Groups[legacy] = a.Legacy
	}
	keys := make([]string, 0, len(a.Groups))
	for key := range a.Groups {
		if modelID.MatchString(key) {
			keys = append(keys, key)
		}
	}
	sort.Strings(keys)
	var windows []limitWindow
	for _, key := range keys {
		scope := key
		if scope == "codex" {
			scope = "Shared"
		}
		group := a.Groups[key]
		for _, w := range []*codexWindow{group.Primary, group.Secondary} {
			if w == nil || w.Used == nil {
				continue
			}
			if q, ok := window(scope, period(w.Minutes), "Codex CLI", *w.Used, w.Reset, now); ok {
				windows = append(windows, q)
			}
		}
	}
	return windows
}

type codexCatalog struct {
	Data []struct {
		Model   string `json:"model"`
		Default bool   `json:"isDefault"`
		Hidden  bool   `json:"hidden"`
		Efforts []struct {
			Level string `json:"reasoningEffort"`
		} `json:"supportedReasoningEfforts"`
	} `json:"data"`
}

func (c codexCatalog) choices() []modelChoice {
	var choices []modelChoice
	for _, m := range c.Data {
		if m.Hidden || !modelID.MatchString(m.Model) {
			continue
		}
		item := modelChoice{ID: m.Model, Default: m.Default}
		for _, e := range m.Efforts {
			if slices.Contains(codexLevels, e.Level) {
				item.Levels = append(item.Levels, e.Level)
			}
		}
		choices = append(choices, item)
		if len(choices) == 100 {
			break
		}
	}
	return choices
}

// A private stdio server reads account metadata using the CLI's own login.
// No conversation, inference request or credentials cross this interface.
func inspectCodex(ctx context.Context, _ string) providerStatus {
	unavailable := providerStatus{Reason: "unavailable", Note: "Limits unavailable. Check sign-in and /status in Codex."}
	dir, err := os.MkdirTemp("", "baton-usage-*")
	if err != nil {
		return unavailable
	}
	defer os.RemoveAll(dir)
	cmd := exec.CommandContext(ctx, "codex", "app-server", "--listen", "stdio://")
	cmd.Dir = dir
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return unavailable
	}
	defer stdin.Close()
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return unavailable
	}
	defer stdout.Close()
	if err := cmd.Start(); err != nil {
		return unavailable
	}
	// Close the private session even when the installed version speaks an
	// incompatible protocol. CommandContext also interrupts a blocked read.
	defer func() { _ = cmd.Cancel(); _ = cmd.Wait() }()
	scan := bufio.NewScanner(stdout)
	scan.Buffer(make([]byte, 32768), 2<<20)
	enc := json.NewEncoder(stdin)
	rpc := func(id int, method string, params any, out any) error {
		if err := enc.Encode(map[string]any{"id": id, "method": method, "params": params}); err != nil {
			return err
		}
		for scan.Scan() {
			var reply struct {
				ID     int             `json:"id"`
				Result json.RawMessage `json:"result"`
			}
			if json.Unmarshal(scan.Bytes(), &reply) != nil || reply.ID != id {
				continue
			}
			return json.Unmarshal(reply.Result, out)
		}
		return errors.New("No response from Codex")
	}
	if rpc(1, "initialize", map[string]any{"clientInfo": map[string]string{"name": "baton", "title": "Baton", "version": "0.2.0"}}, &struct{}{}) != nil {
		return unavailable
	}
	if enc.Encode(map[string]string{"method": "initialized"}) != nil {
		return unavailable
	}
	var account codexAccount
	result := unavailable
	if rpc(2, "account/rateLimits/read", map[string]any{}, &account) == nil {
		result.Windows = account.windows(time.Now().Unix())
		if len(result.Windows) > 0 {
			result.Note, result.Reason = "", ""
		}
	}
	var catalog codexCatalog
	if rpc(3, "model/list", map[string]int{"limit": 100}, &catalog) == nil {
		result.Models = catalog.choices()
	}
	return result
}
