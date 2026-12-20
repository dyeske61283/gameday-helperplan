## Agent skills

### Issue tracker

GitHub Issues are the single task tracker. See `docs/agents/issue-tracker.md`.

### Task workflow

Use `gh` for briefs, claims, progress, and completion:

- Brief: `gh issue create --title "..." --body-file brief.md --label ready-for-agent` (add `--parent N` for sub-issues)
- Claim: `gh issue edit N --add-assignee @me`
- Read: `gh issue view N --comments`
- Progress: `gh issue comment N --body-file update.md`
- Done: PR with `Closes #N`, or `gh issue close N --reason completed --comment "..."`

Use session todos for ephemeral breakdown; do not use dex.

### Parallel work

Fan-out (parallel agents in devvm worktrees via rex) is transport around the issue → implement
→ PR flow; the host reviews and pushes. See `docs/agents/fanout.md`.

### Triage labels

Use the default five canonical triage labels. See `docs/agents/triage-labels.md`.

### Domain docs

This is a single-context repository using root `CONTEXT.md` and `docs/adr/`. See `docs/agents/domain.md`.

### Nuxt and Pinia

When changing `app/`, `server/`, `shared/`, Nuxt configuration, or Pinia stores, read `docs/agents/nuxt-pinia.md` for the repository's SSR, state, data-fetching, security, accessibility, and testing conventions.
