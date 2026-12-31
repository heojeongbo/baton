package main

import (
	"context"
	"strings"
	"testing"
)

func TestPermissionModes(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct{ provider, mode, flag string }{
		{"codex", "auto", "--approve-for-me"},
		{"codex", "yolo", "--dangerously-bypass-approvals-and-sandbox"},
		{"claude", "auto", "--permission-mode auto"},
		{"claude", "yolo", "--permission-mode bypassPermissions"},
	} {
		p := providers[tc.provider]
		req := request{Agent: Agent{Provider: tc.provider}, Permission: tc.mode, Write: true}
		args := strings.Join(p.args(req, "/tmp"), " ")
		if !strings.Contains(args, tc.flag) || strings.Contains(args, "--sandbox ") || strings.Contains(args, "--dangerously-bypass-hook-trust") {
			t.Errorf("wrong policy %q", args)
		}
		req.Write = false
		args = strings.Join(p.args(req, "/tmp"), " ")
		if strings.Contains(args, tc.flag) || !strings.Contains(args, p.Read) || strings.Contains(args, "Bash") {
			t.Errorf("read access escalated %q", args)
		}
	}
	for _, replacement := range []string{"permission: yolo", "access: write\n        permission: --anything", "access: read\n        permission: auto"} {
		if _, err := parseConfig(strings.Replace(defaults, "access: write", replacement, 1)); err == nil {
			t.Fatal("accepted", replacement)
		}
	}
}

func TestPermissionApprovalAndAssistant(t *testing.T) {
	t.Parallel()
	a, p := testApp(t, func(_ context.Context, r request, _ func(string)) (report, error) {
		owner := strings.Contains(r.Prompt, `"role":"developer"`)
		if (r.Permission == "yolo") != owner || (!owner && r.Permission != "") {
			t.Errorf("leaked permission to %s", r.Agent.Provider)
		}
		if strings.Contains(r.Prompt, `"role":"security"`) && r.Write {
			t.Error("assistant can write")
		}
		return report{"ok", "done"}, nil
	})
	raw := strings.Replace(defaults, "access: write", "access: write\n        permission: yolo\n        assistants: [security]", 1)
	if err := a.SaveConfig(p, raw); err != nil {
		t.Fatal(err)
	}
	id, err := a.Start(p, "", "build", "permission test")
	if err != nil {
		t.Fatal(err)
	}
	paused := waitThread(t, a, id, "paused")
	if !strings.HasPrefix(paused.Reason, "YOLO ·") || len(paused.Activities) != 1 {
		t.Fatal("missing approval", paused.Reason)
	}
	if err := a.Control(id, "unpause", ""); err == nil {
		t.Fatal("approval bypassed")
	}
	if err := a.Control(id, "resume", ""); err != nil {
		t.Fatal(err)
	}
	done := waitThread(t, a, id, "completed")
	if len(done.Activities) < 3 || done.Activities[1].Mode != codexPolicy.YOLO || done.Activities[2].Mode != "read-only" {
		t.Fatal("activity does not match policy")
	}
}
