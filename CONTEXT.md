# Helperplan Context

Helperplan coordinates club fixtures and helper duties. Members see assignments and their status; allocation fairness remains an internal scheduling concern.

## Vocabulary

**Duty**: A helper responsibility attached to a fixture, such as timekeeping, secretary work, ticketing, catering, wiping, or hall supervision.

**Duty progress**: An organizer-facing count of completed duties against an expected duty count. It is a count of duties, not a score, balance, or currency. Member-facing surfaces show duties and status, not completed-duty progress.

**Assignment confirmation**: A helper's explicit acceptance of an organizer-proposed season assignment before the organizer's response deadline. It is a commitment to the duty, separate from gameday completion.

**Trade request**: A helper's request to hand an assigned duty to another eligible helper, either naming a recipient or open to eligible helpers. The receiving helper's explicit acceptance updates the assignment without organizer approval.

**Blocking time**: The internal calendar capacity consumed by a duty, including preparation or buffer time when configured. It is not currently persisted.

**Allocation score**: An internal scheduling signal used to distribute duties fairly. It is not a member balance, reward, ranking, or leaderboard.

**Helper team**: The team initially responsible for staffing a fixture's duties. It influences presentation and allocation preference; it does not prevent an eligible club member from claiming an open duty.

**Member**: A person represented in the club plan. A member may belong to zero or more teams. Authentication identity is a separate, future concern.

**Selected member**: The locally remembered member ID a person chooses for the prototype cockpit. This is a convenience selection, not proof of identity.

## Settled Product Rules

- A valid shared link grants access to the full plan and, for now, editing permissions. There are no user accounts or true identities.
- Sensitive administrative mutations and an exceptional admin-mode activation are future work, not current access controls.
- A person may freely change the selected member at any time; selection has no identity or authorization consequence.
- Claiming an open eligible duty is immediately binding and needs no approval.
- Organizer-proposed season assignments require explicit helper confirmation, individually or all at once. The organizer sets a response deadline; pending confirmations surface as gaps. No email or push notifications are planned; use in-app nudges and easy organizer follow-up.
- A helper unable to serve an assigned duty may request a trade, naming a specific eligible helper or making an open request. The receiving helper must explicitly accept; acceptance alone updates the shared plan and needs no additional organizer approval.
- An assigned duty becomes completed after the gameday closing time. Users are not expected to check in or confirm completion; assignment confirmation is separate from gameday completion.
- Helper-team members receive prominent self-claim presentation. Club-wide eligible members may also claim; helper-team membership is not a hard eligibility gate.
- Capability requirements are hard eligibility constraints. Assignment recommendations prefer the same helper team and qualified candidates first, with an explicit option to widen to all eligible people.
- Allocation scores are calculated internally and need not be persisted. Blocking time is not currently persisted.
- Completed-duty progress is organizer-facing only and must not use points, rewards, balances, or rankings. Member-facing surfaces show duties and status.
- NuLiga fixture import is in scope. Imports present a review/diff for organizer decisions and never silently overwrite manual edits or assignments.
- Live match tracking is an external-powered, read-only in-app view; native manual score entry and manual-entry fallback are not added. When no data is available, show a simple no-data/default match view. Match reports link to the official source.

## Deliberate Deferrals

- Authentication and identity verification.
- Admin mode and permission restrictions for sensitive mutations.
- Email and push notifications.
- Assignment history and an audit trail for trades.
- Final member-category vocabulary and cancellation semantics.
- Final role configuration and quota rules.
- Installable PWA / offline shell; plan URLs are saved directly to the home screen.
