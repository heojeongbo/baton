# Workflow tools compared

This comparison uses public product pages and documentation reviewed on December 31, 2026. The focus is local development on a Mac with Claude Code and Codex.

| Capability | [Yardsort](https://yardsort.sh/) | [Fletch](https://fletch.sh/) | [Prowl](https://prowl.onev.cat/) |
| --- | --- | --- | --- |
| Parallel work | Git worktrees and shared tabs | Per-agent clones and sandboxes | Worktrees, tabs and split terminals |
| Context and roles | Branch-aware handoff using prior records | Fork a conversation into another workspace | Agent profiles, handoffs and workflow loops |
| Attention | Activity states and desktop alerts | Review guidance and PR progress | Prioritized roster and menu-bar activity |
| Change review | Changed file list and fine-grained diffs | Explanations beside code and an additional reviewer | Per-worktree PR, review and CI status |
| Checks | Agent-authored smoke tests | Return CI failures and review comments to an agent | Branching workflows, repetition and custom actions |
| Additional capabilities | Persistent terminal sessions | Code graph, isolation and network controls | Multiple terminal views and remote monitoring |

## What Baton implements

- [Yardsort](https://github.com/joaoh82/yardsort) inspired worktrees and handoffs. Create a branch from HEAD, copy the project configuration and continue in a separate folder. A handoff prepares recent requests, stage reports and changed paths for review before sending. Copy it as Markdown for another session.
- [Fletch](https://fletch.sh/docs/) informed the review flow. Select a file or a specific old or new line in the expanded diff, add a question and prepare a read-only review. A changed patch clears the line selection. Review findings and local verification failures can trigger a bounded repair loop.
- [Prowl](https://github.com/onevcat/Prowl) informed the attention queue. Use ⌘U to find blocked work, view active subagents and return to a conversation. Add frequent requests as workflow shortcuts. The menu bar summarizes desktop jobs.
- [Orca project grouping](https://api.onorca.dev/docs/model/multi-repo-projects) informed the sidebar. Baton supports virtual folders, grouping by parent directory and pinned projects. Each project has its own [interactive terminals and agent tabs](workspaces.md#run-interactive-terminals).
- The usage panel separates shared provider limits from model token counts. Live subagent rows show the provider, role, model, effort and state. A waiting coordinator displays its dependency on the assistants.

## Boundaries

| Area | Baton behavior |
| --- | --- |
| Isolation | Worktrees separate files and branches. They share Git metadata and the macOS user. There is no per-agent VM, network proxy or credential vault. |
| Verification | Agents run project-specific checks. The built-in local checks cover required files and Git whitespace. Baton never automatically registers generated shell scripts. |
| GitHub | Local diffs and commit and PR drafts are supported. Remote CI monitoring, automatic pushes, merges and issue synchronization are outside this release. |
| Processes | The app manages its own workers. Hiding a window keeps them running. Quitting stops them. The independent CLI supports tmux. |
| Connectivity | Two registered CLI providers are included. Mobile access, remote terminals, broadcasting prompts and monitoring other apps are outside this release. |
| Code navigation | File and line review are available. There is no persistent code graph or integrated source editor. |

Baton implements these workflows in Go and TypeScript. It includes no source code, icons or screen captures from the reference products.
