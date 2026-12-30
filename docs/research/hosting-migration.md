# Hosting Migration Evidence

Checked 2026-12-08. This note is the evidence base for
[ADR 0011](../adr/0011-hosting-platform.md). It records constraints,
current behavior and limits; execution steps belong in migration issues.

## Decision Context

Deno announced on 2026-10-09 that the team is joining Cloudflare. Deno Deploy
will continue for six months and then shut down (April 2027); the Deno runtime
is supported for another year. The current deployment target therefore has a
fixed end date, so hosting is no longer an optional research question.
[Deno announcement](https://deno.com/blog/cloudflare) ·
[Deno Deploy docs](https://docs.deno.com/deploy/)

## Current Repository Boundary

- `nuxt.config.ts` mounts the `plans` storage on Nitro's `deno-kv` driver, with
  memory in development.
- Plan payloads are opaque encrypted blobs. Saves use `expectedRevision` CAS;
  the server cannot decrypt, inspect or merge them.
- Plans above the configured 48 KiB chunk size are stored as numbered chunk
  records plus a manifest (ADR 0005). Readers must not observe a mixed
  manifest/chunk set.
- The AES key stays in the browser and travels in the URL fragment of shared
  links (ADR 0001, ADR 0007). The server never receives it.
- Live updates are **process-local**. `server/utils/plan-events.ts` is an
  in-memory listener map; `server/api/[id].get.ts` subscribes and the POST
  handler publishes. There is no `storage.watch()` and no cross-instance
  fan-out (ADR 0008). Cross-instance live updates are new work, not something
  the migration only has to preserve.
- `cli/helperplan.ts` performs remote mutations through the same encrypted
  blob/CAS API.
- ADR 0009 adds server-held feed tokens and a signing secret. Those secrets
  must stay in the platform's secret store and out of logs and client URLs.

## Constraints That Survive the Move

- Keep client-side encryption and opaque server storage.
- Preserve revision/CAS and atomic manifest-plus-chunk writes. A store that
  only offers eventual consistency cannot enforce this contract.
- Keep plan routes on an owned custom domain. Shared links embed the current
  origin, so changing a provider default host breaks existing links.
- Re-evaluate the 48 KiB chunking against the target store; it was sized for
  Deno KV's value limit, not as a permanent format.
- Live updates need either a cross-instance transport or an explicit decision
  to poll.
- Measure Worker CPU per SSR/API invocation; the free plan allows 10 ms of
  active CPU per request.

## Cloudflare Free-Tier Limits

| Service         | Free allowance                                                                                             | Implication here                                                                                                 |
| --------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Workers         | 100,000 requests/day; 10 ms CPU/invocation; 128 MB memory; 50 subrequests/request. Static assets are free. | SSR and API calls consume the request and CPU budget; large-plan parsing or SSR can hit CPU/memory first.        |
| D1              | 5M rows read/day; 100,000 rows written/day; 5 GB/account; 2 MB per row; 50 queries per invocation.         | Chunk rows fit. A transaction can update manifest and chunks atomically and enforce CAS.                         |
| Workers KV      | 100,000 reads/day; 1,000 writes/day; 1 GB; 25 MiB/value; eventual consistency; no atomic multi-key writes. | Rejected for plan storage: stale reads can accept a save that must return 409, and chunk+manifest is not atomic. |
| Durable Objects | 100,000 requests/day; 13,000 GB-s/day; 5 GB SQLite/account; 5M reads and 100,000 writes/day.               | Per-plan coordination/fan-out is possible, but it adds a stateful component and separate quotas.                 |

## Live Updates Today

SSE transport itself is fine on Workers. The missing piece is notification:
the app has no cross-instance change feed today. The practical options are a
per-plan Durable Object (SSE or WebSocket fan-out) or client polling. A
Durable Object preserves push semantics at the cost of a stateful component;
polling is smaller but regresses latency and server load.

## Platform Selection Guardrails

The migration is not committed to Cloudflare until these are compared on paper
and, for the leading candidates, in a small proof of concept:

- Cost: free tier first, then predictable paid cost including storage, egress,
  realtime and CI.
- Operations: managed components, deploy/rollback, logs/metrics and backups.
- Stack standardness: standard HTTP/SSE or WebSocket, transactional storage,
  local development parity and portability.
- Agent operability: CLI/API-first, non-interactive deploys, configuration in
  the repository, machine-readable errors and accessible logs.
- Required capabilities: CAS plus atomic manifest/chunk writes, live updates,
  SSR/API, secrets, custom domain and data migration.
- Migration effort and the April 2027 deadline.

**Maintainer weighting (2026-12-29):** Cost and operational proof dominate;
zero cost is preferred, while a small fixed cost is acceptable if it
materially reduces operational problems. Portability matters little. The
platform decision remains a maintainer decision after the Phase 0 evaluation.
Upcoming live-tracking provider transitions (NuLiga to Handball360 /
handball.net and iSquad) may affect integration planning.

Candidates to evaluate: Cloudflare Workers + D1 + Durable Objects (including
the Vite+ `void` CLI deployment path), Fly.io + managed Postgres or volume,
the Deno Worker D cluster/CellD direction with external object storage,
Vercel or Netlify + managed database, Render/Railway, and self-hosting. Verify
current availability, limits, and pricing for each before deciding.

## Open Decisions for ADR 0011

- Platform choice: Cloudflare, Fly.io or another candidate above.
- D1 schema for manifest/chunk rows and the CAS transaction.
- Durable Object versus polling for live updates.
- Whether the 48 KiB chunking survives on D1.
- Secret storage and log redaction for ADR 0009 feed tokens.
- Custom-domain cutover and handling of links on the old default host.

## Sources

- [Deno is joining Cloudflare](https://deno.com/blog/cloudflare)
- [Nuxt: Deploy to Cloudflare](https://nuxt.com/deploy/cloudflare)
- [Nitro: Cloudflare provider](https://nitro.build/deploy/providers/cloudflare)
- [Cloudflare: Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [Cloudflare: Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- [Cloudflare: D1 limits](https://developers.cloudflare.com/d1/platform/limits/)
- [Cloudflare: D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)
- [Cloudflare: Workers KV consistency](https://developers.cloudflare.com/kv/concepts/how-kv-works/)
- [Cloudflare: Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/)
- [Cloudflare: Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
