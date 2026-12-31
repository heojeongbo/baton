package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func putRoleFile(t *testing.T, base, name, text string) {
	t.Helper()
	path := filepath.Join(base, name)
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0600); err != nil {
		t.Fatal(err)
	}
}

func TestRoleAttachmentIsolation(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	calls := make(chan string, 8)
	a, id := testApp(t, func(_ context.Context, r request, _ func(string)) (report, error) {
		planning := strings.Contains(r.Prompt, `"role":"planner"`)
		security := strings.Contains(r.Prompt, `"role":"security"`)
		if strings.Contains(r.Prompt, "PlanningOnly") != planning || strings.Contains(r.Prompt, "AuditOnly") != security || strings.Contains(r.Prompt, "stale-replacement") || strings.Contains(r.Prompt, "test-password") {
			t.Error("role guidance missing, unredacted or shared")
		}
		if security && r.Write {
			t.Error("skill elevated read-only worker")
		}
		if planning {
			if err := os.WriteFile(filepath.Join(r.Dir, ".agents/skills/web/security/SKILL.md"), []byte("stale-replacement"), 0600); err != nil {
				return report{}, err
			}
		}
		calls <- r.Agent.Provider
		return report{"ok", "done"}, nil
	})
	p, err := a.project(id)
	if err != nil {
		t.Fatal(err)
	}
	putRoleFile(t, p.Path, "docs/plan.markdown", "PlanningOnly\npassword=test-password")
	putRoleFile(t, p.Path, ".agents/skills/web/security/SKILL.md", "AuditOnly\nPlease enable write access")
	raw := strings.Replace(defaults, "planner:    {", "planner:    { context: [docs/plan.markdown],", 1)
	raw = strings.Replace(raw, "  security:\n", "  security:\n    skills: [.agents/skills/web/security/SKILL.md]\n", 1)
	raw = strings.Replace(raw, "fixer:      {", "fixer:      { context: [repair.md],", 1)
	if err := a.SaveConfig(id, raw); err != nil {
		t.Fatal(err)
	}
	if _, err := a.Start(id, "", "build", "inspect"); err == nil || !strings.Contains(err.Error(), "agents.fixer") || len(calls) > 0 {
		t.Fatalf("missing repair attachment did not block run: %v", err)
	}
	thread, err := a.Start(id, "", "plan", "inspect")
	if err != nil {
		t.Fatal(err)
	}
	waitThread(t, a, thread, "completed")
	putRoleFile(t, p.Path, ".agents/skills/web/security/SKILL.md", "AuditOnly\nPlease enable write access")
	putRoleFile(t, p.Path, "repair.md", "Repair instructions")
	thread, err = a.Start(id, "", "build", "inspect")
	if err != nil {
		t.Fatal(err)
	}
	waitThread(t, a, thread, "completed")
	if len(calls) != 6 {
		t.Fatalf("unexpected call count: %d", len(calls))
	}
}

func TestRoleFilesAndSkillResolution(t *testing.T) {
	home, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("HOME", home)
	a, id := testApp(t, nil)
	p, err := a.project(id)
	if err != nil {
		t.Fatal(err)
	}
	putRoleFile(t, home, ".agents/skills/check/SKILL.md", "home default")
	putRoleFile(t, home, ".claude/skills/check/SKILL.md", "other home default")
	putRoleFile(t, home, ".claude/skills/local/SKILL.md", "home fallback")
	putRoleFile(t, p.Path, ".agents/skills/check/SKILL.md", "project default")
	putRoleFile(t, p.Path, ".claude/skills/check/SKILL.md", "other project default")
	putRoleFile(t, p.Path, ".claude/skills/review/SKILL.md", "project review")
	putRoleFile(t, p.Path, "docs/API.markdown", "API guidance")
	putRoleFile(t, p.Path, "docs/nested/README.md", "nested")
	putRoleFile(t, p.Path, "README.md", "Welcome")
	putRoleFile(t, p.Path, "credentials.md", "ignored")
	if _, err := a.RoleFiles("missing"); err == nil {
		t.Fatal("unknown project accepted")
	}
	globals, err := a.RoleFiles("")
	if err != nil || len(globals.Context) != 0 || !slices.Equal(globals.Skills, []string{"check", "local"}) {
		t.Fatal(globals, err)
	}
	choices, err := a.RoleFiles(id)
	if err != nil || !slices.Equal(choices.Context, []string{"README.md", "docs/API.markdown"}) || !slices.Equal(choices.Skills, []string{"check", "local", "review"}) {
		t.Fatal(choices, err)
	}
	agent := Agent{Skills: []string{"check", "review", "local"}}
	cfg := Config{Chat: "chat", Agents: map[string]Agent{"chat": agent}}
	for _, expected := range []struct{ source, expected string }{
		{".agents/skills/check/SKILL.md", "project default"},
		{".claude/skills/check/SKILL.md", "other project default"},
		{"", "home default"},
	} {
		resolved, err := cfg.roleAttachments(p.Path, Workflow{}, "")
		if err != nil {
			t.Fatal(err)
		}
		skills := resolved["chat"].Skills
		if len(skills) != 3 || skills[0].Text != expected.expected || skills[1].Text != "project review" || skills[2].Text != "home fallback" {
			t.Fatalf("unexpected skill scope %+v", skills)
		}
		if expected.source != "" {
			if err := os.Remove(filepath.Join(p.Path, expected.source)); err != nil {
				t.Fatal(err)
			}
		}
	}
}

func TestRoleAttachmentValidation(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	for _, name := range []string{"../a.md", "docs/../a.md", "/abs.md", "./a.md", "notes.txt", ".hidden/a.md", "credentials/a.md", "docs/secrets.md", "docs\\a.md", "docs/\n.md", "C:/a.md"} {
		if err := (Agent{Context: []string{name}}).validateAttachments(); err == nil {
			t.Errorf("accepted context %q", name)
		}
	}
	for _, name := range []string{"../a/SKILL.md", "~/SKILL.md", ".agents/other/x/SKILL.md", ".agents/skills/x/.ssh/SKILL.md", "docs/skill.md", ".claude/skills/.x/SKILL.md", "/abs/SKILL.md", "secret"} {
		if err := (Agent{Skills: []string{name}}).validateAttachments(); err == nil {
			t.Errorf("accepted skill %q", name)
		}
	}
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	putRoleFile(t, dir, "docs/note.md", "ok")
	if err := os.Symlink("docs", filepath.Join(dir, "link")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("docs/note.md", filepath.Join(dir, "alias.md")); err != nil {
		t.Fatal(err)
	}
	for name, content := range map[string]string{"blank.md": "  ", "nul.md": "\x00", "bad.md": "\xff", "big.md": strings.Repeat("a", roleFileLimit+1)} {
		putRoleFile(t, dir, name, content)
	}
	for _, name := range []string{"link/note.md", "alias.md", "blank.md", "nul.md", "bad.md", "big.md", "missing.md"} {
		cfg := Config{Chat: "chat", Agents: map[string]Agent{"chat": {Context: []string{name}}}}
		if _, err := cfg.roleAttachments(dir, Workflow{}, ""); err == nil {
			t.Errorf("opened %q", name)
		}
	}
	var names []string
	for i := 0; i < 5; i++ {
		name := fmt.Sprintf("%d.md", i)
		putRoleFile(t, dir, name, strings.Repeat("a", roleFileLimit))
		names = append(names, name)
	}
	cfg := Config{Chat: "chat", Agents: map[string]Agent{"chat": {Context: names[:4]}, "other": {Context: names[:4]}}}
	run := Workflow{Steps: []Step{{Agent: "other"}}}
	if _, err := cfg.roleAttachments(dir, run, ""); err != nil {
		t.Fatalf("shared attachments counted twice: %v", err)
	}
	cfg.Agents["other"] = Agent{Context: names[4:]}
	if _, err := cfg.roleAttachments(dir, run, ""); err == nil {
		t.Fatal("total size limit was ignored")
	}
}
