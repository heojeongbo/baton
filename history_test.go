package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestHistoryMigrationSearchAndRemoval(t *testing.T) {
	t.Parallel()
	seed := historyFixture(2, 120)
	seed.Threads[0].Messages[8].Text = "older needle"
	seed.Threads[1].Messages[119].Text = "private inactive message"
	dir := t.TempDir()
	raw, err := json.Marshal(seed)
	if err != nil {
		t.Fatal(err)
	}
	if err := atomicWrite(filepath.Join(dir, "state.json"), raw); err != nil {
		t.Fatal(err)
	}
	a, err := newApp(dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, th := range a.state.Threads {
		if !th.Saved || th.Messages != nil || th.Activities != nil {
			t.Fatalf("retained cold thread %s", th.ID)
		}
	}
	reopened, err := newApp(dir)
	if err != nil {
		t.Fatal(err)
	}
	view, err := reopened.Snapshot("t0")
	if err != nil || strings.Contains(view, "private inactive") || strings.Contains(view, "older needle") {
		t.Fatalf("invalid view: %v", err)
	}
	th := waitThread(t, reopened, "t0", "completed")
	history := th.Messages
	for start := th.Older; start > 0; start -= pageSize {
		page, err := reopened.Previous("t0", start)
		if err != nil {
			t.Fatal(err)
		}
		history = append(page, history...)
	}
	if !slices.Equal(history, seed.Threads[0].Messages) {
		t.Fatal("history changed across pagination")
	}
	matches, err := reopened.Search("NEEDLE")
	if err != nil || !slices.Equal(matches, []SearchHit{{ID: "t0", Index: 8}}) {
		t.Fatalf("search %v %v", matches, err)
	}
	if _, err := reopened.Previous("../t0", pageSize); err == nil {
		t.Fatal("invalid identifier")
	}
	if _, err := reopened.Previous("t0", th.Older+pageSize); err == nil {
		t.Fatal("invalid offset")
	}
	target := reopened.historyPath("t0", "recent")
	if info, err := os.Stat(target); err != nil || info.Mode().Perm() != 0600 {
		t.Fatalf("private mode: %v", err)
	}
	if err := reopened.RemoveProject("p"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(target); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("removed project kept history: %v", err)
	}
}

func TestSearchNewestPositionAcrossArchive(t *testing.T) {
	t.Parallel()
	a := &App{dir: t.TempDir(), state: historyFixture(2, 3*pageSize), notify: func() {}}
	for _, i := range []int{0, pageSize, 2*pageSize - 1} {
		a.state.Threads[0].Messages[i].Text = "Repeated term"
	}
	a.state.Threads[1].Messages[2*pageSize].Text = "repeated TERM"
	want := []SearchHit{{"t0", 2*pageSize - 1}, {"t1", 2 * pageSize}}
	for _, archived := range []bool{false, true} {
		if archived {
			if err := a.archive(); err != nil {
				t.Fatal(err)
			}
		}
		got, err := a.Search("  repeated term ")
		if err != nil || !slices.Equal(got, want) {
			t.Fatalf("archived=%v: got %v, %v", archived, got, err)
		}
		empty, err := a.Search(" \n ")
		if err != nil || len(empty) != 0 {
			t.Fatalf("empty query: %v, %v", empty, err)
		}
	}
}

func TestHistoryFailureKeepsOriginal(t *testing.T) {
	t.Parallel()
	a := &App{dir: t.TempDir(), state: historyFixture(1, 2*pageSize), notify: func() {}}
	if err := os.WriteFile(filepath.Join(a.dir, "history"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	if err := a.save(); err == nil || a.state.Warning == "" {
		t.Fatal("lost persistence error")
	}
	if len(a.state.Threads[0].Messages) != 2*pageSize {
		t.Fatal("lost unsaved data")
	}
}
