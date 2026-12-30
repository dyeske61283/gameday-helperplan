# Season Assignment Confirmation and Helper-Led Trades

**Status:** accepted

## Context

ADR 0004 deferred swaps and replacement requests to version 1.1 and assumed
people are not expected to confirm duties because gameday completion is
time-based. Feedback after #85 identifies season staffing as a major unmet
workflow: organizers need to bulk assign helpers across a season, collect
explicit confirmations, and see gaps before the season starts without chasing
people manually. Helpers also need a path when they cannot serve an assignment.

Assignment confirmation here is commitment to an organizer-proposed season
assignment. It is not gameday check-in or completion; ADR 0004's time-based
completion semantics remain unchanged.

## Decision

- Organizers can bulk auto-assign helpers for a season and choose a response
  deadline. Assignment recommendations prefer the same helper team and
  qualified candidates first, with an explicit option to widen to all eligible
  people. Capability requirements remain hard eligibility constraints.
- Assignments proposed by the organizer require explicit helper confirmation,
  either individually or all at once. A helper sees all essential commitment
  details before confirming.
- Pending confirmation work surfaces as a gap in the organizer control
  panel's readiness overview and per-fixture readiness. There are no email or
  push notifications; reminders are in-app and organizer follow-up is easy.
  Post-deadline handling of still-unconfirmed assignments is not specified
  and must not silently unassign anyone.
- Self-claiming an open duty remains immediately binding and needs no
  confirmation or approval (ADR 0004).
- A helper unable to serve an assigned duty may request a trade, either naming
  a specific eligible helper or as an open request. The receiving helper must
  explicitly accept. That acceptance is sufficient to update the shared plan;
  no additional organizer approval is required.
- Open-request expiry, competing acceptances, post-deadline behavior, and
  other genuinely ambiguous trade cases remain open for maintainer input; do
  not infer them in implementation.

## Consequences

- This supersedes the deferral of swaps and replacement requests in ADR 0004
  and removes that deferral from `CONTEXT.md`. Immediate claiming and
  time-based completion are unchanged.
- The plan model needs explicit confirmation/deadline state and trade-request
  state distinct from duty completion, with schema migration and conflict-safe
  shared-plan updates (ADR 0008).
- Pending confirmations and pending trades are visible gaps for organizers.
- New bulk mutations should live in shared domain operations usable by the UI
  and CLI to preserve UI/CLI workflow parity.
- Follow-up implementation issues: season assignment/confirmation workflow and
  helper trade requests.

## Implementation State

Pending. Decision recorded 2026-12-29; implementation is tracked in issues #117
and #118. Issue #118 remains in maintainer triage for unresolved trade edge
cases.
