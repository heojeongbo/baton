package main

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDefaultsAndRulesSnapshot(t *testing.T) {
	t.Parallel()
	var dir string
	calls := make(chan string, 10)
	a, first := testApp(t, func(ctx context.Context, r request, _ func(string)) (report, error) {
		if !strings.Contains(r.Prompt, "BranchGuide") || !strings.Contains(r.Prompt, "## Commits") || strings.Contains(r.Prompt, "fakevalue") {
			t.Error("expected combined redacted Markdown")
		}
		if strings.Contains(r.Prompt, `"role":"planner"`) {
			if err := os.WriteFile(filepath.Join(dir, "rules.md"), []byte("Updated"), 0600); err != nil {
				t.Error(err)
			}
		}
		calls <- r.Agent.Provider
		r.Usage(Usage{Input: 12, Output: 9})
		return report{"ok", "done"}, nil
	})
	custom := strings.Replace(defaults, `rules_file: ""`, "rules_file: rules.md", 1)
	if err := a.SaveDefault(custom); err != nil {
		t.Fatal(err)
	}
	old, err := a.Settings(first)
	if err != nil || old.Raw != defaults {
		t.Fatal("default changed existing project")
	}
	id, err := a.addProject(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	p, _ := a.project(id)
	dir = p.Path
	if _, err := a.Start(id, "", "build", "test"); err == nil {
		t.Fatal("missing Markdown must block start")
	}
	if err := os.WriteFile(filepath.Join(dir, "rules.md"), []byte("## BranchGuide\npassword=fakevalue"), 0600); err != nil {
		t.Fatal(err)
	}
	if val, err := a.PreviewGitRules(id, custom); err != nil || !strings.Contains(val, "BranchGuide") {
		t.Fatalf("preview %q %v", val, err)
	}
	thread, err := a.Start(id, "", "build", "test")
	if err != nil {
		t.Fatal(err)
	}
	result := waitThread(t, a, thread, "completed")
	if len(calls) != 5 || len(result.Activities) != 5 || result.Activities[0].Usage.Input != 12 {
		t.Fatalf("unexpected calls %+v", result)
	}
}
func TestRulesPath(t *testing.T) {
	t.Parallel()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for _, value := range []string{"../rules.md", "/rules.md", ".git/rules.md", ".env/rules.md", "settings.yaml", "sub/../ok.md"} {
		if _, err := parseConfig(strings.Replace(defaults, `rules_file: ""`, "rules_file: "+value, 1)); err == nil {
			t.Errorf("accepted %s", value)
		}
	}
	file := filepath.Join(dir, "doc.md")
	if err := os.WriteFile(file, make([]byte, 65537), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("doc.md", filepath.Join(dir, "alias.md")); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"alias.md", "doc.md"} {
		if _, err := (GitRules{RulesFile: name}).markdown(dir); err == nil {
			t.Errorf("accepted %s", name)
		}
	}
}
func TestVerificationRepairsMissingFile(t *testing.T) {
	t.Parallel()
	a, id := testApp(t, func(ctx context.Context, r request, _ func(string)) (report, error) {
		if strings.Contains(r.Prompt, `"role":"fixer"`) {
			if !strings.Contains(r.Prompt, "result.go") {
				t.Error("failed check not included in repair")
			}
			if err := os.WriteFile(filepath.Join(r.Dir, "result.go"), []byte("package result"), 0600); err != nil {
				t.Error(err)
			}
		}
		return report{"ok", "success"}, nil
	})
	raw := strings.Replace(defaults, "agent: tester", "agent: tester\n        checks: {files_exist: [result.go]}", 1)
	if err := a.SaveConfig(id, raw); err != nil {
		t.Fatal(err)
	}
	tid, err := a.Start(id, "", "build", "fix missing output")
	if err != nil {
		t.Fatal(err)
	}
	thread := waitThread(t, a, tid, "completed")
	if len(thread.Activities) != 9 || thread.Activities[4].Status != "blocked" || thread.Activities[5].Agent != "fixer" {
		t.Fatal("failed verification did not trigger repair")
	}
	if _, err := parseConfig(strings.Replace(raw, "[result.go]", "[../secrets]", 1)); err == nil {
		t.Fatal("unsafe check path")
	}
}
func TestLocks(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	lock, err := lease(root, "project", false)
	if err != nil {
		t.Fatal(err)
	}
	if f, err := lease(root, "Project", true); err == nil {
		f.Close()
		t.Fatal("write during read")
	}
	if err := lock.Close(); err != nil {
		t.Fatal(err)
	}
	w, err := lease(root, "project", true)
	if err != nil {
		t.Fatal(err)
	}
	w.Close()
}
func TestTokenReporting(t *testing.T) {
	t.Parallel()
	var seen []Usage
	for _, name := range []string{"turn.completed", "result", "assistant"} {
		event([]byte(`{"type":"`+name+`","usage":{"input_tokens":45,"output_tokens":5,"cached_input_tokens":3}}`), func(u Usage) { seen = append(seen, u) })
	}
	if len(seen) != 2 || seen[0].Input != 45 || seen[1].Output != 5 {
		t.Fatal(seen)
	}
}
