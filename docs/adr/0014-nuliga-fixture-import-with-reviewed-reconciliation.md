# NuLiga Fixture Import with Reviewed Reconciliation

**Status:** accepted

## Context

Schedule import was left undecided in #103 and older docs described NuLiga
import as deferred. Feedback after #85 makes NuLiga fixture import desired,
while the live 2026/27 plan contains manual edits, assignments, and
reconciled hall/helper decisions that must survive. Re-running an import that
silently overwrote those changes would lose work.

## Decision

- NuLiga fixture import is in product scope. The current source is NuLiga; the
  import source mapping may need to adapt as providers change.
- Imports are reviewed before they change the shared plan. The import produces
  a review/diff of additions, updates, and conflicts; the organizer decides how
  conflicts are resolved.
- Manual edits, assignments, custom helper names, and manual members are never
  overwritten silently.
- Re-running an import is idempotent and does not duplicate entities. Member
  identity, ambiguous names, and same-day multi-location representation follow
  the decisions in #97 and #98.
- The reviewed import and its automation share the same domain operations:
  the CLI may expose dry-run/JSON reports and explicit non-interactive
  resolution, while the UI presents the organizer review.

## Rejected Alternatives

- **Silent upsert/overwrite.** Fast to automate, but contradicts the existing
  manual plan and can silently destroy assignments and organizer decisions.
- **Keeping NuLiga import deferred.** The maintainer explicitly wants fixture
  import for the active season workflow.

## Consequences

- The plan needs a non-destructive import/reconciliation path and organizer
  review UI in addition to the existing import/upsert foundations (#91, #97,
  #98, #99).
- Import tests use synthetic fixtures only; no personal data, snapshots, or
  share keys in Git.
- Documentation and CLI semantics must describe conflict resolution and
  preservation rules.

## Implementation State

Decision recorded 2026-12-29 via #103. Implementation pending; tracked in the
follow-up reviewed-import issue and dependencies #91, #97, #98, #99.
