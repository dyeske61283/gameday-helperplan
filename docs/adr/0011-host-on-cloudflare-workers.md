# Host on Cloudflare Workers

**Status:** proposed

## Context

Deno Deploy shuts down in April 2027, so the current hosting target has a fixed
end date. The app is a Nuxt/Nitro server that stores opaque encrypted plan
blobs, enforces revision/CAS on save, splits large plans into chunk records
with a manifest, and serves live updates from a process-local listener map.
Shared links embed a bearer key in the fragment and the current origin.
[Hosting migration evidence](../research/hosting-migration.md)

## Decision

Host on **Cloudflare Workers**.

- Store plan manifests and chunks in **D1**, with a transaction that enforces
  `expectedRevision` and writes the manifest and chunks atomically.
- Use a **per-plan Durable Object** for live update fan-out. Fall back to
  client polling only if the Durable Object cost or complexity is explicitly
  rejected.
- Keep client-side encryption, the opaque blob format, and the existing
  `/api/:id` contract used by the CLI.
- Serve from an owned custom domain so existing shared links keep their origin.
- Keep ADR 0009 feed secrets in Worker secrets and redact them from logs.

## Consequences

- Replace the `deno-kv` driver with a D1 adapter and migrate existing plan
  data.
- Re-open ADR 0005 to confirm or replace the 48 KiB chunking on D1.
- Implement the Durable Object live-update bridge; this may move the client
  from `EventSource` to WebSocket.
- Verify ADR 0009 feed delivery and its server-held secret on the new runtime.
- Keep CLI remote reads/writes working through the same CAS contract.
- Migration must complete before April 2027; links on the old default host
  need a cutover or replacement.
- Free-tier quotas apply; measure CPU per SSR/API request.

## Rejected Alternatives

- **New Deno Deploy**: shut down in April 2027; moving there forces a second
  migration.
- **Workers KV for plans**: eventual consistency cannot guarantee CAS or an
  atomic manifest-plus-chunks read.
- **Vercel or Netlify + Supabase**: viable, but splits hosting, storage and
  realtime across services and adds moving parts.
- **Self-hosting**: possible later, but not the smallest migration from Deno
  Deploy now.

## Implementation State

Not started. Track Workers configuration, the D1 adapter and data migration,
live updates, CLI/feed verification and the custom-domain cutover as migration
issues before April 2027.
