# Choose a hosting platform to replace Deno Deploy

**Status:** proposed

## Context

Deno Deploy shuts down in April 2027, so the current hosting target has a fixed
end date. The app is a Nuxt/Nitro server that stores opaque encrypted plan
blobs, enforces revision/CAS on save, splits large plans into chunk records
with a manifest, and serves live updates from a process-local listener map.
Shared links embed a bearer key in the fragment and the current origin.
[Hosting migration evidence](../research/hosting-migration.md)

Cloudflare Workers is the leading candidate, but the platform choice is not
settled. Fly.io and other providers must be evaluated against the selection
guardrails before migration work is cut.

## Selection guardrails

1. **Cost effectiveness.** Prefer a free tier that can run this app; otherwise
   require predictable, low monthly cost including storage, egress, realtime
   and CI.
2. **Operational cost and simplicity.** Managed components, low maintenance,
   simple deploys and rollbacks, usable logs/metrics, backups and recovery.
   Fewer moving parts wins.
3. **Stack standardness and portability.** Standard HTTP/SSE or WebSocket,
   standard database semantics (for example transactional SQL), local
   development parity, and no exotic runtime assumptions that make a later
   move hard.
4. **Agent operability.** CLI/API-first, non-interactive deploys,
   infrastructure and configuration in the repository, machine-readable errors
   and accessible logs.
5. **Required capabilities.** Transactional `expectedRevision` CAS plus atomic
   manifest/chunk writes, cross-instance live updates or an explicit polling
   decision, SSR/API execution, secrets management, custom domain, data
   migration, and enough CPU/memory for large plans.
6. **Migration effort and deadline.** A viable migration before April 2027,
   including existing Deno KV data and shared links on the current host.

**Maintainer weighting (2026-12-29):** Cost and operational proof dominate the
choice. Zero cost is preferred; a small fixed cost is acceptable when it
materially reduces operational problems. Portability matters little in
comparison. The platform choice remains a maintainer decision supported by
realistic cost, limits, and operations evidence from the Phase 0 evaluation.
Upcoming live-tracking provider transitions (NuLiga to Handball360 /
handball.net and iSquad) may affect integration planning and should be noted
in the evaluation.

## Decision

**Provisional:** Cloudflare Workers is the leading candidate.

- Store plan manifests and chunks in **D1**, with a transaction that enforces
  `expectedRevision` and writes the manifest and chunks atomically.
- Use a **per-plan Durable Object** for live update fan-out. Fall back to
  client polling only if the Durable Object cost or complexity is explicitly
  rejected.
- Keep client-side encryption, the opaque blob format, and the existing
  `/api/:id` contract used by the CLI.
- Serve from an owned custom domain so existing shared links keep their origin.
- Keep ADR 0009 feed secrets in Worker secrets and redact them from logs.

This decision becomes accepted only after the Phase 0 evaluation in #83
produces a comparison matrix and proof of concept. Fly.io and at least one
other candidate must be assessed first.

## Candidates to evaluate

- Cloudflare Workers + D1 + Durable Objects.
- Fly.io + a managed Postgres or SQLite-backed volume.
- Vite+ `void` CLI deployment path to Cloudflare Workers.
- Deno Worker D cluster/CellD direction with external object storage (for
  example, a Fly.io-hosted bucket); verify current availability and fit.
- Vercel or Netlify + a managed database.
- Render or Railway.
- Self-hosting, if it is operationally simpler than expected.

Do not record pricing or capability claims here until they are verified in
`docs/research/hosting-migration.md`.

## Consequences

- Replace the `deno-kv` driver with the chosen storage adapter and migrate
  existing plan data.
- Re-open ADR 0005 to confirm or replace the 48 KiB chunking.
- Implement the chosen live-update transport.
- Verify ADR 0009 feed delivery and its server-held secret on the new runtime.
- Keep CLI remote reads/writes working through the same CAS contract.
- Migration must complete before April 2027; links on the old default host
  need a cutover or replacement.
- Free-tier or low-cost quotas apply; measure CPU per SSR/API request.

## Rejected Alternatives

- **New Deno Deploy**: shuts down in April 2027; moving there forces a second
  migration.
- **Workers KV for plans**: eventual consistency cannot guarantee CAS or an
  atomic manifest-plus-chunks read.

## Implementation State

Not started. Phase 0 evaluation is tracked in #83. Migration issues are cut
only after the platform decision is recorded.
