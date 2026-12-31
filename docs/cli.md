# Baton in a terminal

Build with Go 1.26 and Git from the repository root. Sign in to each provider CLI you intend to run. The default development workflow uses both Codex and Claude Code.

```sh
make install-cli
export PATH="$HOME/.local/bin:$PATH"
baton help
```

The install target updates `~/.local/bin/baton`. You can also run `make cli` and use `build/bin/baton` without installing anything. For future shells, ensure your startup configuration includes `~/.local/bin` on PATH.

## Single requests

Run these from a trusted project. Place flags before the request. Quote values that contain whitespace.

```sh
baton --dry-run "Fix session expiry"
baton plan --dry-run "Check role files for the plan"
baton plan "Describe expiration boundaries and security tests"
baton review "Look for missing edge cases in the current changes"
baton ask "How does authentication work?"
baton "Add a regression test for session expiry"
baton --dir "$HOME/Developer/example" --workflow plan "Review the scope"
baton jobs
baton usage
baton models
```

`--dry-run` checks that the project path is a directory and validates the configuration and referenced files. It lists the role, provider, model, effort, access, requested CLI mode, approval gates and guidance counts for each step, including assistants and any conditional repair. A default label leaves that choice to the provider CLI. It does not run inference, validate logins or execute project tests. `usage` and `models` may query the signed-in CLI for metadata. Neither starts a paid model turn. An unavailable limit is reported as such.

Desktop and CLI workflows use the same [role guidance](workspaces.md#attach-guidance-to-a-role). For portable workflows, use project-relative Markdown files and skill names. File picker references depend on the local path registry on the Mac that created them. Use `--dry-run` with the workflow you intend to run so its attachments, assistants and repair role are checked.

A successful single request exits with status 0. A blocked, failed or stopped request exits with status 1. The process list or shell history may retain command arguments. Keep secrets out of requests.

## Interactive sessions

Start with `baton`. Enter commands one line at a time.

| Command | Behavior |
| --- | --- |
| `/run request` | Run the first workflow. |
| `/plan request`, `/review scope` | Use the matching workflow ID. |
| `/ask question` | Ask a read-only question. |
| `/workflow ID` | Select the default mode for subsequent requests. |
| `/jobs` | List live CLI runs across projects, including a run awaiting approval. |
| `/usage`, `/models` | Inspect limits or model suggestions without submitting a prompt. |
| `/pause` | Pause before the next step. |
| `/resume instructions` | Approve a paused step, optionally adding instructions. |
| `/stop` | Cancel the run and preserve edits already made. |
| `/help`, `/exit` | Show help or leave an idle session. |

Keep initial requests within 32,000 UTF-8 bytes and questions or resume instructions within 16,000 bytes. A stream read error or an oversized input line stops the session with an error. Baton discards an incomplete command on a read error, including a partial approval. Blank lines are ignored. Unknown slash commands produce an error locally. Stop an active run with `/stop` before using `/exit`. Baton confirms when a question or pause request is queued. It answers questions after the current step. If work remains, type `/resume` to continue. When approval is required and stdin is closed, Baton stops instead of authorizing the step.

See [step permissions](providers.md#step-permissions) for CLI-specific behavior. A YOLO step always waits for explicit approval in Baton. The desktop `/plugins` command opens a local management window. In an independent terminal use `codex plugin list --json` or `claude plugin list --json` for the corresponding inventory.

## Follow concurrent work

Run `baton jobs` in another terminal or type `/jobs` in chat. Each line includes the project folder name, process ID, workflow, status, current steps and roles, provider, elapsed time and last update. Use the process ID to distinguish projects with the same name. Return to the original session to approve or stop a job. Desktop conversations have their own progress panel.

Look for `pause requested` while the current step finishes. A manual pause shows `awaiting /resume`. A workflow approval gate shows `awaiting approval`. Only use `/resume` after reviewing the next step.

During a run, the CLI prints a status line every 15 seconds. The update time records activity in Baton. It can stay unchanged while a provider is thinking. Each live CLI run locks a private file under `~/.config/baton/live/`. It holds display metadata and omits full project paths, prompts and reports. Baton removes the file on normal exit and ignores unlocked files left by interrupted processes.

`Completed` describes the workflow. The final line also shows the most recent applicable test result reported by a main step. Look for `not run` when the agent could not execute optional tests, and check individual step reports for earlier results. Missing reports stay unknown. For independent verification, run your project's tests on the final files.

## tmux

Use `baton --tmux` for an interactive conversation. Inside tmux this creates a new window. Outside tmux it starts a new session. With the default key bindings, detach with Ctrl+B followed by D.

```sh
tmux list-sessions
tmux attach-session -t SESSION_NAME
```

Replace `SESSION_NAME` with the name shown by tmux. A one-shot window such as `baton --tmux plan "Review the scope"` can close when the command exits. Use interactive mode to keep the output visible.

## Connect the Claude Code status line

The optional `baton statusline` command reads [Claude Code's JSON status line input](https://code.claude.com/docs/en/statusline) on stdin. It outputs a short summary and stores only recognized limit windows under `~/.config/baton/limits/claude/`. It does not launch Claude, read its credentials or store transcript paths. Readings are hidden after 15 minutes or their reset time.

A successful login does not provide usage data by itself. In Claude Code, use `/usage` to check the account directly. In Baton, `/usage` shows only the readings reported to Baton. Waiting for a report means the remaining percentage is unknown.

If you do not already use a status line, merge this key into your Claude Code settings (`~/.claude/settings.json` by default). Preserve the rest of the file.

```json
{
  "statusLine": {
    "type": "command",
    "command": "$HOME/.local/bin/baton statusline"
  }
}
```

If you have a custom status line, keep it. In its script, capture stdin once and pass the same JSON to Baton while preserving the original renderer's input.

```sh
payload=$(cat)
printf '%s' "$payload" | "$HOME/.local/bin/baton" statusline >/dev/null 2>&1 || true
printf '%s' "$payload" | "$HOME/.local/bin/my-existing-renderer"
```

Replace the last line with your existing renderer. If your script already reads stdin, reuse its variable. Do not log the input. Baton does not edit your Claude Code settings.

After connecting, send a message in an interactive Claude Code session on an eligible account. The first request can populate the status line's limit fields. Run `baton usage` or refresh Claude Code in Baton's usage panel. If the fields are missing, Baton leaves the percentage blank.

## Settings and history

Baton resolves settings in this order.

1. `--config FILE` for this session, if supplied.
2. The registered desktop project’s YAML for the same resolved directory.
3. A local file created by `baton init` under `~/.config/baton/cli/<folder-key>.yaml`.
4. `~/.config/baton/default.yaml`, followed by the bundled default.

`baton config` prints the resolved path. The default path can be absent while the embedded defaults are active. `baton init` preserves existing settings. Restart the CLI after editing a workflow.

The app and CLI share settings and locks for the same directory. CLI conversations use a private temporary directory cleaned up on normal exit. The desktop does not track terminal jobs. Use separate Git worktrees for concurrent edits.
