//go:build !cli

package main

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"sync"
)

type menuTask struct {
	Project  string
	Thread   string
	Label    string
	Stage    string
	Status   string
	Active   int
	Children int
}
type menuView struct {
	Title   string
	Summary string
	Tasks   []menuTask
}

func (a *App) menu() menuView {
	a.mu.Lock()
	defer a.mu.Unlock()
	view := menuView{Tasks: []menuTask{}}
	for id, j := range a.jobs {
		row := menuTask{Project: j.project.ID, Thread: id, Label: clip(j.project.Name, 28), Status: j.t.Status, Stage: j.stage}
		if row.Stage == "" {
			row.Stage = "시작 중"
		}
		if j.answering {
			row.Stage = "질문"
		}
		var parent string
		for _, activity := range j.t.Activities {
			if activity.Parent == "" {
				if activity.Status == "running" {
					parent = activity.ID
				}
			} else if parent != "" && activity.Parent == parent {
				row.Children++
				if activity.Status == "running" {
					row.Active++
				}
			}
		}
		view.Tasks = append(view.Tasks, row)
	}
	sort.Slice(view.Tasks, func(i, k int) bool {
		left, right := view.Tasks[i], view.Tasks[k]
		if left.Label != right.Label {
			return left.Label < right.Label
		}
		return left.Thread < right.Thread
	})
	var stages []string
	var running, paused, agents int
	for _, r := range view.Tasks {
		switch r.Status {
		case "paused":
			paused++
		case "running":
			running++
			agents += r.Active
			if len(stages) < 2 {
				stages = append(stages, clip(r.Stage, 5))
			}
		}
	}
	view.Summary = fmt.Sprintf("실행 %d  ·  대기 %d  ·  서브에이전트 %d", running, paused, agents)
	if running > 0 {
		view.Title = fmt.Sprintf("%d %s", running, strings.Join(stages, "·"))
		if running > 2 {
			view.Title = fmt.Sprintf("%d 실행", running)
		}
		if agents > 0 {
			view.Title += fmt.Sprintf(" ↳%d", agents)
		}
	}
	if paused > 0 {
		view.Title += fmt.Sprintf(" Ⅱ%d", paused)
	}
	view.Title = strings.TrimSpace(view.Title)
	return view
}

// Serialize competing worker updates and only cross into AppKit when the visible menu changes.
func (a *App) menuPublisher(send func(string)) func() {
	var mu sync.Mutex
	var last string
	return func() {
		mu.Lock()
		defer mu.Unlock()
		data, err := json.Marshal(a.menu())
		if err != nil {
			return
		}
		next := string(data)
		if next != last {
			last = next
			send(next)
		}
	}
}
