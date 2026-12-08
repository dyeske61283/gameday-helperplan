# Delivery Roadmap

Last updated: 2026-12-08

GitHub Issues are the source of truth for scope and status. Each batch has a
GitHub milestone. This document records the agreed order, dependencies,
parallel lanes, and where the maintainer must make a decision or do the work.

## Just completed

| Work                   | Issue | State  |
| ---------------------- | ----- | ------ |
| Dirty-state protection | #75   | Merged |
| Schedule creator       | #74   | Merged |
| Calendar feeds         | #76   | Merged |

## Batch 1 — Season readiness

Goal: put the real 2026/27 season into the tool and collect feedback.

| Work                                                                         | Issue | Agent                                                                                     | Human                                                                   | Depends on |
| ---------------------------------------------------------------------------- | ----- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ---------- |
| Build a real plan from live 26/27 data and reconcile the manual Google Sheet | #85   | Generate the draft from `~/Desktop/nuliga_data/26_27`; map the manual CSV; flag conflicts | Confirm team/season, decide conflicts, share the plan, collect feedback | None       |

Exit: a shareable plan for the active season exists and feedback is requested.

## Batch 2 — Correctness and language foundation

One workstream because these touch the same UI surfaces.

| Order | Work                                                                 | Issue | Agent                               | Human                  | Depends on |
| ----- | -------------------------------------------------------------------- | ----- | ----------------------------------- | ---------------------- | ---------- |
| 1     | Finish deletion-reference guards in setup/UI and localize the errors | #78   | Implement and test                  | Review the UI copy     | None       |
| 2     | Localize all public UI text and enforce key coverage                 | #44   | Migrate strings and add enforcement | German tone review     | #78        |
| 3     | Editorial sweep of English and German copy                           | #86   | Audit, rewrite, remove stale copy   | German native sign-off | #44        |

Exit: no silent delete failures, no hard-coded user-facing text, and both
locales read naturally.

## Batch 3 — UX and navigation

Can run as two lanes after #44 so new copy starts in locale keys.

| Lane | Work                                          | Issue    | Agent                            | Human            |
| ---- | --------------------------------------------- | -------- | -------------------------------- | ---------------- |
| A    | Plan-aware navigation and cockpit entry       | #52, #59 | Implement as one change          | Review           |
| A    | Assignment save controls reflect actual state | #53      | Implement                        | Review           |
| B    | Paste a shared plan link on the start page    | #55      | Implement                        | Review           |
| B    | Bounded calendar with month navigation        | #61      | Implement                        | Review           |
| B    | Collapsible setup sections and share action   | #54      | Implement                        | Review           |
| C    | Helperturf visual alignment                   | #22      | Compare, then implement the gaps | Visual direction |

Exit: schedule, cockpit, assignments and setup are one step apart and usable
on mobile.

## Platform track — Hosting migration

Independent of the product batches; the deadline is the constraint.

| Phase | Work                                                                      | Issue | Agent                                                       | Human                                         |
| ----- | ------------------------------------------------------------------------- | ----- | ----------------------------------------------------------- | --------------------------------------------- |
| 0     | Evaluate Cloudflare, Fly.io and one alternative; PoC, cost and ops matrix | #83   | Run PoCs and record evidence                                | Choose the platform and accept the trade-offs |
| 1     | Migrate to the chosen platform                                            | #83   | Implement adapter, live updates, data migration and cutover | Approve cutover and domain changes            |

Phase 0 must finish before migration issues are cut. Target: decision by the
end of January 2027, migration complete before April 2027.

## Fan-out now

Recommended concurrent lanes:

1. **Season plan** — #85, human-led with agent help.
2. **Correctness** — #78 → #44 → #86, one agent stream.
3. **Platform evaluation** — #83 Phase 0, one agent stream; human decision at the end.

That is two agent streams plus the season-plan work. Add the UX lane only after
issue #44 lands. Do not run #44 and #86 in parallel; #86 depends on stable keys.

## Human workload

| Gate                                                | Who                        | Why                                      |
| --------------------------------------------------- | -------------------------- | ---------------------------------------- |
| Confirm season/team and Google Sheet reconciliation | Maintainer                 | Product decisions the agent cannot infer |
| Share plan and collect feedback                     | Maintainer                 | Stakeholder access                       |
| German copy review                                  | German-speaking maintainer | Tone and natural phrasing                |
| Platform choice                                     | Maintainer                 | Cost/ops trade-off                       |
| Visual direction for #22                            | Maintainer                 | Design judgement                         |

Everything else is agent-implementable with normal review.

## Not in this roadmap yet

Issues #25, #23, #31 and #30 are deferred until the season plan and correctness work
are done.
