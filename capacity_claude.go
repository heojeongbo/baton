package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// The input can include a working directory, transcript path and other personal
// metadata. Persist only normalized windows from known, fixed fields.
var claudePeriods = map[string][2]string{
	"five_hour":        {"Shared", "5 hours"},
	"seven_day":        {"Shared", "7 days"},
	"seven_day_opus":   {"Opus", "7 days"},
	"seven_day_sonnet": {"Sonnet", "7 days"},
	"unknown":          {"Shared", "Reported window"},
}

func observeClaude(line []byte, emit func(limitWindow)) {
	var e struct {
		Type string `json:"type"`
		Info struct {
			Kind  string   `json:"rateLimitType"`
			Used  *float64 `json:"utilization"`
			Reset int64    `json:"resetsAt"`
		} `json:"rate_limit_info"`
	}
	if !bytes.Contains(line, []byte(`"rate_limit_event"`)) || json.Unmarshal(line, &e) != nil || e.Type != "rate_limit_event" || e.Info.Used == nil {
		return
	}
	kind := e.Info.Kind
	if kind == "" {
		kind = "unknown"
	}
	if name, ok := claudePeriods[kind]; ok {
		if w, ok := window(name[0], name[1], "Claude Code event", 100*(*e.Info.Used), e.Info.Reset, time.Now().Unix()); ok {
			emit(w)
		}
	}
}
func saveWindow(base, id string, w limitWindow) error {
	if !identifier.MatchString(id) {
		return errors.New("invalid provider")
	}
	dir := filepath.Join(base, "limits", id)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return fmt.Errorf("create usage directory: %w", err)
	}
	data, err := json.Marshal(w)
	if err != nil {
		return fmt.Errorf("encode window: %w", err)
	}
	return atomicWrite(filepath.Join(dir, folderKey(w.Scope+"/"+w.Label)+".json"), data)
}

func inspectClaude(ctx context.Context, base string) providerStatus {
	var result providerStatus
	now := time.Now().Unix()
	stale := false
	for _, kind := range []string{"five_hour", "seven_day", "seven_day_opus", "seven_day_sonnet", "unknown"} {
		name := claudePeriods[kind]
		path := filepath.Join(base, "limits", "claude", folderKey(name[0]+"/"+name[1])+".json")
		info, err := os.Lstat(path)
		if err != nil || !info.Mode().IsRegular() || info.Size() > 2048 || ctx.Err() != nil {
			continue
		}
		data, err := os.ReadFile(path)
		var w limitWindow
		if err != nil || json.Unmarshal(data, &w) != nil || w.Scope != name[0] || w.Label != name[1] || w.Observed > now || w.Remaining < 0 || w.Remaining > 100 || (w.Source != "Claude Code event" && w.Source != "Claude status line") {
			continue
		}
		if w.Observed <= now-900 || w.Reset > 0 && w.Reset <= now {
			stale = true
			continue
		}
		result.Windows = append(result.Windows, w)
	}
	if len(result.Windows) == 0 {
		result.Reason = "awaiting_report"
		result.Note = "Waiting for a Claude Code limit report. Check /usage in Claude Code or connect the status line and send a message."
		if stale {
			result.Reason = "expired"
			result.Note = "Last reading expired. Check /usage in Claude Code or refresh its status line."
		}
	}
	return result
}

func importStatusLine(base string, in io.Reader, out io.Writer) error {
	var input struct {
		Rates map[string]struct {
			Used  *float64 `json:"used_percentage"`
			Reset int64    `json:"resets_at"`
		} `json:"rate_limits"`
	}
	if err := json.NewDecoder(io.LimitReader(in, 1<<20)).Decode(&input); err != nil {
		return errors.New("expected Claude Code status line JSON on stdin")
	}
	var summary []string
	for _, k := range []string{"five_hour", "seven_day", "seven_day_opus", "seven_day_sonnet"} {
		r := input.Rates[k]
		if r.Used == nil {
			continue
		}
		name := claudePeriods[k]
		if w, ok := window(name[0], name[1], "Claude status line", *r.Used, r.Reset, time.Now().Unix()); ok {
			if err := saveWindow(base, "claude", w); err != nil {
				return err
			}
			summary = append(summary, fmt.Sprintf("%s %s · %.1f%% left", w.Scope, w.Label, w.Remaining))
		}
	}
	if len(summary) == 0 {
		summary = append(summary, "Claude Code · no limit reported")
	}
	_, err := fmt.Fprintln(out, strings.Join(summary, " | "))
	return err
}
