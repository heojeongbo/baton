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
