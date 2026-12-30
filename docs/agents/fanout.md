# Fan-out: parallel agents in devvm worktrees

Fan-out is **transport, not a process**. The work itself follows this repo's engineering flow:
issue or ticket → implement → code-review → PR. Fan-out only adds how a task is isolated and
driven: one issue per git worktree, one agent per worktree in a devvm VM, one rex session per
task, and a host that reviews and forwards commits to the remote.

## Roles and split

| Where       | Does                                                                                                            |
| ----------- | --------------------------------------------------------------------------------------------------------------- |
| Host        | fetches, creates worktrees, writes the task file, reviews commits, pushes, opens the PR, holds every credential |
| devvm VM    | runs the agent and its tests, installs deps, makes local commits, never pushes                                  |
| Worktree    | `<repo>/.worktrees/<id>-<slug>` on branch `<you>/<id>-<slug>`, branched from current `origin/main`              |
| Task file   | `<repo>/.worktrees/.tasks/<id>.md` — the issue thread (body + comments) plus a short transport footer           |
| rex session | `<id>-<slug>` on the VM's rex server; the agent's terminal, optionally split with logs or a diff                |

## Contracts

- **The issue is the task.** No separate brief or handoff files. Triage writes its Agent Brief
  as an issue comment; `/to-spec` and `/to-tickets` publish issues labelled `ready-for-agent`;
  the host dumps the whole thread into `.worktrees/.tasks/<id>.md` at dispatch. Offline (no
  tracker): write the same file by hand.
- **Dispatch only ready, unblocked work.** `ready-for-agent` issues whose ticket blockers are
  closed — a ticket graph's frontier. Do not dispatch a parent spec or an issue still in triage.
- **One issue, one worktree, one agent, one rex session.** Never share a worktree or branch.
- **Keep one interactive session for the issue.** Start OpenCode in the task's rex terminal
  (`opencode`, or `opencode mini --model <provider/model>` when a model is specified); send
  `/implement` and later review-fix prompts to that same block. Do not start a new rex session
  for each follow-up.
- **Wait on terminal blocks, not sessions.** For headless `opencode run`, save the block ID,
  create the terminal with Rex `--keep-open` when output must remain capturable, wait on the
  block ID, and capture that block. Waiting on a session waits for the session to close.
- **The VM edits, tests and commits; the host pushes.** Agents commit locally in the VM with
  hooks off (`git commit --no-verify`) and never push. The host is the only side that pushes,
  opens PRs and merges.
- **The commit range is the handoff; the PR and CI are the review queue.** The host reads
  `git log origin/main..HEAD` and `git diff origin/main...HEAD` (optionally `/code-review
origin/main` as a read-only pass). No agent-written review panes or approval queues.
- **The host never executes agent-authored code.** Tests, hooks, installs and `verify` run in
  the VM worktree or in CI; the host pushes with `--no-verify`. Agents commit with hooks off
  because hooks live in the tracked tree, share `.git` with the host, and checks belong in the
  VM or CI anyway.
- **Rex is the window, not a stage.** `rex -S <label> ls` / Rex.app under the remote host lists
  every task; `capture` reads one at any time; a diff or log split inside a task's own session
  is optional and disposable. The durable queue is the PR list.

## The loop

1. **Dispatch** (host) — fetch, create the worktree from `origin/main`, write the issue thread
   to `.worktrees/.tasks/<id>.md` with the transport footer, start the agent in a rex session in
   that worktree and explicitly invoke `/implement` with the task file as its spec. A vague
   "implement it" may skip this user-invoked skill. Done when the session's first capture shows
   the skill and task being picked up.
2. **Work and coordinate** (agent in VM, host observes) — the agent follows the repo's
   implement flow, tests in the VM and commits locally with hooks off. Host watches `capture`,
   nudges with `send` + `send-key enter`, `wait`s on headless runs, kills a session whose
   blocker is recorded. Done when committed work exists on the branch or the blocker is
   recorded and resolved.
3. **Collect and forward** (host) — host reads the commit range, confirms checks ran in the VM
   or will in CI. A failed check is not a pass because the VM lacks a browser or network:
   require green required CI, or get the human's explicit acceptance of the documented
   environment limitation before merge. Host pushes with `--no-verify`, opens the PR with `/pr`
   (or `gh pr create --head <branch>`), merges with `Closes #N`. Done when the PR is merged
   and the issue is closed.
4. **Clean up** (host) — remove the worktree, delete the branch, kill the session, remove the
   task file. Done when `git worktree list` and `rex ls` no longer show it.

Exact commands ship as the `fanout` skill (install it for host and VM agents).

## Scope: when to fan out

- **Default: one agent, one task.** Parallelism pays only when tasks are independent and touch
  disjoint areas.
- **Good fan-out**: ready, unblocked tickets or issues on separate surfaces — one or two at a
  time (WIP cap ~2). Check ticket blocking edges first; prefer frontier tickets.
- **Whole-spec parallel builds**: `/implement-spec` already runs a task graph across parallel
  implementer subagents on an integration branch — use it instead of fanning out a spec's
  tickets by hand.
- **Not fan-out material**: triage, research, decision tickets, specs, and cross-cutting
  refactors (shared UI, i18n, stores, routing) where parallel branches collide semantically.
- **Air-gapped / no tracker**: write `.worktrees/.tasks/<id>.md` by hand and push to whatever
  local remote exists; the rest of the loop is unchanged.

## Setup

The `fanout` skill carries the agent-facing procedure. Machine wiring is in the kit's
`MACHINE-SETUP.md`; the general skill-library workflow and how it composes with this transport
is in its `WORKFLOW.md`. Add this to `AGENTS.md`:

```md
### Parallel work

Fan-out (parallel agents in devvm worktrees via rex) is transport around the issue → implement
→ PR flow; the host reviews and pushes. See `docs/agents/fanout.md`.
```
