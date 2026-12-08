# PWA Fit for Plan Home-Screen Links

Checked 2026-10-31. This is a fit assessment, not an implementation proposal.

## Answer

The link-first architecture already supports home-screen entry. A PWA is **not
required**: save the full plan or match URL as a phone home-screen shortcut.
There is no manifest, service worker or PWA module, and none is needed for this
goal. Add one only if a standalone app shell becomes a separate requirement.

## Why the current app fits

- Identity is already in stable routes: `/plans/:planId` and
  `/plans/:planId/matches/:matchId`. The AES key is in the URL fragment
  (`#key=...`), which is not sent in the HTTP request (ADR 0001,
  [`createPlanLink`](../../app/utils/plan-links.ts)).
- A direct route loads the plan through `usePlanInit`, fetches `/api/:planId`
  and decrypts the blob client-side. A saved full link is therefore a direct
  entry point without PWA-specific routing.
- The host must keep serving dynamic `/plans/...` routes; a static-only host
  without an SPA/deep-route fallback would break direct links.

## Home-screen shortcut vs installed PWA

A browser can save any page URL as a shortcut without installing a PWA. A
manifest's `start_url` is the app icon's launch URL, not a per-plan URL, and
`shortcuts` are predefined, not user-created. Save the **specific full plan
URL** if each icon should open a different plan.
[MDN: installing web apps](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Installing) ·
[manifest `start_url`](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/start_url)

The generic root `/` is a link-first landing page, so installing it does not
open a specific plan.

## Constraints

- The fragment key is a **bearer secret**: possession grants full-plan access
  and edit capability. Preserve the whole URL, including `#key=...`. The app
  persists the plan ID/key in local storage, but standalone web-app storage may
  be isolated from the browser's storage.
- The app is not offline. Plans come from `/api/:id`, saves require the server,
  and live updates use SSE; local storage remembers the ID/key, not a durable
  plan copy.
- If a worker is added, cache versioned public app assets only. Do not cache
  plan API responses, mutations or event streams without a freshness and
  security design.
- `initFromUrl()` reads `#key=` and leaves it in the browser URL; the fragment
  is not sent to the server. Do not assume the URL is scrubbed.

## Sources

- [MDN: Installing web apps](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Installing)
- [MDN: `start_url`](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/start_url)
- [MDN: `shortcuts`](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/shortcuts)
- [MDN: Cache API](https://developer.mozilla.org/en-US/docs/Web/API/Cache)
