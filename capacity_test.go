package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestCodexScopes(t *testing.T) {
	t.Parallel()
	var account codexAccount
	err := json.Unmarshal([]byte(`{"rateLimits":{"limitId":"codex","primary":{"usedPercent":99}},"rateLimitsByLimitId":{
 "codex":{"primary":{"usedPercent":0,"windowDurationMins":300},"secondary":{"usedPercent":100,"windowDurationMins":10080}},
 "extra":{"primary":{"usedPercent":35.7,"windowDurationMins":1440,"resetsAt":500}},
 "missing":{"primary":{"windowDurationMins":1440},"secondary":{"usedPercent":-1}},
 "stale":{"primary":{"usedPercent":10,"resetsAt":10}}}}`), &account)
	if err != nil {
		t.Fatal(err)
	}
	got := account.windows(100)
	if len(got) != 3 || got[0].Remaining != 100 || got[1].Remaining != 0 || got[2].Scope != "extra" || got[2].Remaining != 64.3 {
		t.Fatalf("unexpected limits: %+v", got)
	}
}
func TestClaudeEventFiltering(t *testing.T) {
	t.Parallel()
	var got []limitWindow
	for _, raw := range []string{
		`{"type":"assistant","message":{"content":"rate_limit_event"}}`,
		`{"type":"rate_limit_event","rate_limit_info":{"rateLimitType":"five_hour"}}`,
		`{"type":"rate_limit_event","rate_limit_info":{"utilization":63}}`,
		`{"type":"rate_limit_event","rate_limit_info":{"rateLimitType":"seven_day_opus","utilization":0.25}}`,
	} {
		observeClaude([]byte(raw), func(w limitWindow) { got = append(got, w) })
	}
	if len(got) != 1 || got[0].Remaining != 75 || got[0].Scope != "Opus" {
		t.Fatalf("unexpected event %+v", got)
	}
}

func TestStatusLineMinimizesDataAndExpires(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	var out bytes.Buffer
	if s := inspectClaude(t.Context(), dir); s.Reason != "awaiting_report" || len(s.Windows) != 0 {
		t.Fatalf("missing report: %+v", s)
	}
	err := importStatusLine(dir, strings.NewReader(`{"transcript_path":"private-value","rate_limits":{"five_hour":{"used_percentage":15},"seven_day":{"used_percentage":109},"other":{"used_percentage":91}}}`), &out)
	if err != nil {
		t.Fatal(err)
	}
	s := inspectClaude(t.Context(), dir)
	if len(s.Windows) != 1 || s.Windows[0].Remaining != 85 || !strings.Contains(out.String(), "85.0%") {
		t.Fatalf("status line: %+v %s", s, out.String())
	}
	files, err := filepath.Glob(filepath.Join(dir, "limits", "claude", "*.json"))
	if err != nil || len(files) != 1 {
		t.Fatal(files, err)
	}
	data, err := os.ReadFile(files[0])
	if err != nil || bytes.Contains(data, []byte("private-value")) {
		t.Fatal("unexpected persisted payload")
	}
	info, err := os.Stat(files[0])
	if err != nil || info.Mode().Perm()&0077 != 0 {
		t.Fatal("unsafe permissions")
	}
	w := s.Windows[0]
	w.Observed = time.Now().Add(-16 * time.Minute).Unix()
	if err := saveWindow(dir, "claude", w); err != nil {
		t.Fatal(err)
	}
	if got := inspectClaude(t.Context(), dir); len(got.Windows) != 0 || got.Reason != "expired" {
		t.Fatalf("expired reading: %+v", got)
	}
}

func TestUsageRequiresBothCounts(t *testing.T) {
	t.Parallel()
	var reports []Usage
	for _, raw := range []string{
		`{"type":"result","usage":{"input_tokens":7}}`,
		`{"type":"turn.completed","usage":{"input_tokens":-1,"output_tokens":2}}`,
		`{"type":"result","usage":{"input_tokens":0,"output_tokens":0},"modelUsage":{"test-v1":{}}}`,
	} {
		event([]byte(raw), func(u Usage) { reports = append(reports, u) })
	}
	if len(reports) != 1 || reports[0].Model != "test-v1" {
		t.Fatal(reports)
	}
}

func TestProviderCatalogMatchesValidation(t *testing.T) {
	t.Parallel()
	catalog := providerCatalog()
	for key, provider := range providers {
		if catalog[key].Name == "" || len(catalog[key].Levels) != len(provider.levels) {
			t.Fatalf("missing descriptor %s", key)
		}
	}
	a, _ := testApp(t, nil)
	if _, err := a.ProviderStatus("other"); err == nil {
		t.Fatal("accepted unknown executable")
	}
}
