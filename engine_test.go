package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func testApp(t *testing.T, run runner) (*App, string) {
	t.Helper()
	a, err := newApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	a.ctx = t.Context()
	a.execute = run
	t.Cleanup(a.shutdown)
	id, err := a.addProject(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return a, id
}

func waitThread(t *testing.T, a *App, id, status string) Thread {
	t.Helper()
	deadline := time.Now().Add(4 * time.Second)
	for {
		data, err := a.Snapshot(id)
		if err != nil {
			t.Fatal(err)
		}
		var state State
		if err := json.Unmarshal([]byte(data), &state); err != nil {
			t.Fatal(err)
		}
		for _, item := range state.Threads {
			if item.ID == id && item.Status == status {
				return *item
			}
		}
		if time.Now().After(deadline) {
			t.Fatalf("expected %s in %s", status, data)
		}
		time.Sleep(5 * time.Millisecond)
	}
}
func TestRepairLoop(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, verdict, status string
		repairs               int
	}{
		{"corrected", "once", "completed", 1},
		{"bounded", "fix", "blocked", 2},
		{"blocked", "blocked", "blocked", 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a, id := testApp(t, func(ctx context.Context, r request, emit func(string)) (report, error) {
				if strings.Contains(r.Prompt, `"role":"security"`) {
					if r.Write {
						return report{}, errors.New("assistant can write")
					}
					return report{"ok", "security report"}, nil
				}
				if strings.Contains(r.Prompt, `"stage":"review"`) {
					if !strings.Contains(r.Prompt, "security report") {
						return report{}, errors.New("assistant report missing")
					}
					if tc.verdict != "once" {
						return report{tc.verdict, "finding"}, nil
					}
					if !strings.Contains(r.Prompt, "fixed it") {
						return report{"fix", "finding"}, nil
					}
				}
				if strings.Contains(r.Prompt, `"stage":"fix"`) {
					return report{"ok", "fixed it"}, nil
				}
				return report{"ok", "done"}, nil
			})
			thread, err := a.Start(id, "", "build", "make it")
			if err != nil {
				t.Fatal(err)
			}
			th := waitThread(t, a, thread, tc.status)
			var stages []string
			for _, act := range th.Activities {
				if act.Parent == "" {
					stages = append(stages, act.Step)
				}
			}
			expected := []string{"plan", "implement", "review"}
			for range tc.repairs {
				expected = append(expected, "fix", "review")
			}
			if tc.status == "completed" {
				expected = append(expected, "verify")
			}
			if !slices.Equal(stages, expected) {
				t.Fatalf("steps %v, want %v", stages, expected)
			}
		})
	}
}

func TestIndependentRunsAndCancellation(t *testing.T) {
	t.Parallel()
	entered := make(chan string, 2)
	a, first := testApp(t, func(ctx context.Context, r request, progress func(string)) (report, error) {
		entered <- r.Dir
		<-ctx.Done()
		return report{}, ctx.Err()
	})
	other, err := a.addProject(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	one, err := a.Start(first, "", "build", "one")
	if err != nil {
		t.Fatal(err)
	}
	two, err := a.Start(other, "", "build", "two")
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		select {
		case <-entered:
		case <-time.After(3 * time.Second):
			t.Fatal("worker missing")
		}
	}
	if _, err := a.Start(first, "", "build", "collision"); err == nil {
		t.Fatal("accepted overlapping writer")
	}
	if err := a.RemoveProject(first); err == nil {
		t.Fatal("removed active project")
	}
	if err := a.Control(one, "stop", ""); err != nil {
		t.Fatal(err)
	}
	waitThread(t, a, one, "stopped")
	waitThread(t, a, two, "running")
	a.shutdown()
	waitThread(t, a, two, "stopped")
}

func TestApprovalAndQuestion(t *testing.T) {
	t.Parallel()
	a, id := testApp(t, func(ctx context.Context, r request, emit func(string)) (report, error) {
		if strings.Contains(r.Prompt, `"stage":"chat"`) && !r.Write {
			return report{"ok", "answer"}, nil
		}
		if !strings.Contains(r.Prompt, "extra guidance") {
			return report{}, errors.New("guidance missing")
		}
		return report{"ok", "checked"}, nil
	})
	raw := strings.Replace(defaults, "approval: false", "approval: true", 1)
	if err := a.SaveConfig(id, raw); err != nil {
		t.Fatal(err)
	}
	thread, err := a.Start(id, "", "build", "hello token=SECRET123")
	if err != nil {
		t.Fatal(err)
	}
	th := waitThread(t, a, thread, "paused")
	if len(th.Activities) != 0 {
		t.Fatal("ran before approval")
	}
	if err := a.Control(thread, "unpause", ""); err == nil {
		t.Fatal("cancelling a pause request bypassed required approval")
	}
	if err := a.Control(thread, "ask", "why"); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(4 * time.Second)
	for {
		th = waitThread(t, a, thread, "paused")
		if len(th.Messages) == 3 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("question not answered")
		}
	}
	if !strings.Contains(th.Reason, "계획") {
		t.Fatalf("lost approval reason: %q", th.Reason)
	}
	if err := a.Control(thread, "resume", "extra guidance"); err != nil {
		t.Fatal(err)
	}
	waitThread(t, a, thread, "completed")
	a.shutdown()
	data, err := os.ReadFile(filepath.Join(a.dir, "state.json"))
	if err != nil || strings.Contains(string(data), "SECRET123") {
		t.Fatalf("invalid history %v", err)
	}
	reloaded, err := newApp(a.dir)
	if err != nil {
		t.Fatal(err)
	}
	waitThread(t, reloaded, thread, "completed")
}

func TestQuestionAtFinalGateAndHistory(t *testing.T) {
	t.Parallel()
	arrived := make(chan struct{})
	release := make(chan struct{})
	a, pid := testApp(t, func(ctx context.Context, r request, _ func(string)) (report, error) {
		if r.Write {
			return report{}, errors.New("unexpected write permission")
		}
		if strings.Contains(r.Prompt, `"stage":"review"`) {
			close(arrived)
			select {
			case <-release:
				return report{"fix", "needs work"}, nil
			case <-ctx.Done():
				return report{}, ctx.Err()
			}
		}
		return report{"ok", "answered"}, nil
	})
	tid, err := a.Start(pid, "", "review", "review changes")
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-arrived:
	case <-time.After(3 * time.Second):
		t.Fatal("review did not start")
	}
	if err := a.Control(tid, "ask", "what happened?"); err != nil {
		t.Fatal(err)
	}
	close(release)
	th := waitThread(t, a, tid, "blocked")
	if th.Messages[len(th.Messages)-1].Text != "answered" {
		t.Fatal("unanswered question")
	}
	if _, err := a.Start(pid, tid, "chat", "another question"); err != nil {
		t.Fatal(err)
	}
	th = waitThread(t, a, tid, "completed")
	if th.Messages[2].Author == nil || th.Messages[2].Author.Agent != "reviewer" {
		t.Fatal("history lost the prior reviewer identity")
	}
}

func TestWorkerContextTracksRepairAndOwnership(t *testing.T) {
	t.Parallel()
	a, id := testApp(t, func(_ context.Context, r request, _ func(string)) (report, error) {
		var packet struct {
			Stage    string
			Role     string
			Workflow struct {
				ID, Worker, Owner string
				Stages            []string
				Repairs           int `json:"repairs_started"`
			}
			Previous *stepReceipt `json:"previous_step"`
		}
		if err := json.Unmarshal([]byte(strings.TrimPrefix(r.Prompt, rules)), &packet); err != nil {
			return report{}, err
		}
		flow := packet.Workflow
		if flow.ID != "build" || !slices.Equal(flow.Stages, []string{"plan", "implement", "review", "verify"}) {
			t.Error("missing workflow context")
		}
		if packet.Stage == "plan" && packet.Previous != nil {
			t.Error("unexpected prior verdict")
		}
		if packet.Role == "security" && (flow.Owner != "reviewer" || flow.Worker != "assistant" || r.Write) {
			t.Error("incorrect assistant context")
		}
		if packet.Role == "reviewer" {
			if flow.Worker != "owner" {
				t.Error("missing owner")
			}
			if flow.Repairs == 0 {
				return report{"fix", "Handle empty input"}, nil
			}
			if packet.Previous == nil || packet.Previous.ID != "fix" || packet.Previous.Verdict != "ok" {
				t.Error("missing repair result")
			}
		}
		if packet.Stage == "fix" && (flow.Repairs != 1 || packet.Previous == nil || packet.Previous.ID != "review" || packet.Previous.Verdict != "fix") {
			t.Error("missing failing step")
		}
		return report{"ok", "verified"}, nil
	})
	thread, err := a.Start(id, "", "build", "check")
	if err != nil {
		t.Fatal(err)
	}
	waitThread(t, a, thread, "completed")
}
