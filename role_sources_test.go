package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestLocalRolePicker(t *testing.T) {
	a, id := testApp(t, nil)
	project, err := a.project(id)
	if err != nil {
		t.Fatal(err)
	}
	base, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	putRoleFile(t, project.Path, "docs/test.md", "local")
	putRoleFile(t, base, "guide/notes.md", "external")
	putRoleFile(t, base, "guide/SKILL.md", "skill")
	putRoleFile(t, base, "guide/credentials.md", "ignored")
	folder := filepath.Join(base, "guide")
	s, err := a.changeRoleFolder(folder, false)
	if err != nil || len(s.Folders) != 1 || len(s.Files) != 0 {
		t.Fatal(s, err)
	}
	if s, err = a.changeRoleFolder(folder, false); err != nil || len(s.Folders) != 1 {
		t.Fatal(s, err)
	}
	if _, err = a.linkRoleFiles(project.Path, []string{filepath.Join(folder, "credentials.md")}); err == nil {
		t.Fatal("accepted sensitive filename")
	}
	paths := []string{filepath.Join(project.Path, "docs/test.md"), filepath.Join(folder, "notes.md"), filepath.Join(folder, "SKILL.md")}
	picked, err := a.linkRoleFiles(project.Path, paths)
	if err != nil || len(picked.Skills) != 1 || len(picked.Context) != 2 || picked.Context[0] != "docs/test.md" || len(picked.Sources.Files) != 2 {
		t.Fatalf("unexpected picker result: %+v, %v", picked, err)
	}
	ref := picked.Context[1]
	again, err := a.linkRoleFiles(project.Path, paths)
	if err != nil || again.Context[1] != ref {
		t.Fatal("duplicate reference", err)
	}
	listing, err := a.RoleFolderEntries(folder, ".")
	if err != nil || len(listing.Items) != 2 {
		t.Fatal(listing, err)
	}
	if _, err = a.RoleFolderEntries(folder, "../"); err == nil {
		t.Fatal("mount traversal accepted")
	}
	if _, err = a.AttachRoleFile(id, base, "guide/SKILL.md"); err == nil {
		t.Fatal("unregistered root accepted")
	}
	nested, err := a.AttachRoleFile(id, folder, "SKILL.md")
	if err != nil || len(nested.Skills) != 1 || nested.Skills[0] != picked.Skills[0] {
		t.Fatal(nested, err)
	}
	if s, err = a.UnlinkRoleFolder(folder); err != nil || len(s.Folders) != 0 {
		t.Fatal("unlink failed", err)
	}
	if _, err = a.AttachRoleFile(id, folder, "SKILL.md"); err == nil {
		t.Fatal("disconnected root accepted")
	}
	agent := Agent{Context: picked.Context, Skills: picked.Skills}
	if err := agent.validateAttachments(); err != nil {
		t.Fatal(err)
	}
	cfg := Config{Chat: "chat", Agents: map[string]Agent{"chat": agent}}
	load := func(dir string) (map[string]roleGuidance, error) {
		return cfg.roleAttachments(project.Path, Workflow{}, dir)
	}
	result, err := load(a.dir)
	if err != nil || result["chat"].Context[1].Text != "external" || result["chat"].Skills[0].Text != "skill" || strings.Contains(result["chat"].Context[1].Name, base) {
		t.Fatal(result, err)
	}
	if _, err := load(t.TempDir()); err == nil {
		t.Fatal("unknown reference allowed")
	}
	agent.Context[1] = strings.Replace(ref, "notes.md", "other.md", 1)
	if _, err := load(a.dir); err == nil {
		t.Fatal("changed filename allowed")
	}
	agent.Context[1] = ref
	if err := os.Rename(folder, folder+"-new"); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(folder+"-new", folder); err != nil {
		t.Fatal(err)
	}
	if _, err := load(a.dir); err == nil {
		t.Fatal("followed swapped parent directory")
	}
}
