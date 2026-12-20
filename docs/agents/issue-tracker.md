# Issue Tracker: GitHub

GitHub Issues are the single task tracker for this repository. Use session todos for ephemeral breakdown. Do not use dex.

## Task workflow

- Brief: `gh issue create --title "..." --body-file brief.md --label ready-for-agent` (add `--parent N` for sub-issues)
- Claim: `gh issue edit N --add-assignee @me`
- Read: `gh issue view N --comments`
- List: `gh issue list --state open --json number,title,body,labels,comments`
- Progress: `gh issue comment N --body-file update.md`
- Labels: `gh issue edit N --add-label "..."` or `--remove-label "..."`
- Done: PR with `Closes #N`, or `gh issue close N --reason completed --comment "..."`

Infer the repository from `git remote -v`. Label vocabulary: `docs/agents/triage-labels.md`.

## Triage and briefs

Triage writes its Agent Brief as an issue comment. `/to-spec` and `/to-tickets` publish issues labelled `ready-for-agent`.

## Pull Requests As A Triage Surface

PRs as a request surface: no.

## Prototype Work

Prototype PRs and their `prototype/*` branches are evidence, not merge candidates. Keep prototype code out of `main`; retain the branch as a reference and link it from the follow-up implementation issue. Merge architectural decisions as ADRs. Record reversible product or UI choices in the implementation brief instead. Close the prototype PR and issue once the decision and follow-up are recorded.
