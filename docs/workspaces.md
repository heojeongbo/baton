# Workspaces, files and agent roles

The desktop app keeps three choices separate. Sidebar folders organize projects. The document reader displays project files. Role attachments send selected guidance to a specific workflow agent.

## Organize your projects

Add each trusted checkout with the plus button. Search by project name or path, star a frequent project, or use the folder button to create a group. Drag a project into a group or choose its members in the folder editor. Removing a group leaves its projects, files and history intact.

Switch to grouping by parent directory to see registered checkouts together. This view does not import other directories. Switching back restores the manual groups. Grouping and favorites stay in the local WebView. A group does not combine permissions, run history or Git branches.

## Find and resume work

Press **⌘K** to switch conversations, projects or terminal tabs. Search by conversation title or text, project name, checkout path, branch or tab label. Use the arrow keys to select a result, Enter to open it and Escape to go back. Opening a project takes you to its composer, even if it has no conversations yet. Selecting an existing terminal switches to that session without launching a process or sending input.

A conversation result with a message number jumps to the newest matching message and outlines it. Title and project matches appear immediately. Body search reads local history one page at a time and returns positions only. A jump into a long conversation fetches the matching page without loading the intervening pages. Use the buttons above and below that page to fill in context.

Scroll up to read while a workflow continues. Baton tracks the first visible message as Markdown finishes rendering or the window changes size. It remembers positions for up to 40 conversations in memory until you quit. Choose the down arrow to follow the latest response again. The app respects Reduce Motion in macOS Accessibility settings.

Drafts, pending submissions and submission errors belong to their original project and conversation. Returning to a draft lets you check the selected workflow before sending. Wait for project settings to load before sending a model request.

## Attach guidance to a role

1. Open the upper-right settings button for the selected project. Use the lower-left gear to change defaults for future projects.
2. Select the paperclip beside a role. Check the stage names to see where that role runs. You can add an instruction directly in the text area.
3. Choose the file button and select one or more Markdown files in the macOS dialog. Use **Command + Shift + G** to go to a path such as `~/.agents/skills`. A file named `SKILL.md` goes to Skills. Other `.md` and `.markdown` files go to Markdown.
4. To reuse a directory, connect it with the folder button. Open the directory in Baton, navigate one level at a time and select individual files. Use the file button beside its path for multiple selection. The suggestion list and manual fields also accept project references.
5. Review the selected files and save. Start a new run to use the changes. Run `baton plan --dry-run "Check the plan"` in the project to validate the Plan workflow without starting a model.

**A connected folder is a local bookmark.** The app remembers up to 32 of them across projects on this Mac. It does not mount a filesystem, index the entire tree or send a directory to a provider. Removing a folder disconnects browsing. Remove a file from the role and save to stop passing it in future runs. Closing settings without saving discards role edits. Changes to folder bookmarks take effect immediately.

Baton saves a project file as a relative path where possible. Explicitly selected external files use local references beginning with `@`. The private mapping in `~/.config/baton/role-sources.json` stores paths, including previously selected files. It contains no file bodies. A reference identifies one file and cannot be edited to read a sibling. On another Mac, remove unresolved references and choose the files again. Treat the mapping and your workflow YAML as private.

### Example

Update the matching entries under the existing `agents` key. Keep all other roles. Replace the example paths and skill names with files that exist on your machine.

```yaml
agents:
  planner:
    provider: codex
    effort: high
    context: [docs/architecture.md]
    instructions: Identify trust boundaries and propose tests before editing.
  reviewer:
    provider: claude
    model: opus
    effort: high
    skills: [software-engineering]
  security:
    provider: codex
    effort: high
    skills: [.agents/skills/security-review/SKILL.md]
```

A bare skill name resolves under `.agents/skills/<name>/SKILL.md`, then `.claude/skills/<name>/SKILL.md`. Baton checks the project before the home directory. An invalid higher-priority match blocks the run. Choose an exact file to avoid a project override. Read any skill before trusting it.

```mermaid
flowchart LR
  P[Plan] --> I[Implement]
  I --> S[Security assistant]
  S --> R[Review]
  R --> V[Verify]
  R -->|Fix| F[Repair]
  V -->|Fix| F
  F --> R
  V -->|Pass| D[Done]
```

Every step using a role shares its guidance. To change only one step, create a separate role in YAML and update that step's `agent`. The same mechanism works for assistants, the repair role and the question role. A role receives its own attachments directly. Its report may quote them and reach later steps. Role separation is not a confidentiality boundary.

### What an agent receives

Each call includes the original task, a stage goal, access, workflow ID, ordered stage IDs and the role responsible for the step. The worker type distinguishes an owner from a read-only assistant. The previous main step's ID, owner and verdict reflect local checks as well as the provider's result. During repair, the worker can see the number of attempts started and the configured limit.

Baton supplies recent conversation excerpts, explicit user guidance and ordered assistant reports separately. The owner receives the assistants' reports after they finish. These are evidence for the next decision. The worker should recheck claims, identify missing prerequisites and state how to verify a proposed fix. A local check listed in the request runs after a successful owner response.

For better results, put the expected behavior, allowed scope and verification criteria in your request. Keep a design decision in a Markdown reference and a repeatable review procedure in a skill. Give the reviewer a concrete failure condition and the tester a command with an expected result. Avoid duplicating long references in each role.

Baton reads a snapshot for the selected workflow before its first call. This includes the question role and possible repairs. File changes take effect on the next run. Use up to eight files per role, 64 KiB per file and 256 KiB of unique content by file path per run. Files must be nonempty UTF-8 Markdown. Missing files, symlinks and disallowed paths stop startup. Skills contribute Markdown instructions only. Baton does not run their scripts or load adjacent files automatically. The provider can still use tools allowed by its own access policy.

## Open project documents

Use **⌘O**, the book button or `/docs`. Filter the current directory and open a file. Use the back button to retrace navigation, switch between source and preview, or copy a snippet. Relative links to supported files stay inside the project. Opening a file here does not attach it to a prompt.

- Markdown supports tables, task lists, fenced code, math and Mermaid diagrams. MDX is treated as text and Markdown. JSX does not run.
- Open standalone `.mmd` or `.mermaid` diagrams, zoom in or view the source. Diagrams load near the viewport. Invalid or oversized diagrams fall back to source.
- JSON, YAML, TOML and plain text open in a read-only view. Remote images and external links stay inactive. Hidden, sensitive and linked paths are excluded.
- Each directory listing examines up to 1,500 entries. The reader accepts UTF-8 files up to 512 KiB. Large previews above 96,000 characters use source view.

## Plugins and Chrome

Choose **Plugins and Chrome** in the sidebar or type `/plugins` in the desktop composer. Select a CLI first. Installed entries are loaded on demand. Choose the marketplace tab to include available entries. Filter by ID, marketplace name or supplied description. Baton searches locally, shows up to 32 entries per page and reuses a recent catalog for up to two minutes. Refresh after an external change. Listings can contact configured marketplaces.

Changes affect the CLI user account across projects. Check the exact `name@marketplace` in the native confirmation. Plugins can include executable code, hooks or access to outside services. Cancel if the source is unfamiliar. Baton rechecks the inventory before invoking the CLI, without passing custom shell commands or automatically accepting a marketplace command.

- Codex supports installation and removal for editable marketplace entries.
- Claude Code also supports enable, disable and update for user plugins. Removal preserves plugin data.
- Built-in, managed, ambiguous or unsupported entries can be visible without action buttons. Use a fresh CLI session after changes. If a provider needs login, configuration or additional consent, complete it in its own interface.

**An enabled plugin does not indicate a connected browser.** Choose a project and open a Chrome session in a new interactive terminal. No task is submitted. Standard workflow approvals do not apply in direct terminals. Installing a plugin does not grant a workflow unrestricted tool access.

- **Claude Code** starts with `--chrome`. Follow the [Claude in Chrome guide](https://code.claude.com/docs/en/chrome) for the extension and site permissions. Check `/chrome` in that session. The extension can access a signed-in profile. Routine Baton workers request `--no-chrome`.
- **Codex** uses a session-specific [MCP](https://developers.openai.com/codex/mcp) server named `baton_chrome`. Check `/mcp`. The [Chrome DevTools MCP server](https://github.com/ChromeDevTools/chrome-devtools-mcp) requests a temporary profile with usage statistics and CrUX disabled. It opens Chrome when a browser tool needs it. This connector is independent of the desktop Chrome plugin. Other tools enabled in your CLI keep their own settings.
- If the executable is missing, the install button requests confirmation for `chrome-devtools-mcp@1.17.0` under `~/.config/baton/chrome`. This uses npm with install scripts disabled. Use a supported Node.js version, such as Node 24. A concrete nvm default version is recognized when launching from Finder. The remove button only manages the Baton copy.

## Wide Mermaid output

In a visible terminal, Baton looks for recent Mermaid fences or recognizable diagram headers in up to 360 rows of parsed output. It joins terminal soft wraps and offers the latest detected source in a separate viewer. Use the zoom controls, reset to 100%, inspect the source or copy it. The terminal keeps running. No terminal input is sent by the viewer. Very long diagrams, hard line breaks added by another program and partial redraws can prevent detection. Open a saved `.mmd` file for the complete source.

Markdown fences and common raw CLI width fallbacks also work in the conversation. The viewer uses a local, size-limited renderer and displays the result as an image. Invalid Mermaid falls back to source.

## Run interactive terminals

Use **⌘J** or `/terminal` in a project. Start a shell, Codex or Claude Code. Each button creates an independent tab in the project directory. Split the view to see the selected tab alongside another tab. Switching projects or going back to chat preserves running tabs, the split layout and the selected pane for each project. Select either pane to direct keyboard input without moving the other pane. Closing the active tab selects its split partner or a neighboring tab. The menu bar shows the number of active terminals, counts directly launched agents and opens individual tabs.

**Interactive programs run with your local permissions.** Workflow role attachments, approval gates and write locks do not apply to them. Use a separate Git worktree for independent edits. The agent count reflects launcher choices. Baton does not inspect commands typed inside a shell or infer the state of a model from terminal output.

If output cannot be read, Baton temporarily disables input and retries up to three times. Use the reconnect button to try again. Wait for output to resume before typing. A reconnect continues the existing session.

The app allows 12 tabs in total, including exited tabs. Each session retains up to 512 KiB of output in memory. Visible panes display up to 1,500 scrollback lines. Hidden panes release the renderer. Baton does not save a terminal transcript, though the shell and provider may keep their own history.

Close a live tab to stop its session, including background jobs in the same session. Programs that explicitly detach into another session may continue. Close all project tabs before removing a project. Hiding the window keeps tabs alive. **⌘Q** stops sessions managed by the app. Use [the standalone CLI with tmux](cli.md#tmux) for sessions independent of the desktop app.
