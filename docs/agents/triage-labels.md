# Triage Labels

| Canonical role    | GitHub label      | Meaning                                  |
| ----------------- | ----------------- | ---------------------------------------- |
| `needs-triage`    | `needs-triage`    | Maintainer needs to evaluate this issue  |
| `needs-info`      | `needs-info`      | Waiting on reporter for more information |
| `ready-for-agent` | `ready-for-agent` | Fully specified and ready for an agent   |
| `ready-for-human` | `ready-for-human` | Requires human implementation            |
| `wontfix`         | `wontfix`         | Will not be actioned                     |

## Issue type and priority

GitHub's existing type labels are `bug`, `enhancement`, `documentation`, and
`question`. They describe the kind of issue, not whether work is ready to
start. Readiness is represented separately by the labels above.

Priority is represented by the GitHub labels `dex:priority-0` through
`dex:priority-4`. GitHub issue state and labels are canonical; roadmap
documents record ordering and dependencies, not a second copy of state.

There are no dedicated `research`, `design-decision`, or `implementation`
labels yet. Add task-type labels only if a real triage or workflow (for example
Wayfinder) needs that distinction; don't overload readiness or priority labels.
