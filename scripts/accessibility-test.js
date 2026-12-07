/* eslint-disable no-console, node/no-process-env */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import process from "node:process";
import { AxeBuilder } from "@axe-core/playwright";
import { createTestContext, loadFixture, startServer, stopServer, url } from "@nuxt/test-utils/e2e";
import { chromium } from "playwright";

const PLAN_FIXTURE_PATH = "test/fixtures/plan-2025-2026.json";
const MAX_ROUTES = 15;
const MAX_DEPTH = 2;
const MIN_ROUTES = 8;
const isCI = Boolean(process.env.CI);

// Nuxt UI's colour-mode module reads this cookie. `emulateMedia` alone does not
// switch the class because the module persists an explicit preference.
const COLOR_MODE_COOKIE = "nuxt-color-mode";

// Axe returns `incomplete` when it cannot decide contrast, for example when a
// background is a `color-mix()` over a translucent token. These rules must
// resolve; anything listed here needs a narrow, documented reason.
const INCOMPLETE_ALLOWLIST = [];

// Violations the expanded crawl reaches on the shared plan editor and the
// assignment picker. They predate this test-only branch and are app-markup
// changes outside its scope, so they are baselined instead of hiding the whole
// route from the crawl. Each entry is scoped to one rule on one route: a new
// rule on these routes, or the same rule on any other route, still fails the
// run. Delete an entry as soon as the markup is fixed.
const KNOWN_VIOLATIONS = [
  { route: "/plans/:planId/assignments", id: "select-name", reason: "the match filter select has no accessible name" },
  { route: "/plans/:planId/setup", id: "label", reason: "team and member name inputs are unlabelled" },
  { route: "/plans/:planId/setup", id: "landmark-main-is-top-level", reason: "the editor nests <main> inside the layout <main>" },
  { route: "/plans/:planId/setup", id: "landmark-no-duplicate-main", reason: "the editor nests <main> inside the layout <main>" },
  { route: "/plans/:planId/setup", id: "landmark-unique", reason: "the editor nests <main> inside the layout <main>" },
];

function loadPlanFixture() {
  return JSON.parse(fs.readFileSync(PLAN_FIXTURE_PATH, "utf8"));
}

async function runAudit(page, name) {
  const pathname = new URL(page.url()).pathname;
  const normalizedPath = normalizeRoute(page.url());
  console.log(`--- Running accessibility audit for: ${pathname} ${name} ---`);
  const results = await new AxeBuilder({ page })
    .exclude(".nuxt-devtools-panel-content")
    .exclude("nuxt-devtools-frame")
    .analyze();

  const baselined = results.violations.filter(violation =>
    KNOWN_VIOLATIONS.some(known => known.id === violation.id && known.route === normalizedPath),
  );
  const violations = results.violations.filter(violation => !baselined.includes(violation));

  baselined.forEach((violation) => {
    const known = KNOWN_VIOLATIONS.find(entry => entry.id === violation.id && entry.route === normalizedPath);
    console.log(`Baselined ${violation.id} on ${pathname} (${violation.nodes.length} node(s)): ${known?.reason}`);
  });

  if (violations.length === 0) {
    console.log(`No accessibility violations found for ${pathname} ${name}!`);
  }
  else {
    console.log(`Found ${violations.length} violations for ${pathname} ${name}:`);
    violations.forEach((violation) => {
      console.log(`Violation: ${violation.id}`);
      console.log(`Impact: ${violation.impact}`);
      console.log(`Description: ${violation.description}`);
      violation.nodes.forEach((node) => {
        console.log(`  Selector: ${node.target}`);
        console.log(`  HTML: ${node.html}`);
      });
      console.log("-".repeat(20));
    });
  }

  if (results.incomplete.length > 0) {
    console.log(`Axe could not decide ${results.incomplete.length} check(s) for ${pathname} ${name}:`);
    results.incomplete.forEach((incomplete) => {
      console.log(`  Incomplete: ${incomplete.id} (nodes: ${incomplete.nodes.length})`);
      incomplete.nodes.forEach((node) => {
        console.log(`    Selector: ${node.target}`);
        console.log(`    HTML: ${node.html}`);
      });
    });
  }

  const blockingIncomplete = results.incomplete.filter((incomplete) => {
    if (!["color-contrast", "target-size"].includes(incomplete.id) || incomplete.nodes.length === 0)
      return false;
    const allowed = INCOMPLETE_ALLOWLIST.find(entry => entry.id === incomplete.id);
    if (!allowed)
      return true;
    console.log(`  Allowing documented ${incomplete.id} incomplete: ${allowed.reason}`);
    return false;
  });

  return {
    violations: violations.length,
    baselined: baselined.length,
    incomplete: blockingIncomplete.length,
  };
}

async function waitForRealContent(page, pathname) {
  // No fixed sleep: wait for the app shell and, on plan routes, for the plan to
  // settle into real content instead of the transient loading or unavailable
  // branches that render before the async plan load starts/finishes.
  if (pathname.startsWith("/plans/")) {
    await page.waitForFunction(() => {
      const heading = document.querySelector("main h1, h1");
      const text = heading?.textContent?.trim() ?? "";
      if (!text)
        return false;
      return !/^(?:This plan is unavailable|Could not open this plan|Could not load plan|Plan wird geladen|Loading plan)/i.test(text);
    }, { timeout: 30000 });
    return;
  }
  await page.locator("main, h1").first().waitFor({ timeout: 20000 });
}

let navigationCounter = 0;

async function auditRoute(page, context, baseUrl, targetUrl, mode) {
  await context.addCookies([{ name: COLOR_MODE_COOKIE, value: mode, url: baseUrl }]);
  await page.emulateMedia({ colorScheme: mode });

  // A plan URL keeps its `#key` fragment, and the app strips it after load. A
  // repeat goto to the same plan would then be a fragment-only navigation that
  // reuses the previous document (and its previous colour mode). A cache-busting
  // query forces a full document request.
  const navigationUrl = new URL(targetUrl);
  navigationUrl.searchParams.set("a11y", String(++navigationCounter));
  await page.goto(navigationUrl.href, { waitUntil: "domcontentloaded" });
  const pathname = new URL(page.url()).pathname;
  await waitForRealContent(page, pathname);

  const expectedDark = mode === "dark";
  try {
    await page.waitForFunction(
      expected => document.documentElement.classList.contains("dark") === expected,
      expectedDark,
      { timeout: 10000 },
    );
  }
  catch {
    const state = await page.evaluate(() => ({
      dark: document.documentElement.classList.contains("dark"),
      surface: getComputedStyle(document.documentElement).getPropertyValue("--color-surface").trim(),
      cookies: document.cookie.replace(/#?key=[^;]+/g, "key=<redacted>"),
      colorMode: window.__NUXT_COLOR_MODE__,
      classes: document.documentElement.className,
    }));
    throw new Error(
      `Colour mode mismatch for ${pathname}: expected html.dark=${expectedDark} but the app rendered `
      + `dark=${state.dark} (--color-surface: ${state.surface}; classes: "${state.classes}"; `
      + `colorMode: ${JSON.stringify(state.colorMode)}; cookies: ${state.cookies}). `
      + `The app did not apply "${mode}" mode, so this audit would test the wrong theme.`,
    );
  }

  return runAudit(page, `${mode} mode`);
}

async function collectLinks(page, origin) {
  const hrefs = await page.$$eval("a[href]", anchors => anchors.map(anchor => anchor.getAttribute("href")));
  return hrefs
    .filter(href => typeof href === "string")
    .map(href => new URL(href, page.url()))
    .filter((link) => {
      if (link.origin !== origin)
        return false;
      if (link.pathname.startsWith("/api/") || link.pathname.startsWith("/_nuxt/"))
        return false;
      // Skip asset-looking paths so the crawl only follows pages.
      if (link.pathname !== "/" && /\.[a-z0-9]+$/i.test(link.pathname))
        return false;
      return true;
    });
}

function normalizeRoute(targetUrl) {
  const { pathname } = new URL(targetUrl);
  return pathname.replace(/\/plans\/[0-9a-f-]{36}/i, "/plans/:planId").replace(/\/matches\/[^/]+/, "/matches/:matchId");
}

function resolveSeededPlanUrl(baseUrl) {
  const workflowPlanUrl = process.env.E2E_WORKFLOW_PLAN_URL;
  if (workflowPlanUrl) {
    console.log("Using seeded plan from E2E_WORKFLOW_PLAN_URL.");
    return new URL(workflowPlanUrl).href;
  }

  if (isCI) {
    throw new Error(
      "E2E_WORKFLOW_PLAN_URL is required in CI. The seeded plan routes would not be audited otherwise.",
    );
  }

  console.log(`Seeding ${PLAN_FIXTURE_PATH} against ${baseUrl}...`);
  const output = execFileSync(process.execPath, ["scripts/seed-plan.mjs"], {
    env: { ...process.env, SEED_BASE_URL: baseUrl },
    encoding: "utf8",
  });
  const line = output.split("\n").find(entry => entry.startsWith("SEED_PLAN_URL="));
  if (!line)
    throw new Error(`seed-plan.mjs did not print SEED_PLAN_URL:\n${output}`);
  console.log("Seeded a plan for the accessibility audit.");
  return line.slice("SEED_PLAN_URL=".length);
}

function buildPlanRoutes(seededPlanUrl) {
  const seeded = new URL(seededPlanUrl);
  const planId = seeded.pathname.split("/")[2];
  if (!planId)
    throw new Error(`Could not read a plan id from seeded URL ${seeded.pathname}`);

  const fixture = loadPlanFixture();
  const matchId = Object.keys(fixture.matches)[0];
  const hash = seeded.hash;
  const planPath = (suffix = "") => `${seeded.origin}/plans/${planId}${suffix}${hash}`;

  return {
    clubName: fixture.club.name,
    matchId,
    routes: [
      seeded.href,
      planPath("/assignments"),
      planPath("/teams"),
      planPath("/cockpit"),
      planPath("/setup"),
      `${seeded.origin}/plans/${planId}/matches/${matchId}${hash}`,
    ],
  };
}

(async () => {
  const host = process.env.TEST_HOST;
  createTestContext({
    host,
    dev: true,
  });

  if (!host) {
    await loadFixture();
    await startServer();
  }

  const baseUrl = host || url("/");
  const origin = new URL(baseUrl).origin;
  const seededPlanUrl = resolveSeededPlanUrl(baseUrl);
  const { clubName, routes: planRoutes } = buildPlanRoutes(seededPlanUrl);

  const browser = await chromium.launch();
  const context = await browser.newContext();
  await context.addCookies([{ name: "i18n_redirected", value: "en", url: baseUrl }]);
  const page = await context.newPage();
  let totalViolations = 0;
  let totalBaselined = 0;
  let totalIncomplete = 0;
  let auditedRoutes = 0;

  try {
    const queue = [
      { url: url("/"), depth: 0 },
      ...planRoutes.map(route => ({ url: route, depth: 0 })),
    ];
    const seen = new Set();

    while (queue.length > 0 && auditedRoutes < MAX_ROUTES) {
      const { url: targetUrl, depth } = queue.shift();
      const normalized = normalizeRoute(targetUrl);
      if (seen.has(normalized))
        continue;
      seen.add(normalized);

      const light = await auditRoute(page, context, baseUrl, targetUrl, "light");
      const dark = await auditRoute(page, context, baseUrl, targetUrl, "dark");
      totalViolations += light.violations + dark.violations;
      totalBaselined += light.baselined + dark.baselined;
      totalIncomplete += light.incomplete + dark.incomplete;
      auditedRoutes++;

      if (normalized.startsWith("/plans/") && !normalized.endsWith("/setup")) {
        const heading = await page.locator("main h1, h1").first().textContent();
        if (normalized === "/plans/:planId" && !heading?.includes(clubName)) {
          throw new Error(`Plan schedule did not render its club heading (expected "${clubName}", got "${heading ?? ""}").`);
        }
      }

      if (depth >= MAX_DEPTH)
        continue;

      const links = await collectLinks(page, origin);
      for (const link of links) {
        const key = normalizeRoute(link);
        if (!seen.has(key) && queue.length < MAX_ROUTES * 2)
          queue.push({ url: link.href, depth: depth + 1 });
      }
    }

    console.log(`Audited ${auditedRoutes} routes in light and dark mode.`);
    if (auditedRoutes < MIN_ROUTES) {
      throw new Error(
        `Only audited ${auditedRoutes} routes (expected at least ${MIN_ROUTES}). `
        + "The crawl stopped too early, so a11y coverage would silently shrink.",
      );
    }
  }
  catch (error) {
    console.error("Error during audit:", error);
    process.exitCode = 1;
  }
  finally {
    await browser.close();
    if (!host) {
      await stopServer();
    }
  }

  if (totalViolations > 0 || totalIncomplete > 0 || process.exitCode) {
    console.log(`Total violations found: ${totalViolations}`);
    console.log(`Total unresolved checks: ${totalIncomplete}`);
    if (totalBaselined > 0)
      console.log(`Total known violations still baselined: ${totalBaselined}`);
    process.exit(1);
  }
  else {
    if (totalBaselined > 0)
      console.log(`Baselined known violations: ${totalBaselined} (see KNOWN_VIOLATIONS).`);
    console.log("All accessibility checks passed!");
    process.exit(0);
  }
})();
