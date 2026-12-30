# Immediate Duty Assignment and Gameday Completion

**Status:** accepted

Claiming an open eligible duty is immediately binding and requires no approval. The assigned helper team receives prominent self-claim presentation, while eligible club-wide members may also claim; helper-team membership is a preference, not a hard eligibility gate. Because people are not expected to check in or confirm duties, an assigned duty becomes completed after the gameday closing time. Swaps and replacement requests, including approval by the receiving party, are superseded by ADR 0013: organizer-proposed season assignments require helper confirmation, and helper-led trade requests are accepted by the receiving helper without organizer approval. Immediate claiming and time-based completion remain unchanged.

**Consequences:**

- Capability requirements remain hard claim constraints.
- Assignment and completion must remain distinct lifecycle states.
- Completion timing can be adjusted after feedback from the first users.
- A full swap history and request model are not required for the current slice.

**Implementation decision:**

- Slots persist `assignmentStatus` as `OPEN`, `ASSIGNED`, `COMPLETED`, or `CANCELLED`; legacy occupancy is migrated to `OPEN` or `ASSIGNED` when plans are loaded.
- Current `SeasonPlan` schema version is 2. The v0/v1 → v2 migration adds `assignmentStatus` based on occupancy and defaults missing match/gameday `slots` to `[]`; decrypted plans are migrated and validated on the client before becoming active.
- The legacy `helperTeamId: "club-wide"` sentinel means "no responsible team". It is dropped when any plan is parsed (whatever its schema version), so existing plans show and edit as having no helper team rather than referencing a missing team.
- Timestamp fields accept stored epoch milliseconds and ISO date-time strings (the latter are produced when serialized `Date` values are saved). Empty club email/homepage values are valid during initial setup.
- Current-schema validation is strict: unexpected fields are rejected rather than silently dropped on a later save.
- Changes to the plan Zod schema must review/update its schema snapshot, supported migration(s), and legacy fixture. Run `pnpm test:plan-schema` locally; the same test runs in CI.
- Capability eligibility is evaluated from `Role.requiredSkillId` and `Member.skillIds` by the shared domain predicate used by both manual and automatic assignment.
- Completion is a deterministic domain transition after a gameday's closing time. Check-in remains legacy data and is not used to determine completion.

**Implementation State:** implemented for schema v0/v1 → v2. Swap and
replacement behavior is decided in ADR 0013; implementation is pending in
issues #117 and #118.
