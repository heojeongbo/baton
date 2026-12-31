# Git conventions for agents

Apply these conventions when drafting and reviewing changes. Report conflicts with repository instructions. This file grants no permission to commit, publish, merge or deploy.

## Branches

- Keep each branch focused on one purpose.
- Use short, descriptive names such as `baton/session-expiry`.

## Commits

- Choose `feat`, `fix`, `refactor`, `test`, `docs` or `chore`.
- Keep the subject within 72 characters, including the prefix. For example, `fix: reject sessions at the expiration boundary`.
- Separate pre-existing user edits from the proposed change. Exclude private paths, keys and raw logs.
- Explain behavioral changes in terms of inputs and outcomes.

## Pull requests

Include these sections in the draft.

### Changes

Describe the failure conditions and resulting behavior. Document migration steps for changes to APIs, configuration or stored data.

### Verification

List checks actually run, with outcomes. Distinguish skipped checks and their reasons. Cover negative cases affecting permissions, security boundaries or error handling.

### Files

Group the affected files by responsibility. Recommend a review order and flag unexpected changes.
