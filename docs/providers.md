# Models, limits and provider adapters

## Use another model

A model is a value in an agent role. A provider is the CLI that runs it. The included providers are `codex` and `claude`. To change a model without changing providers, edit its role in the project settings or YAML. A blank model or effort uses that CLI's default. Model IDs can be entered even when suggestions are unavailable.

For example, add this role under the existing `agents` mapping and point a review step at `second_reader`.

```yaml
second_reader:
  provider: claude
  model: sonnet
  effort: high
  instructions: Check the implementation against its tests and report file locations.
```

Use different roles for steps that need independent settings. When switching provider in the editor, the model and effort are cleared so an identifier from one service is not silently reused on another. Existing YAML files are never rewritten by a model lookup.

`baton models` displays the current Codex CLI catalog plus registered suggestions for providers without discovery. An entry in a catalog does not guarantee inference access. The editor narrows its effort options when a model supplies that information. A previously saved effort outside the advertised choices stays visible with a warning. The CLI is authoritative about whether a given combination works.

## What the numbers measure

| Reading | Scope | Source |
| --- | --- | --- |
| Remaining percentage | A reported shared or named pool, with its own reset time | [Codex app server](https://developers.openai.com/codex/app-server/) or Claude Code reports |
| Input and output | One model invocation, counted once per activity | Codex `turn.completed` or Claude Code `result` |
| Model totals | Latest run of the selected conversation, including subagents | Complete activity token reports grouped by provider and model |
| Active subagents | Read-only workers started by Baton for a step | Workflow engine state |

Codex uses `account/rateLimits/read` and `model/list` over a short-lived local stdio session. The adapter prefers named pools and falls back to the legacy account value. It does not add overlapping account and model windows. Unknown fields, account identifiers and credit offers do not enter the UI.

Claude Code may send a [rate-limit event](https://code.claude.com/docs/en/agent-sdk/typescript) during a run. Its [utilization field](https://github.com/anthropics/claude-agent-sdk-python/blob/main/src/claude_agent_sdk/types.py) is a fraction. The optional [status line](https://code.claude.com/docs/en/statusline) uses percentages. Both sources produce normalized remaining percentages. [Connect the status line](cli.md#connect-the-claude-code-status-line) to populate windows outside Baton runs.

If an event identifies one model, Baton shows it. Otherwise it uses the configured model or a generic default label. Input counters differ across providers, especially for cached prompts. The table neither adds cache counters twice nor converts token counts into quota or money. No complete report means an unknown count. Zero is a valid reading.

## Add a provider in Go

1. Register a trusted executable name in `provider.go`. Define its display name, supported effort levels and optional model suggestions. The UI consumes this catalog from `Snapshot`. Never accept an executable path or raw argument template from a workflow.
2. Implement `args` and `response` for the CLI's noninteractive, structured protocol. Honor read-only and workspace-write access, pass the request over stdin and keep the common `ok`, `fix` and `blocked` report contract. If the CLI cannot enforce read-only access, fail closed.
3. Override `decode` when its stream differs from the default decoder. Emit concise, sanitized activity descriptions and one input/output report per completed invocation. Do not emit raw tool inputs, credentials or stderr.
4. Optionally implement `inspect` for model discovery and usage. Respect cancellation, deadlines and bounded output. Return only public labels, model IDs and normalized windows. Omit missing readings. `observe` can consume optional CLI events. Register a cache reader only if its normalized fields are safe to retain.
5. Add adapter tests for flags, access, errors, missing data, duplicate reports and process cancellation. Add a fixture to the desktop test adapter for new capabilities. Run `make check` and smoke-test the packaged executable.

Baton owns process lifetimes, workflow state, cancellation and repair. The provider adapter owns CLI-specific translation. Adding a model to an existing provider typically only requires entering its ID. A new executable requires a reviewed adapter and a rebuild.
