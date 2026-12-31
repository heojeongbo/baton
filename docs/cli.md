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
baton plan "Describe expiration boundaries and security tests"
baton review "Look for missing edge cases in the current changes"
baton ask "How does authentication work?"
baton "Add a regression test for session expiry"
baton --dir "$HOME/Developer/example" --workflow plan "Review the scope"
baton usage
baton models
```

`--dry-run` checks the configuration and referenced files and prints the assignments. It does not run inference, validate logins or execute project tests. `usage` and `models` may query the signed-in CLI for metadata. Neither starts a paid model turn. An unavailable limit is reported as such.

A successful single request exits with status 0. A blocked, failed or stopped request exits with status 1. The process list or shell history may retain command arguments. Keep secrets out of requests.

## Interactive sessions

Start with `baton`. Enter commands one line at a time.

| Command | Behavior |
| --- | --- |
| `/run request` | Run the first workflow. |
| `/plan request`, `/review scope` | Use the matching workflow ID. |
| `/ask question` | Ask a read-only question. |
| `/workflow ID` | Select the default mode for subsequent requests. |
| `/usage`, `/models` | Inspect limits or model suggestions without submitting a prompt. |
| `/pause` | Pause before the next step. |
| `/resume instructions` | Approve a paused step, optionally adding instructions. |
| `/stop` | Cancel the run and preserve edits already made. |
| `/help`, `/exit` | Show help or leave an idle session. |

A question submitted during a run is answered after the current step. If work remains, the run waits for approval. When approval is required and stdin is closed, Baton stops instead of authorizing the step.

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
