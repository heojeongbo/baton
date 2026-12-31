<img src="frontend/public/puppy.png" alt="Baton puppy carrying a relay baton" width="84" />

# Baton

Baton coordinates Claude Code and Codex across projects. Give it a task, follow the plan, inspect each review and check the resulting diff. Choose a model and reasoning effort for each role and set permissions for each step. Use the macOS app or the standalone CLI with the same workflow files.

[Workspaces and agent files](docs/workspaces.md) · [Terminal guide](docs/cli.md) · [Default workflow](workflows/default.yaml) · [Git rules](docs/git-rules.md) · [Provider guide](docs/providers.md) · [Product comparison](docs/features.md) · [MIT](LICENSE)

![A sample project with a running security reviewer, usage in the sidebar and the current stage in the inspector](docs/images/running-en.png)

The screenshots use English labels and sample data for this guide. The installed desktop app uses Korean. Agents respond in the language of your request.

## Install on macOS

For the app, use macOS 13 or later, Xcode Command Line Tools, Git, Go 1.26 and Node.js 24 with npm. Install and sign in to the agent CLIs you intend to run. The included development workflow uses both CLIs. You can assign all roles to one provider.

```sh
git clone https://github.com/heojeongbo/baton.git
cd baton
make install
open "$HOME/Applications/Baton.app"
```

This builds a locally signed app and installs the command at `~/.local/bin/baton`. Quit any running copy first. The install targets update those two paths. Keep your settings in `~/.config/baton`. No API key is required by Baton itself.

For a terminal-only install, Git and Go are sufficient to build the launcher. No WebView, Node.js or Wails build is needed.

```sh
make install-cli
export PATH="$HOME/.local/bin:$PATH"
baton --dry-run "Check session expiry"
baton models
baton usage
```

For an interactive session, run `baton` or `baton --tmux` in your project. See the [terminal guide](docs/cli.md) for input handling and project lookup.

## First run

1. Select the plus button in the sidebar and choose a trusted project directory. Adding a folder does not start a model turn.
2. Open project settings at the top right. Assign providers and effort by role. Leave a model blank to use the CLI default. Enter a model ID directly or use a suggestion.
3. Pick **Plan** for a read-only proposal, **Review** to examine existing changes, **Ask** for a read-only question, or **Build** for the full workflow. Build can change files. As you type, check the first role, model, effort and attached guidance above the send controls. Select the preview to edit that role. Recognized local commands have a separate label.
4. Open the progress panel to see the current step, elapsed time, provider, effort, activity and reports. Select a subagent to jump to its result. A parent waiting for parallel assistants has not yet started its own model call.
5. Review the changes panel. It includes edits that predate the run. Open a file, choose the enlarged diff and select a line number to prepare a review question. Check and send the draft yourself.

![Selecting a line in an expanded diff and preparing a review request](docs/images/code-en.png)

### Projects, documents and interactive agents

Group registered projects by parent directory or organize them in custom folders. Use **⌘O** to read project Markdown, diagrams and configuration files. Open **⌘J** to run multiple interactive shells, Codex and Claude Code tabs side by side. Direct terminals run independently of workflow approvals and locks. Use separate worktrees when editing in parallel.

Use **Agents** in project settings to add a role. In **Permissions**, expand a step to assign its owner and up to four read-only assistants. Check the requested CLI mode before changing access. See [permissions and approvals](docs/providers.md#step-permissions).

Open **Plugins and Chrome** in the sidebar or type `/plugins` to browse the installed CLIs' catalogs. Changes to plugins can affect other projects. [Chrome sessions](docs/workspaces.md#plugins-and-chrome) run in interactive tabs. When a terminal prints Mermaid source because a diagram is too wide, choose **View Mermaid diagram** to inspect it outside the terminal.

Open the paperclip on a workflow role to attach one or more Markdown files or skills. Connect a directory once and choose individual files for each role. See the [workspace guide](docs/workspaces.md) for the file picker, limits, privacy and YAML examples.

### Pause, review and hand off

A question during a run waits until the current step finishes. Baton answers in read-only mode and pauses before the next step, if any. While paused, Enter sends a read-only question. Use the resume button to approve the next step with optional instructions or stop the process group. Stopping preserves edits already written to disk.

The handoff button combines the latest request, recent stage reports and current changed paths. Long sections are clipped. Copy the Markdown or choose the next workflow to prepare a new conversation. Inspect the draft before sending. Baton does not copy an entire terminal session or repository into the draft.

| Shortcut | Action |
| --- | --- |
| ⌘N / ⌘K | New conversation / [find a conversation, project or terminal](docs/workspaces.md#find-and-resume-work) |
| ⌘B / ⌘, | Toggle the sidebar / open settings |
| ⌘U / ⌘⇧U | Run overview / usage and limits |
| ⌘O / ⌘J | Open documents / toggle terminals |
| Enter / Shift + Enter | Send / insert a newline |
| `/help`, `/status`, `/usage`, `/settings`, `/font`, `/docs`, `/terminal`, `/plugins` | Local desktop commands in the composer |

The overview lists paused, blocked and failed runs first. Filter by project, branch, conversation, active model, stage or role. Scroll fades indicate additional content. Older messages load in groups of 24. Switch conversations or open a terminal without losing your reading position. The down arrow resumes following new messages.

### Usage and limits

<img src="docs/images/usage-en.png" alt="Shared weekly limits for Claude Code and Codex, with input and output tokens by model" width="720">

The sidebar shows the lowest remaining percentage among a provider’s fresh windows. Open the usage panel for the scope, time window, next reset and time checked. A shared limit applies across models. A separate pool appears only when reported by the provider. Missing, expired or unsupported readings do not imply zero capacity.

- **Codex** uses the signed-in CLI’s [app server](https://developers.openai.com/codex/app-server/) for account windows and model suggestions. A lookup starts a temporary local stdio process. It does not start an inference turn.
- **Claude Code** uses reported [rate-limit events](https://code.claude.com/docs/en/agent-sdk/typescript) and optionally the [status line](https://code.claude.com/docs/en/statusline). The CLI may omit utilization. Check `/usage` in Claude Code when no value is available. See [connecting the status line](docs/cli.md#connect-the-claude-code-status-line) for automatic updates from an interactive Claude session.

While the app is visible, it checks providers on launch and roughly every three minutes. Refresh a provider manually in the panel. Readings expire at the reported reset or after 15 minutes, whichever comes first. A recent local Claude reading may belong to the previous login after an account switch. Refresh it from the new session before relying on it.

The table groups reported input and output tokens for the selected conversation’s **most recent run**, including its subagents. It uses a single reported model ID when available, otherwise the configured model or a CLI default label. An em dash means no complete usage report. A new run starts a new table. Provider caching and billing rules differ. These counts are not a cost estimate or a measure of remaining subscription capacity.

### Fonts and accessibility

Open the **T** button at the bottom of the sidebar or type `/font`. Preview a mixed preset or apply Geist Pixel to the entire interface, conversation and code. Choose independent families and sizes for the interface, sidebar, titles, messages, composer, code, terminal, documents, inspector, labels and accents. Adjust line spacing for messages, the composer, code, documents and the terminal. Korean glyphs fall back to Pretendard where necessary. Save to persist the preferences in the local WebView, or cancel to restore the previous appearance. The settings apply across projects on this Mac.

### Menu bar and notifications

The puppy icon summarizes active runs, stages, live assistants (`↳`) and paused runs (`Ⅱ`). With more than two active runs the title switches to a count. Open the menu for project rows, active and total subagents for the current step, and navigation to a specific conversation.

Enable notifications in the menu and allow them in macOS. Alerts cover completion, failure, blocked work and approval requests. They omit prompts and filenames. If alerts are missing, check Notifications in System Settings and Focus mode.

Closing the window hides it and keeps desktop jobs alive. Reopen it from the menu bar. Quitting with ⌘Q stops desktop jobs. On restart Baton restores history without rerunning interrupted tasks. App-managed terminals appear in the menu with their own count. Standalone CLI sessions are independent.

## Parallel development with Git worktrees

Hover over a Git project and choose the branch button. Enter a short name such as `expiry`. Baton creates `baton/expiry` at the current commit and registers a new folder under `~/.config/baton/worktrees/<project-id>/expiry`. It copies the source project’s workflow settings. Uncommitted edits and ignored dependencies stay in the original folder. Check required context files before starting a run.

Existing worktrees can be added like any folder. Removing a project from the sidebar deletes its conversation history. The checkout, branch and YAML file remain. Inspect `git worktree list` before cleaning up. **Do not delete the entire Baton settings directory while it contains worktrees.**

Inside the app, overlapping directories cannot run conflicting jobs. The desktop and CLI share an advisory lock for the same directory. Use different worktrees for concurrent writes. Worktrees share Git metadata and operating system access.

## Configure workflows

The lower-left gear edits defaults for new projects. The upper-right gear edits the selected project. New projects copy `~/.config/baton/default.yaml` or the [embedded configuration](workflows/default.yaml). A folder prepared with `baton init` takes precedence when first added. Existing projects keep their own `~/.config/baton/projects/<id>.yaml`.

The project editor can import personal defaults, save the current draft as future defaults, or reset the draft to the bundled version. Saving a default does not overwrite an existing project. Save the project separately. Changes take effect on the next run.

| Default step | Role | Provider and model | Effort |
| --- | --- | --- | --- |
| Plan | planner | Codex default | high |
| Implement | developer | Codex default | high |
| Review | reviewer | Claude Code opus | high |
| Security review | security | Codex default | high |
| Verify | tester | Codex default | medium |
| Repair | fixer | Codex default | high |
| Question | assistant | Codex default | medium |

Roles shared between steps share their configuration. Add a separate role for a step that needs a different setting. Availability depends on the CLI version and account. [Adding models and providers](docs/providers.md) explains the extension points.

| Field | Meaning |
| --- | --- |
| `version`, `timeout_seconds` | Schema version 1 and a per-call timeout from 1 to 14,400 seconds. |
| `context`, `instructions` | Up to 16 project-relative Markdown or text files, each at most 64 KiB, plus common instructions. |
| `agents`, `chat` | Named roles with a registered provider and optional model, effort and instructions. The chat role handles read-only questions. |
| `agents.<role>.context`, `agents.<role>.skills` | [Role-specific Markdown and skill files](docs/workspaces.md#attach-guidance-to-a-role), up to eight per role. |
| `workflows` | One to 32 workflows with unique IDs. The first is the default. `chat` is reserved. |
| `shortcut` | A prompt attached to a workflow button. Review or edit it before sending. |
| `steps` | One to 24 ordered steps with an ID, name, agent and prompt. Default access is `read`. Use `write` for edits or tests that need it. Each step may override the timeout. |
| `permission` | Omit for standard access. Write steps can request `auto` or `yolo` where supported. [See the risks and CLI flags](docs/providers.md#step-permissions). |
| `approval` | Pause before that step until the user approves. YOLO always requires this checkpoint. |
| `assistants` | Up to four read-only roles in parallel. Their results go to the owner in declaration order. |
| `checks` | Optional local checks after the primary agent reports success. |
| `repair` | Run the repair step on a `fix` verdict and restart from `restart_at`, without skipping a failed gate. The configured limit is 1 to 10 attempts. The default is two. |
| `git` | Commit types, subject limit, Markdown rules, PR sections and templates. |

Append this entry to the existing `workflows` list for an approval checkpoint before editing.

```yaml
- id: approved-change
  name: Approved change
  shortcut: Plan a small change and wait for approval before editing.
  steps:
    - id: design
      name: Design
      agent: planner
      prompt: List affected files, trust boundaries and test cases.
    - id: implement
      name: Implement
      agent: developer
      access: write
      approval: true
      prompt: Implement the approved scope and run relevant tests.
      checks:
        files_exist: [README.md]
        git_diff_check: true
```

`files_exist` checks up to 32 regular files inside the project. `git_diff_check` checks tracked changes against HEAD, including pre-existing changes and excluding untracked files. A failed check requests repair if configured. An unavailable check blocks the run. These checks complement project-specific builds and tests. Without local checks, the decision depends on the agent’s structured report.

## Markdown conventions for Git

Copy [the example](docs/git-rules.md) into the target repository and set the following fields under the existing `git` key. Keep its other fields.

```yaml
git:
  rules_file: docs/git-rules.md
  rules: |
    ## Additional review
    - Describe user-visible changes with before and after examples.
```

Preview the combined text before saving. Baton reads the file once per run and passes the rules to each agent and assistant. Use a nonempty UTF-8 Markdown file inside the project, up to 64 KiB. Symlinks, parent traversal and sensitive paths are rejected. A missing required file stops startup. Configure repository-specific files at project level.

Drafts can use `{type}`, `{title}`, `{branch}`, `{summary}`, `{checks}` and `{files}`. Length and section checks appear as warnings. Baton does not install Git hooks, commit, push or publish PRs automatically.

## Security and storage

- Run only trusted projects. Requests, recent context and relevant source files can reach the selected CLI services. Each step gets up to 12 recent messages. Keep secrets out of prompts, settings and logs. Redaction is best effort.
- Local history is plaintext in `~/.config/baton/state.json` and `history/<id>/`. New files use mode 0600. The Claude limit cache contains numeric windows and fixed labels, not raw status line input. Baton does not read provider credential files.
- By default, Codex uses read-only or workspace-write. Claude Code uses plan mode with restricted tools for read-only steps and acceptEdits for write steps. Consider the CLI’s own access, local settings and hooks. These modes do not create a VM.
- Git changes are loaded on demand, up to 100 files and 512 KiB per file. Large, binary and sensitive files may be omitted. Very large patches use plain text to reduce rendering cost.

## Develop and test

The [agent guide](AGENTS.md) maps changes to source files and tests. [Claude Code](CLAUDE.md) imports the same guide. See [what an agent receives](docs/workspaces.md#what-an-agent-receives) for the workflow handoff.

```sh
make build
make check
make dev
```

`make build` uses the pinned Wails version and produces `build/bin/Baton.app` and `build/bin/baton`. `make check` runs frontend compilation, Playwright in Google Chrome, Go vet and race-enabled integration tests with disposable Git repositories and mock CLIs. The desktop and CLI share a Go workflow engine. React receives a sidebar index and the selected conversation through Wails.

Measure snapshot allocations for 100 conversations with 120 messages each after the frontend build.

```sh
go test -run '^$' -bench '^BenchmarkSnapshot$' -benchmem -benchtime=10x -count=3
```

`wire-B/op` measures serialized bytes and `B/op` measures Go allocations per update. Neither measures full application memory.

## License

Baton is released under the [MIT License](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for dependencies and bundled fonts.
