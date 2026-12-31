//go:build !cli

package main

import (
	"strings"
	"testing"
)

func TestMenuTracksActiveWorkers(t *testing.T) {
	t.Parallel()
	a := &App{jobs: map[string]*job{
		"a": {stage: "리뷰", project: Project{Name: "Example"}, t: &Thread{Status: "running", Activities: []*Activity{{ID: "rev", Status: "running"}, {Parent: "rev", Status: "completed"}, {Parent: "rev", Status: "running"}}}},
		"b": {stage: "구현", t: &Thread{Status: "paused"}},
	}}
	view := a.menu()
	if !strings.Contains(view.Title, "리뷰 ↳1 Ⅱ1") || view.Tasks[1].Active != 1 || view.Tasks[1].Children != 2 {
		t.Fatalf("menu %+v", view)
	}
	count := 0
	publish := a.menuPublisher(func(string) { count++ })
	publish()
	publish()
	delete(a.jobs, "a")
	publish()
	if count != 2 {
		t.Fatalf("redundant publications %d", count)
	}
}

func TestMenuShowsInteractiveAgents(t *testing.T) {
	t.Parallel()
	a := &App{state: State{Projects: []Project{{ID: "p", Name: "Example"}}},
		terminals: terminalHub{
			{ready: true, info: terminalInfo{Project: "p", ID: "first", Kind: "codex"}},
			{ready: true, info: terminalInfo{Project: "p", ID: "other", Kind: "shell"}},
			{ready: true, info: terminalInfo{Project: "p", ID: "done", Kind: "claude", Exited: true}},
		}}
	view := a.menu()
	if !strings.Contains(view.Summary, "터미널 2 (에이전트 1)") || len(view.Tasks) != 2 || view.Tasks[0].Thread != "terminal/first" || view.Tasks[0].Stage != "Codex" {
		t.Fatalf("incorrect terminal summary %+v", view)
	}
}
