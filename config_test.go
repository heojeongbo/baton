package main

import (
	"strings"
	"testing"
)

func TestConfig(t *testing.T) {
	t.Parallel()
	c, err := parseConfig(defaults)
	if err != nil || len(c.Workflows) != 3 || c.Workflows[0].Repair.Restart != "review" || c.Agents["reviewer"].Provider != "claude" {
		t.Fatalf("embedded workflow: %+v %v", c, err)
	}
	for _, tc := range []struct{ name, from, to string }{
		{"unknown key", "restart_at:", "rest_at:"}, {"multiple documents", "version: 1", "version: 1\n---"},
		{"duplicate", "id: implement", "id: plan"}, {"missing provider", "provider: claude", "provider: other"},
		{"unknown assistant", "assistants: [security]", "assistants: [bad]"}, {"invalid access", "access: write", "access: unrestricted"},
		{"no retry boundary", "max_attempts: 2", "max_attempts: 100"},
		{"context traversal", "context: []", "context: [../notes.md]"}, {"unsupported effort", "model: opus, effort: high", "model: opus, effort: ultra"},
		{"argument injection", "model: opus", "model: --no-permissions"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := parseConfig(strings.Replace(defaults, tc.from, tc.to, 1)); err == nil {
				t.Fatalf("accepted %q", tc.to)
			}
		})
	}
}
