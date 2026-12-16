# Delivery Roadmap

Last updated: 2026-12-17

GitHub Issues are the source of truth for issue scope, open/closed state,
priority, type, and readiness labels. This document records sequencing,
dependencies, parallel lanes, and maintainer decisions only. Do not copy issue
states or labels here; check the linked issue for current status.

## Batch 1 — Season readiness

Goal: reconcile the real 2026/27 season plan and collect feedback.

| Work                                                                                                                  | Issue                                                              | Depends on / human input                                                                                     |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Reconcile the imported plan against the current manual CSV; resolve scope and data conflicts, then share for feedback | [#85](https://github.com/dyeske61283/gameday-helperplan/issues/85) | Maintainer confirms how to handle CSV-only events, team/fixture mismatches, and shorthand helper assignments |

The plan is already seeded locally and on the shared deployment. The CSV is
hall-specific and includes events not present in the nuLiga-derived plan, so
do not treat it as a wholesale replacement without confirming the scope.

## Batch 2 — Plan editing and safe updates

These remove the friction encountered while editing the live plan.

| Order | Work                                                              | Issue                                                              | Depends on |
| ----- | ----------------------------------------------------------------- | ------------------------------------------------------------------ | ---------- |
| 1     | Add and bulk-manage helper slots in the UI                        | [#90](https://github.com/dyeske61283/gameday-helperplan/issues/90) | None       |
| 2     | Preserve the encryption key when updating an existing shared plan | [#92](https://github.com/dyeske61283/gameday-helperplan/issues/92) | None       |
| 3     | Export the current decrypted remote plan to a local file          | [#94](https://github.com/dyeske61283/gameday-helperplan/issues/94) | None       |

## Batch 3 — Repeatable imports

Resolve data identity and model behavior before making import automation
authoritative.

| Order | Work                                                                  | Issue                                                              | Depends on                                                        |
| ----- | --------------------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------- |
| 1     | Define stable member identity/alias behavior for imports              | [#97](https://github.com/dyeske61283/gameday-helperplan/issues/97) | Decide how ambiguous source IDs and name-only matches are handled |
| 2     | Decide how one day with multiple venues is represented                | [#98](https://github.com/dyeske61283/gameday-helperplan/issues/98) | Maintainer product decision                                       |
| 3     | Implement validated, idempotent plan import/upsert                    | [#91](https://github.com/dyeske61283/gameday-helperplan/issues/91) | #97 identity semantics; preserve manual edits and assignments     |
| 4     | Turn the checked-in nuLiga scripts into a tested one-command pipeline | [#99](https://github.com/dyeske61283/gameday-helperplan/issues/99) | #91, #97, #98                                                     |

The nuLiga learning log is
[`dev-docs/nuliga-import-log.md`](../../dev-docs/nuliga-import-log.md). Keep
snapshots, generated plans, rosters, and personal data out of Git; pipeline
tests must use synthetic fixtures.

## Batch 4 — CLI, docs, and feedback polish

| Work                                                                                          | Issue                                                              | Depends on                   |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ---------------------------- |
| Decide whether bulk CLI operations are still needed alongside UI bulk editing and plan import | [#93](https://github.com/dyeske61283/gameday-helperplan/issues/93) | #90 scope; #91 import design |
| Document the complete plan schema and settled import/time/location semantics                  | [#95](https://github.com/dyeske61283/gameday-helperplan/issues/95) | #91 and #98                  |
| Improve actionable CLI errors for IDs, timestamps, and role scope                             | [#96](https://github.com/dyeske61283/gameday-helperplan/issues/96) | None                         |

## Existing product work

Keep the established dependency order:

1. Deletion-reference guards and localized errors, [#78](https://github.com/dyeske61283/gameday-helperplan/issues/78).
2. Public UI localization, [#44](https://github.com/dyeske61283/gameday-helperplan/issues/44), then editorial review, [#86](https://github.com/dyeske61283/gameday-helperplan/issues/86).
3. UX/navigation work: [#52](https://github.com/dyeske61283/gameday-helperplan/issues/52), [#53](https://github.com/dyeske61283/gameday-helperplan/issues/53), [#54](https://github.com/dyeske61283/gameday-helperplan/issues/54), [#55](https://github.com/dyeske61283/gameday-helperplan/issues/55), [#59](https://github.com/dyeske61283/gameday-helperplan/issues/59), and [#61](https://github.com/dyeske61283/gameday-helperplan/issues/61).
4. Helperturf visual alignment, [#22](https://github.com/dyeske61283/gameday-helperplan/issues/22), after localization keys stabilize.

## Platform track — Hosting migration

Independent of the product batches; the deadline is the constraint.

| Phase | Work                                                                      | Issue                                                              | Human decision                        |
| ----- | ------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------- |
| 0     | Evaluate Cloudflare, Fly.io and one alternative; PoC, cost and ops matrix | [#83](https://github.com/dyeske61283/gameday-helperplan/issues/83) | Choose platform and accept trade-offs |
| 1     | Migrate to the chosen platform                                            | [#83](https://github.com/dyeske61283/gameday-helperplan/issues/83) | Approve cutover and domain changes    |

Target: platform decision by the end of January 2027, migration complete before
April 2027.

## Human workload

- Confirm CSV reconciliation scope and any ambiguous fixture/helper mappings for #85.
- Ask stakeholders for feedback on the reconciled plan.
- Decide the product questions in #97 and #98.
- Review German copy and visual direction where the linked issues request it.
- Choose the hosting platform for #83.

Issues #25, #23, #31, and #30 remain deferred until season readiness and
correctness work are further along. Their current status and labels are on
GitHub.
