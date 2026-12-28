import { expect, test, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";

test.use({ deviceScaleFactor: 2 });

// Scratch: the first screen's line of waiting things with every entry at once.
const API = "http://localhost:3001";
const OUT = `${process.env["LAB_OUT"] ?? "test-results"}/`;
const TAG = "waits";
const VENUE_ID = "00000000-0000-4000-8000-000000840001";
const WROTE = { requestId: "00000000-0000-4000-8000-0000000000d1", about: "Chairs × 10 · Grand Hall", finished: true, by: "Morag Sutherland", count: 1, at: "2026-12-27T13:55:00.000Z" };
const LONG = "Two of the chairs by the window are broken, and one has a splinter that caught a guest’s dress. Could somebody bring others before the speeches at eight?";
const CASES = {
  "all-long": { count: 3, wrote: { ...WROTE, words: LONG }, agreements: 12, deposits: 14 },
  "all-short": { count: 3, wrote: { ...WROTE, words: "Two are broken." }, agreements: 1, deposits: 2 },
  "three-numbers": { count: 3, wrote: null, agreements: 12, deposits: 14 },
  "two-numbers": { count: 0, wrote: null, agreements: 2, deposits: 3 },
} as const;

async function open(page: Page, one: (typeof CASES)[keyof typeof CASES]): Promise<void> {
  await page.addInitScript(({ venueId }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: "00000000-0000-4000-8000-000000840091", email: "staff@ready.example.test", role: "staff", platformRole: "none", venueId, name: "Sam Example" }, writable: false,
    });
  }, { venueId: VENUE_ID });
  await page.route(`${API}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    const EARLIER = { id: "00000000-0000-4000-8000-000000840007", venueId: VENUE_ID, spaceId: "00000000-0000-4000-8000-000000840002", configurationId: null, userId: null,
      guestEmail: "elaine@ready.example.test", guestPhone: null, guestName: null, state: "submitted", name: "Elaine Fraser", email: "elaine@ready.example.test", preferredDate: "2027-05-14",
      eventType: "wedding", estimatedGuests: 120, message: null, source: "website", roomChosen: true, createdAt: "2026-12-20T09:00:00.000Z", updatedAt: "2026-12-20T09:00:00.000Z" };
    if (pathname === "/requests/waiting") await route.fulfill({ json: { data: { count: one.count, wrote: one.wrote } } });
    else if (pathname === "/proposals/desk") await route.fulfill({ json: { data: [], total: 0, limit: 1, offset: 0, statusCounts: {}, depositsToCome: one.deposits, agreementsUnsigned: one.agreements, meta: { total: 0, limit: 1, offset: 0 } } });
    else if (pathname === "/enquiries") await route.fulfill({ json: { data: [EARLIER], meta: { total: 1, limit: 20, offset: 0, order: "created_desc" } } });
    else if (pathname === "/notifications/unread-count") await route.fulfill({ json: { data: { unread: 0 } } });
    else if (pathname.startsWith("/notifications")) await route.fulfill({ json: { data: [] } });
    else await route.fulfill({ status: 404, json: { error: `Not mocked: ${pathname}` } });
  });
  await page.goto("/dashboard?view=enquiries");
  await expect(page.getByRole("button", { name: /^Elaine Fraser,/u })).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(900);
}

test("look", async ({ context }) => {
  test.setTimeout(600_000);
  const rows: unknown[] = [];
  for (const [name, one] of Object.entries(CASES)) for (const width of [320, 360, 390, 430, 768, 1200, 1440]) {
    const page = await context.newPage();
    await page.setViewportSize({ width, height: width < 700 ? 844 : 900 });
    await open(page, one);
    rows.push({ name: `${name}`, width, ...await page.evaluate(() => {
      const box = document.querySelector(".enq-waits");
      const of = (element: Element) => { const r = element.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
      return {
        line: box === null ? null : of(box), sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        swipes: (() => { const ul = document.querySelector('.enq-waits ul'); return ul === null ? 0 : ul.scrollWidth - ul.clientWidth; })(),
        entries: [...document.querySelectorAll(".enq-waits a")].map((link) => {
          const range = document.createRange(); range.selectNodeContents(link);
          const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
          const text = link.querySelector("span") ?? link;
          return { words: (link.textContent ?? "").slice(0, 40), ...of(link), lines: tops.size, right: Math.round(link.getBoundingClientRect().right), cut: text.scrollHeight > text.clientHeight + 1 || text.scrollWidth > text.clientWidth + 1 };
        }),
        stages: of(document.querySelector(".enq-stages") ?? document.body),
      };
    }) });
    await page.screenshot({ path: `${OUT}${TAG}-${name}-${String(width)}.png`, clip: { x: 0, y: 0, width, height: width < 700 ? 620 : 420 } });
    await page.close();
  }
  writeFileSync(`${OUT}${TAG}-rows.json`, JSON.stringify(rows, null, 1));
});
