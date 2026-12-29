# Delivery Roadmap

Last updated: 2026-12-29

GitHub Issues are the source of truth for issue scope, open/closed state,
priority, type, and readiness labels. This document records sequencing,
dependencies, parallel lanes, and maintainer decisions only. Do not copy issue
states or labels here; check the linked issue for current status.

## Product focus

The core promise is that helpers know their upcoming fixtures and
responsibilities and whether they can attend, organizers coordinate
asynchronously with less effort and chasing, and match days run smoothly. The
club/match hub is a value-add, not the core promise, and should not be promoted
above helper and organizer flows. The key success signal is organizer time
saved. The latest feedback found no major product area missing; the sequence
below prioritizes navigation simplification first, then season
assignment/confirmation and the helper experience.

## Batch 1 — Navigation and calendar simplification (first product priority)

Goal: make the common helper and organizer tasks obvious and one tap away
before adding more workflows.

| Order | Work                                                                                                      | Issue                                                              | Depends on / constraints                                                                                  |
| ----- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| 1     | Simplify plan navigation around persistent club-fixtures, cockpit, and organizer destinations (ADR 0012)  | [#115](https://github.com/dyeske61283/gameday-helperplan/issues/115) | First product priority; supersedes ADR 0010; unblocks organizer panel placement for #117                |
| 2     | Return the brand and page back controls to the active plan's club fixtures                                | [#52](https://github.com/dyeske61283/gameday-helperplan/issues/52)   | Unblocked (#28 closed); keep consistent with #115 and ADR 0012                                            |
| 3     | Fix calendar selection scrolling to the correct gameday in the timeline                                  | [#116](https://github.com/dyeske61283/gameday-helperplan/issues/116) | Independent bug; do not fold into calendar redesign                                                       |
| 4     | Keep the calendar bounded, scrollable, adaptive, with Today and fixture-detail taps                      | [#61](https://github.com/dyeske61283/gameday-helperplan/issues/61)   | Calendar product change; distinct from #116                                                               |

## Batch 2 — Season readiness and helper commitments

Goal: let organizers bulk assign a season, collect helper confirmations and
see readiness gaps without chasing; give helpers a personal match-day view and
calendar. This is the other major unmet need, sequenced after navigation.

| Order | Work                                                                                                      | Issue                                                              | Depends on / constraints                                                                                  |
| ----- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| 1     | Manage helper slots for gamedays and matches in the UI                                                    | [#90](https://github.com/dyeske61283/gameday-helperplan/issues/90)   | Supplies configured duties for season auto-assignment                                                     |
| 2     | Build helper cockpit and personal calendar around duties and playing fixtures                             | [#119](https://github.com/dyeske61283/gameday-helperplan/issues/119) | Uses cockpit destination from #115; ADR 0009 calendar update; can parallel #90                           |
| 3     | Bulk auto-assign a season, collect helper confirmations, deadlines, readiness overview and gaps           | [#117](https://github.com/dyeske61283/gameday-helperplan/issues/117) | #90 slots, #115 organizer panel, #119 cockpit foundation; ADR 0013; no email/push                        |
| 4     | Helper trade requests with explicit recipient acceptance                                                  | [#118](https://github.com/dyeske61283/gameday-helperplan/issues/118) | #117; ADR 0013; requires maintainer answers on open trade scenarios before agent-ready                     |

## Batch 3 — Club/match hub (value-add)

Goal: provide a useful hub and jump-off links around match essentials and
match-day tools without displacing core helper/organizer flows.

| Order | Work                                                                                                      | Issue                                                              | Depends on / constraints                                                                                  |
| ----- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| 1     | Add club and match hub with official-source match-report links and external destination links             | [#121](https://github.com/dyeske61283/gameday-helperplan/issues/121) | Match report is the first hub capability; follow ADR 0012 navigation priority                             |
| 2     | Add external-powered live match tracking view                                                             | [#120](https://github.com/dyeske61283/gameday-helperplan/issues/120) | ADR 0015; provider/data-feed decision needed (NuLiga now; Handball360/handball.net and iSquad likely next); relates to #83 |

## Batch 4 — Repeatable imports

Decision: NuLiga fixture import is in scope (ADR 0014); conflicts are shown as
a review/diff for organizer decision and manual edits are never silently
overwritten.

| Order | Work                                                                                                      | Issue                                                              | Depends on                                                                                                |
| ----- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| 1     | Give members a stable external identity for imports                                                       | [#97](https://github.com/dyeske61283/gameday-helperplan/issues/97)   | Resolve ambiguous source IDs and name-only match policy                                                   |
| 2     | Decide how same-day multi-location gamedays are modelled                                                  | [#98](https://github.com/dyeske61283/gameday-helperplan/issues/98)   | Maintainer product decision; blocks reviewed import and pipeline                                          |
| 3     | Implement validated, idempotent plan import/upsert                                                        | [#91](https://github.com/dyeske61283/gameday-helperplan/issues/91)   | #97 identity semantics; preserve manual edits and assignments                                             |
| 4     | Add organizer-reviewed NuLiga fixture import with diff and conflict resolution                            | [#122](https://github.com/dyeske61283/gameday-helperplan/issues/122) | #91, #97, #98, #99; ADR 0014; CLI/automation parity                                                       |
| 5     | Turn the checked-in nuLiga scripts into a tested one-command pipeline                                     | [#99](https://github.com/dyeske61283/gameday-helperplan/issues/99)   | #91, #97, #98, #122                                                                                       |

The nuLiga learning log is
[`dev-docs/nuliga-import-log.md`](../../dev-docs/nuliga-import-log.md). Keep
snapshots, generated plans, rosters, and personal data out of Git; pipeline
tests must use synthetic fixtures.

## Batch 5 — CLI, docs, and feedback polish

Decision: the CLI automation seam is valued and UI/CLI workflow parity is
required; do not discard automation use. New bulk workflows should expose
shared domain operations through both UI and CLI.

| Work                                                                                          | Issue                                                              | Depends on / constraints                                                                                  |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| Add bulk duty and helper-team operations to the CLI with UI/CLI parity                        | [#93](https://github.com/dyeske61283/gameday-helperplan/issues/93)   | Accepted; coordinate with #90 and #117 shared domain operations                                           |
| Document the complete plan schema and settled import/time/location semantics                 | [#95](https://github.com/dyeske61283/gameday-helperplan/issues/95)   | #91 and #98                                                                                               |
| Improve actionable CLI errors for IDs, timestamps, and role scope                             | [#96](https://github.com/dyeske61283/gameday-helperplan/issues/96)   | None                                                                                                      |
| Reconcile stale product documentation with the new decisions                                  | [#102](https://github.com/dyeske61283/gameday-helperplan/issues/102) | Must reflect trades, NuLiga import, live tracking, progress visibility, and navigation changes            |

## Existing product work

Keep the established dependency order:

1. Public UI localization, [#44](https://github.com/dyeske61283/gameday-helperplan/issues/44), then
   editorial review, [#86](https://github.com/dyeske61283/gameday-helperplan/issues/86).
2. Remaining UX polish: [#53](https://github.com/dyeske61283/gameday-helperplan/issues/53),
   [#54](https://github.com/dyeske61283/gameday-helperplan/issues/54),
   [#55](https://github.com/dyeske61283/gameday-helperplan/issues/55),
   [#56](https://github.com/dyeske61283/gameday-helperplan/issues/56),
   [#58](https://github.com/dyeske61283/gameday-helperplan/issues/58), and
   [#69](https://github.com/dyeske61283/gameday-helperplan/issues/69). #52 and #61 moved to
   Batch 1; #59 is superseded by #115.
3. Helperturf visual alignment, [#22](https://github.com/dyeske61283/gameday-helperplan/issues/22), after
   localization keys stabilize and re-checked against the ADR 0012 navigation direction.

Issues #25, #23, #31, #30, #104, #105, and #106 remain deferred until season
readiness and correctness work are further along. Their current status and
labels are on GitHub.

## Platform track — Hosting migration

Independent of the product batches; the deadline is the constraint. Decision
weighting (ADR 0011): cost and operational proof dominate; zero cost is
preferred, a small fixed cost is acceptable if it materially reduces
operational problems, and portability matters little. Live-tracking provider
transitions should inform integration planning.

| Phase | Work                                                                      | Issue                                                              | Human decision                                                                                                          |
| ----- | ------------------------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| 0     | Evaluate Cloudflare, Fly.io and one alternative; PoC, cost and ops matrix | [#83](https://github.com/dyeske61283/gameday-helperplan/issues/83)   | Choose platform from realistic cost/limits/ops evidence and accept trade-offs; note live-tracking provider transitions |
| 1     | Migrate to the chosen platform                                            | [#83](https://github.com/dyeske61283/gameday-helperplan/issues/83)   | Approve cutover and domain changes                                                                                      |

Target: platform decision by the end of January 2027, migration complete before
April 2027.

## Human workload

- Choose the hosting platform for #83 from Phase 0 cost/limits/ops evidence
  (cost and ops dominate; small fixed cost acceptable if it reduces problems).
- Decide trade edge cases in #118 before it becomes agent-ready.
- Decide the same-day multi-location model in #98 (blocks reviewed NuLiga
  import) and the import identity/alias policy in #97.
- Decide live-tracking provider/data access and embed-vs-API approach in #120;
  note likely transition from NuLiga to Handball360/handball.net and iSquad.
- Confirm stakeholder sharing/feedback completion for #85.
- Review German copy and visual direction where the linked issues request it.

## What agents can pick up next

- Start with navigation simplification: #115 first, with #52 and the calendar
  scroll bug #116 alongside or immediately after; then calendar layout #61.
- After navigation, unblock season readiness: #90 and #119, then #117; keep
  #118 parked until maintainer answers are recorded.
- CLI/docs work can proceed in parallel where independent: #93, #96, and #95
  once schema semantics settle.
- Hosting Phase 0 evidence for #83 can proceed independently of product
  batches.
