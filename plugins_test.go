package main

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"
)

func TestPluginProjection(t *testing.T) {
	t.Parallel()
	rows, err := decodePlugins("claude", []byte(`[{"id":"p@market","scope":"user","enabled":true,"mcpServers":{"secret":"private"},"installPath":"/private"},{"id":"sys@builtin","scope":"user"},{"id":"local@demo","scope":"project"},{"id":"--bad@demo"},{"id":"bad name@market"}]`))
	if err != nil || len(rows) != 3 || !rows[0].Enabled || len(rows[1].Actions) > 0 || len(rows[2].Actions) > 0 {
		t.Fatalf("%+v %v", rows, err)
	}
	data, err := json.Marshal(rows)
	if err != nil || strings.Contains(string(data), "private") {
		t.Fatal("leaked CLI internals")
	}
	args, err := pluginArgs("claude", rows[0], "remove")
	if err != nil || !slices.Equal(args, []string{"plugin", "uninstall", "p@market", "--scope", "user", "--json", "--keep-data"}) {
		t.Fatal(args, err)
	}
	if _, err := pluginArgs("claude", rows[0], "install"); err == nil {
		t.Fatal("accepted unavailable verb")
	}
	if _, err := pluginArgs("claude", plugin{ID: "--all", Actions: []string{"remove"}}, "remove"); err == nil {
		t.Fatal("accepted option")
	}
	if _, err := decodePlugins("codex", []byte(`{"credentials":"secret"}`)); err == nil {
		t.Fatal("accepted invalid output")
	}
}

func TestPluginSearchAndPolicy(t *testing.T) {
	t.Parallel()
	items := []string{`{"pluginId":"installed@market"}`, `{"pluginId":"hidden@market","installPolicy":"NOT_AVAILABLE"}`, `{"pluginId":"dupe@market","installPolicy":"AVAILABLE"}`, `{"pluginId":"dupe@market","installPolicy":"AVAILABLE"}`}
	for i := range 55 {
		items = append(items, fmt.Sprintf(`{"pluginId":"example-%d@shop","installPolicy":"AVAILABLE"}`, i))
	}
	rows, err := decodePlugins("codex", []byte(`{"installed":[{"pluginId":"installed@market","installPolicy":"AVAILABLE","enabled":true},{"pluginId":"chrome@openai-bundled","installPolicy":"AVAILABLE"}],"available":[`+strings.Join(items, ",")+`]}`))
	if err != nil || len(rows) != 59 {
		t.Fatal(len(rows), err)
	}
	s := pluginStore{items: rows}
	if p := s.page(false, "", 0); p.Total != 2 || !p.Items[0].Enabled || !slices.Equal(p.Items[0].Actions, []string{"remove"}) {
		t.Fatal(p)
	}
	for _, row := range rows[1:4] {
		if len(row.Actions) != 0 {
			t.Errorf("untrusted actions for %s", row.ID)
		}
	}
	page := s.page(true, "SHOP", 32)
	if page.Total != 55 || len(page.Items) != 23 || page.Installed != 2 {
		t.Fatal(page)
	}
	args, err := pluginArgs("codex", page.Items[0], "install")
	if err != nil || strings.Join(args, " ") != "plugin add example-32@shop --json" {
		t.Fatal(args, err)
	}
}
