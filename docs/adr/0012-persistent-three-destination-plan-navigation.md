# Persistent Three-Destination Plan Navigation

**Status:** accepted

## Context

ADR 0006 established the plan-scoped route tree and made the schedule the plan
entrypoint. ADR 0010 then hid management behind an optional Edit mode. Feedback
after #85 found the cockpit hard to reach, primary actions hard to find, and
language/theme controls more prominent than the work helpers and organizers
actually do.

## Decision

Plan navigation has three persistent, separately routed primary destinations,
all reachable in one action from the plan shell:

- **Club fixtures** (`/plans/:planId`) — the shared-plan landing page.
- **Helper cockpit** (`/plans/:planId/cockpit`) — the selected person's
  personal match-day and duty view.
- **Organizer control panel** — plan-scoped organizer surface under
  `/plans/:planId/...` for assignments, readiness, and follow-up.

The organizer control panel is visible to everyone. Like the rest of the
prototype it is a UX grouping, not an authorization boundary (ADR 0003).

The top-right primary control is the selected-person switcher. Selected-member
state stays locally remembered per plan, can be changed freely, and may be
used to inspect another person's cockpit. No authentication or identity check
is introduced.

Language and theme follow system defaults unless the person chooses otherwise
and live in a secondary menu rather than primary header chrome. Search covers
both fixtures and people. Switching destinations changes the available actions
as well as the displayed information: each view presents the actions that
belong to that job.

This decision supersedes ADR 0010's optional Edit-mode gate and amends ADR
0006's navigation grouping. ADR 0006's plan-scoped route tree, nested resource
paths, and `#key=` fragment contract remain in force. Exact organizer route
naming remains an implementation detail within that contract; preserve
existing deep links that remain applicable.

## Rejected Alternatives

- **Keeping management behind optional Edit mode (ADR 0010).** It adds a step
  to the two most frequent organizer and helper workflows and makes the
  organizer panel look like a privileged mode.
- **Global prototype routes (ADR 0006 rejected alternatives).** They lose plan
  and key context.
- **Authentication-gated organizer access.** Out of current product scope;
  selected-member state is convenience, not identity.

## Consequences

- The plan shell exposes persistent one-tap navigation on desktop and mobile.
- The selected-person switcher replaces language/theme as the top-right
  primary control; language/theme move to a secondary menu.
- Search entries for people and fixtures need accessible destinations that
  preserve plan and key context.
- View actions must be reviewed alongside view content so stale or
  inappropriate controls do not leak across destinations.
- Related existing issues may be superseded or narrowed; implementation is
  tracked in the navigation issue.

## Implementation State

Implemented in #115. The plan shell exposes persistent club-fixtures, helper
cockpit, and organizer control panel destinations with a top-right avatar menu
for language/theme preferences and explicit selected-person changes through a
shared searchable/team-filtered chooser also used from the cockpit. The selected
person and the cockpit being viewed are separate: search and duty
links open a person cockpit without silently changing the per-plan selection.
The organizer panel lives at `/plans/:planId/organizer`, fixture creation lives
on `/plans/:planId/assignments`, and assignments, teams, and setup link back to
the organizer. Supersedes ADR 0010; route-scoping and key handling from ADR 0006
remain implemented.
