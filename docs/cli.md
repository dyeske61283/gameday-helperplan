# Helperplan Maintainer CLI

The `helperplan` command operates on a decrypted `SeasonPlan` through the same
domain operations as the web app. It is intended for maintainers and agents
who need to inspect plans, script isolated local simulations, or mutate a
shared remote plan.

## Requirements

- Node.js 24+ (the repository toolchain; Node strips TypeScript types directly).
- Run commands from the repository after `pnpm install`, or link the package:

```bash
pnpm install
pnpm link --global
helperplan --help
```

The executable is `cli/helperplan.ts` and is also declared as the package `bin`
entry.

## Plan Source

Choose exactly one source for every command:

```bash
# Local, decrypted SeasonPlan JSON
helperplan teams list --file ./season-plan.json

# Remote encrypted shared plan
HELPERPLAN_URL="https://example.com/plans/<planId>#key=<key>" helperplan teams list
```

`--file` and `HELPERPLAN_URL` are mutually exclusive. The remote URL must
contain a `/plans/<planId>` or `/api/<planId>` path and the decryption key in
the `#key=` fragment. The key is never printed and is never part of argv.

Read-only commands never write to the plan source. Local mutations are
validated first and written through an atomic same-directory replace. Remote
mutations encrypt the migrated plan and save through the existing blob API
with `expectedRevision`. A `409` response becomes the stable `CONFLICT` error;
the CLI never retries or overwrites automatically.

A remote mutation uses the same grammar:

```bash
HELPERPLAN_URL="https://example.com/plans/<planId>#key=<key>" \
  helperplan teams add --name "Remote Team" --json
```

The command prints only the compact result. If another writer changed the plan
first, the command exits nonzero with `CONFLICT` and leaves both the remote plan
and your intended change untouched.

## Command Grammar

```text
helperplan <entity> <add|list|show|edit|delete> [id] [options]
helperplan <entity> duties <add|list|show|edit|delete> <parentId> [dutyId] [options]
helperplan <plan-action> [options]
helperplan plan export --out <path>
helperplan remote update --url <shared-url> --file <path>
```

Use `--now <ISO timestamp>` for deterministic timestamps and completion runs.
Use `--json` for stable machine-readable output, `--yes` to skip delete
confirmation, and `--help` for the full option list. Gameday dates and closing
times are floating wall-clock values, so completion comparisons use the host
timezone; set `TZ` (for example `TZ=Europe/Berlin`) when running the same
simulation on different machines.

### Plan and club

```bash
helperplan plan show --file plan.json
helperplan plan edit --season "2027/2028" --file plan.json
helperplan plan export --out season.json --file plan.json
helperplan club show --file plan.json
helperplan club edit --name "TSV Muster" --contact-email "club@example.com" --file plan.json
```

`club` is a singleton, so `club add` and `club delete` are unsupported.

`plan export --out <path>` writes the decrypted plan to a local file through
an atomic same-directory replace. It never writes to the plan source, and
`rev` and `lastUpdated` stay as loaded, so a legacy plan is migrated to the
current schema version in the exported file only. `--json` follows the
standard shape, with `result` carrying the absolute `path`, `rev`, and
`schemaVersion`:

```json
{ "command": "plan export", "result": { "path": "/abs/season.json", "rev": 3, "schemaVersion": 2 } }
```

### Entity CRUD

```bash
helperplan teams add --name "Men 1" --league "Bezirksliga" --file plan.json
helperplan teams list --file plan.json
helperplan teams show <teamId> --file plan.json
helperplan teams edit <teamId> --name "Men Senior" --file plan.json
helperplan teams delete <teamId> --file plan.json --yes

helperplan members add --name "Alice" --team-ids <teamId> --skill-ids <skillId> --file plan.json
helperplan members edit <memberId> --skill-ids <skillId1>,<skillId2> --file plan.json

helperplan skills add --name "Referee license" --file plan.json

helperplan config roles add --name "Referee" --scope match --required-skill <skillId> --file plan.json
helperplan config locations add --name "Main Hall" --link "https://maps.example" --file plan.json
helperplan roles list --file plan.json          # alias for config roles
helperplan locations list --file plan.json      # alias for config locations

helperplan gamedays add --date 2026-11-01 --location <locationId> \
  --opening-time 16:00 --closing-time 21:00 --file plan.json
helperplan matches add --time 2026-11-01T18:00:00.000Z \
  --home-team <teamId> --away-team "Visitors" --helper-team <teamId> --file plan.json
```

Edits are partial: only supplied options change. Supplying an empty optional
value clears it, for example `--league ""`. New entities receive generated IDs.
Reference validation rejects unknown teams, skills, locations, roles, matches,
and members before writing.

`gamedays edit --match-ids <a,b>` links matches to a gameday. Delete guards
reject teams, members, skills, locations, roles, matches, gamedays, and duties
that are still referenced or occupied. Resolve the reported references first;
the CLI never detaches or cascades.

To remove a scheduled match or gameday, unlink the match first, then delete it,
then delete the now-empty gameday:

```bash
helperplan gamedays edit <gamedayId> --match-ids "" --file plan.json
helperplan matches delete <matchId> --file plan.json --yes
helperplan gamedays delete <gamedayId> --file plan.json --yes
```

Unassign assigned or completed duties before deleting a member, match, gameday,
or duty.

### Duties

Duties live under a gameday or a match:

```bash
helperplan gamedays duties list <gamedayId> --file plan.json
helperplan gamedays duties add <gamedayId> --role <gamedayRoleId> --file plan.json
helperplan gamedays duties edit <gamedayId> <dutyId> --role <roleId> --file plan.json
helperplan gamedays duties delete <gamedayId> <dutyId> --file plan.json --yes

helperplan matches duties list <matchId> --file plan.json
helperplan matches duties add <matchId> --role <matchRoleId> --file plan.json
```

The role scope must match the parent: a `gameday` role only accepts gameday
duties and a `match` role only accepts match duties. Occupied duties cannot be
edited or deleted. Unassign assigned duties first; unassign also resets a
completed duty to `OPEN` so it can be edited, deleted, or cleaned up.

### Plan actions

```bash
helperplan validate --file plan.json

helperplan assign --match <matchId> --duty <dutyId> --member <memberId> --file plan.json
helperplan assign --gameday <gamedayId> --duty <dutyId> --member <memberId> --file plan.json
helperplan unassign --match <matchId> --duty <dutyId> --file plan.json
helperplan unassign --gameday <gamedayId> --duty <dutyId> --file plan.json

helperplan auto-assign match <matchId> --file plan.json
helperplan auto-assign match <matchId> --no-balance-duty-counts --no-exclude-conflicts --file plan.json
helperplan complete-assignments --file plan.json --now 2026-11-02T12:00:00.000Z
```

Direct assignment requires an open duty and an eligible member, and it refuses
to replace an existing assignment. Unassign first, then assign. Capability
requirements from `Role.requiredSkillId` are hard constraints. Auto-assignment
remains match-scoped. Completion is an explicit command, never a side effect of
`list`, `show`, or `validate`.

`validate` accepts legacy plans, reports the migrated schema version, and
checks referential integrity without writing the file. It exits nonzero with
`VALIDATION` when references are broken.

### Remote update

Push a local decrypted plan file to an existing shared plan without changing
the encryption key, so the original link keeps decrypting the new revision:

```bash
helperplan remote update --url "https://example.com/plans/<planId>#key=<key>" --file plan.json
```

The URL supplies the plan id and key; the file supplies the new content. The
command fetches the current revision, verifies the key by decrypting the stored
blob (a wrong key is rejected before anything is written), validates plan
references, encrypts the file with the same key, and saves through the blob API
with `expectedRevision`. The local file's `id` is replaced with the URL's plan
id. `--url` may be omitted when `HELPERPLAN_URL` is set. `--json` follows the
standard `{ "command": "remote update", "result": { ... } }` shape, with
`result` carrying `planId`, `revision`, and `url`.

Export and remote update are inverses: exporting a remote plan, validating the
file, and pushing it back leaves the plan unchanged, and exporting again yields
a byte-identical file. To update an existing plan without the shared link, use
the seed script instead:

```bash
SEED_BASE_URL=https://example.com SEED_PLAN_KEY=<key> pnpm seed:plan
```

## Output and Exit Codes

Human-readable output is the default. `--json` writes exactly one object to
stdout:

```json
{ "command": "teams add", "result": { "id": "team-1a2b3c4d", "name": "Men 1", "isManual": true, "updatedAt": "2026-10-25T12:00:00.000Z" } }
```

Lists return arrays, shows return the entity, mutations return a compact result
(adds include the new entity and ID), deletes return `{ "id": "..." }`, and
plan actions return their summary. Errors always go to stderr and exit nonzero:

```json
{ "error": { "code": "REFERENCE_CONFLICT", "message": "Cannot delete team team-1: referenced by member member-1 (teamIds)" } }
```

Without `--json`, errors use `helperplan: <CODE>: <message>`. Stable codes
include `USAGE`, `INVALID_OPTION`, `MISSING_PLAN_SOURCE`,
`CONFLICTING_PLAN_SOURCE`, `MALFORMED_JSON`, `INVALID_PLAN`, `NOT_FOUND`,
`REFERENCE_CONFLICT`, `INVALID_STATE`, `VALIDATION`, `CONFLICT`,
`REMOTE_ERROR`, `IO_ERROR`, and `CONFIRMATION_REQUIRED`.

Deletes prompt on a terminal. Automation must pass `--yes`; when stdin is not a
terminal, a delete without `--yes` fails with `CONFIRMATION_REQUIRED` and
writes nothing.

## Isolated Local Season Simulation

```bash
cp test/fixtures/legacy-plan-v1.json /tmp/plan.json
CLI="helperplan --file /tmp/plan.json --json --now 2026-10-25T12:00:00.000Z"

$CLI skills add --name "Referee license"
$CLI config roles add --name "Referee" --scope match --required-skill <skillId>
$CLI teams add --name "Men 1"
$CLI teams add --name "Helper Team"
$CLI members add --name "Alice" --team-ids <helperTeamId> --skill-ids <skillId>
$CLI config locations add --name "Main Hall"
$CLI matches add --time 2026-11-01T18:00:00.000Z --home-team <teamId> \
  --away-team "Visitors" --helper-team <helperTeamId>
$CLI gamedays add --date 2026-11-01 --location <locationId> --closing-time 18:00 \
  --match-ids <matchId>
$CLI matches duties add <matchId> --role <roleId>
$CLI auto-assign match <matchId>
$CLI complete-assignments --now 2026-11-02T12:00:00.000Z
$CLI plan show
```

Every command is a separate process and reads the latest file, so the sequence
is safe to run from a shell script or an agent loop.

## Remote Conflict Recovery

A remote mutation after another writer saved the plan fails without writing:

```text
helperplan: CONFLICT: Remote plan changed since it was loaded (current revision 8); reload and retry
```

Reload the plan (for example with `helperplan plan show`) to get the current
revision, reapply the intended change, and run the command again. The CLI does
not retry, merge, or overwrite automatically.

## Shell Completions

Static Bash and zsh completions are in `completions/`. They complete commands,
actions, and option names, but not entity IDs.

Bash:

```bash
# one-off
source completions/helperplan.bash

# persistent for the current user
mkdir -p ~/.local/share/bash-completion/completions
cp completions/helperplan.bash ~/.local/share/bash-completion/completions/helperplan
```

zsh:

```bash
# one-off
source completions/_helperplan

# persistent: copy to a directory already on $fpath
mkdir -p ~/.zsh/completions
cp completions/_helperplan ~/.zsh/completions/_helperplan
# add this before compinit if ~/.zsh/completions is not already in fpath
fpath=(~/.zsh/completions $fpath)
autoload -Uz compinit && compinit
```

## Out of Scope

Swaps, replacement requests, authentication, remote plan administration, plan
deletion, and legacy check-in commands are not exposed.
