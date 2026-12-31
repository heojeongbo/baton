package main

import (
	"strings"
	"testing"
)

func TestAdapters(t *testing.T) {
	t.Parallel()
	for _, name := range []string{"codex", "claude"} {
		t.Run(name, func(t *testing.T) {
			r := request{Agent: Agent{Provider: name, Model: "test-model", Effort: "high"}}
			args := strings.Join(providers[name].args(r, "/tmp"), " ")
			if !strings.Contains(args, "--model test-model --effort high") || !strings.Contains(args, map[string]string{"codex": "--sandbox read-only", "claude": "--permission-mode plan"}[name]) {
				t.Fatalf("unexpected flags %s", args)
			}
			r.Write = true
			args = strings.Join(providers[name].args(r, "/tmp"), " ")
			if !strings.Contains(args, map[string]string{"codex": "workspace-write", "claude": "acceptEdits"}[name]) {
				t.Fatalf("unexpected flags %s", args)
			}
		})
	}
}
func TestEventPrivacy(t *testing.T) {
	t.Parallel()
	label, _ := event([]byte(`{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"private"}}]}}`), nil)
	if label != "명령 실행 중" {
		t.Fatalf("unexpected activity %q", label)
	}
	if strings.Contains(redact("api_key='hiddenData' password=hiddenData"), "hiddenData") {
		t.Fatal("credential in output")
	}
}

func TestRedactQuotedValues(t *testing.T) {
	t.Parallel()
	cases := []string{
		"password = \"a long secret value\"",
		"password='some \\'private\\' value'",
		"{\"api_key\":\"test\\\" long value\"}",
		"token = \"incomplete value",
	}
	for _, input := range cases {
		if got := redact(input + "\nnormal"); strings.Contains(got, "value") || !strings.Contains(got, "[hidden]") || !strings.HasSuffix(got, "\nnormal") {
			t.Errorf("redaction incomplete: %s", got)
		}
	}
}
