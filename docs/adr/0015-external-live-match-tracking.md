# External-Powered Live Match Tracking

**Status:** accepted

## Context

The club/match hub includes live match tracking as a useful capability, but
the club already has external match data. Feedback after #85 explicitly
rejects native manual score entry and wants an external-powered in-app view.
NuLiga is the current source, but a transition next season to Handball360 /
handball.net and iSquad is likely, so integration planning must tolerate
provider change.

## Decision

- Live match tracking is an external-powered, read-only in-app view. Do not add
  native manual score entry or a manual-entry fallback.
- When provider data is available, show a full match timeline in the in-app
  view within the shared-plan access model (no accounts per ADR 0003).
- When no data feed or match data is available, show a simple no-data/default
  match view rather than an error dead end or manual form.
- Keep provider integration behind a replaceable boundary so the current NuLiga
  source can transition to Handball360 / handball.net and iSquad without
  hardcoding provider assumptions into the domain model.
- Provider choice, API/embed suitability, caching, licensing, and hosting
  integration remain open maintainer/implementation questions. Provider
  transitions should inform integration and hosting planning (#83).

## Consequences

- Live tracking is a value-add within the club/match hub, not a core helper or
  organizer workflow; do not promote it above those flows.
- Match reports remain a separate link-first capability pointing to the
  official source.
- The tracking view needs tests for available timeline, unavailable feed,
  empty timeline, and provider boundary behavior.
- Serving or proxying external data must respect the hosting platform's limits
  and secrets/logging rules.

## Implementation State

Decision recorded 2026-12-29. Implementation pending; requires provider and
data-feed decision before an agent-ready brief.
