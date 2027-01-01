import { expect, test, type Page } from "@playwright/test";
import { EnquiryPlanSchema } from "@omnitwin/types/enquiry-plan";
import type { Enquiry } from "../src/api/enquiries.js";
import { PANEL_OPENING_MS } from "../src/components/dashboard/enquiries/enquiry-landing.js";
import { unreadableText } from "./support/readability.js";

// ---------------------------------------------------------------------------
// E2E: the layout that came with an enquiry, drawn at the enquiries' desk.
//
// The desk shows the version its sender had on screen, says beside it whether
// the layout has changed since, and holds the drawing's place from the start:
// nothing that can be pressed moves when it comes, or when it never does. Only
// what comes while the panel is opening takes no more room than it needs. The
// API is emulated as it serves the desk.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const VENUE_ID = "00000000-0000-4000-8000-000000008101";
const SPACE_ID = "00000000-0000-4000-8000-000000008102";
const LEAD: Enquiry = {
  id: "00000000-0000-4000-8000-000000008103", venueId: VENUE_ID, spaceId: SPACE_ID, configurationId: "00000000-0000-4000-8000-000000008109", userId: null,
  guestEmail: "isla@example.com", guestPhone: null, guestName: null, state: "submitted", name: "Isla Munro", email: "isla@example.com",
  preferredDate: "2027-05-14", eventType: "wedding", estimatedGuests: 96, message: "Could you give us a price for this layout?",
  createdAt: "2026-09-28T09:06:00.000Z", updatedAt: "2026-09-28T09:06:00.000Z", source: "planner", roomChosen: true,
  planSent: { sentAt: "2026-09-28T09:06:00.000Z", version: 2, savedSince: false },
};
const piece = (n: number, category: string, collisionType: "box" | "cylinder", x: number, z: number, size: number): object => ({
  objectId: `00000000-0000-4000-8000-${String(810_000_000_000 + n)}`, assetDefinitionId: "a1ef4d89-7786-5878-bee1-87b3fac28200", name: category === "chair" ? "Chiavari Chair" : "6ft Round Table",
  category, x, z, rotationY: 0, scale: 1, widthM: size, depthM: size, collisionType,
});
const TABLES = [[-6, -2.5], [0, -2.5], [6, -2.5], [-6, 2.5], [0, 2.5], [6, 2.5]] as const;
const OBJECTS = TABLES.flatMap(([x, z], table) => [
  piece(table * 10, "table", "cylinder", x, z, 1.83),
  ...Array.from({ length: 8 }, (_, seat) => piece(table * 10 + seat + 1, "chair", "box", x + 1.35 * Math.cos(seat * Math.PI / 4), z + 1.35 * Math.sin(seat * Math.PI / 4), 0.42)),
]);
const PLAN = EnquiryPlanSchema.parse({
  version: 2, sentAt: "2026-09-28T09:06:00.000Z",
  drawing: {
    room: "Grand Hall",
    floorPlan: { coordinateSpace: "real_m_v1", outline: [{ x: -10.5, z: -5.25 }, { x: 10.5, z: -5.25 }, { x: 10.5, z: 5.25 }, { x: -10.5, z: 5.25 }], objects: OBJECTS },
    // As the platform counts them: a table with the chairs at it is one kind. These are the longest names it gives.
    items: [["6ft Round Table with 8 chairs", "table", 6], ["4ft Trestle Table (White Cloth) with 8 chairs", "table", 4], ["4ft Trestle Table (Black Cloth) with 8 chairs", "table", 3], ["Red and Gold Gallery Chair", "chair", 2], ["Lectern", "furniture", 1], ["Projection Screen", "furniture", 1]]
      .map(([name, category, qty]) => ({ name, category, qty })),
  },
});

const ONE_KIND = EnquiryPlanSchema.parse({ ...PLAN, drawing: { ...PLAN.drawing, items: [{ name: "6ft Round Table with 8 chairs", category: "table", qty: 6 }] } });

/** Opens the desk at that enquiry. Its layout is answered as each reading is told to be: while the panel is still opening, as
 *  its own clock has it, or after that. */
async function openLead(page: Page, answers: readonly ("drawn" | "one kind" | "lost" | "none")[], comes: "late" | "at once" = "late"): Promise<{ readonly answer: () => void; readonly saysItChanged: () => void; readonly asked: () => number }> {
  await page.addInitScript(({ venueId }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: "00000000-0000-4000-8000-000000008191", email: "staff@example.com", role: "staff", platformRole: "none", venueId, name: "Staff Layout" }, writable: false,
    });
  }, { venueId: VENUE_ID });
  let asked = 0;
  const waiting: (() => void)[] = [];
  // The enquiry is read once more when it is opened: only then does the desk know that the layout has changed since.
  let changed = (): void => undefined;
  const hasChanged = new Promise<void>((resolve) => { changed = resolve; });
  await page.route(`${API}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/enquiries") await route.fulfill({ json: { data: [LEAD], meta: { total: 1, limit: 20, offset: 0, order: "created_desc" } } });
    else if (pathname === `/enquiries/${LEAD.id}/plan`) {
      const what = answers[asked] ?? "drawn";
      asked += 1;
      await new Promise<void>((resolve) => { waiting.push(resolve); });
      if (what === "lost") await route.abort("failed");
      else if (what === "none") await route.fulfill({ status: 404, json: { error: "No layout came with this enquiry, or it was removed since.", code: "NO_LAYOUT_SENT" } });
      else await route.fulfill({ json: { data: what === "one kind" ? ONE_KIND : PLAN } });
    } else if (pathname === `/enquiries/${LEAD.id}`) {
      await hasChanged;
      await route.fulfill({ json: { data: { ...LEAD, planSent: { sentAt: "2026-09-28T09:06:00.000Z", version: 2, savedSince: true } } } });
    } else if (pathname === `/enquiries/${LEAD.id}/history`) await route.fulfill({ json: { data: [] } });
    else if (pathname === `/venues/${VENUE_ID}` || pathname === "/venues") {
      const venue = { id: VENUE_ID, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null,
        spaces: [{ id: SPACE_ID, venueId: VENUE_ID, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [] }] };
      await route.fulfill({ json: { data: pathname === "/venues" ? [venue] : venue } });
    } else if (pathname === "/notifications/unread-count") await route.fulfill({ json: { data: { unread: 0 } } });
    else if (pathname.startsWith("/notifications")) await route.fulfill({ json: { data: [] } });
    else await route.fulfill({ status: 404, json: { error: `Not mocked: ${pathname}` } });
  });
  await page.clock.install();
  await page.goto("/dashboard?view=enquiries");
  const row = page.getByRole("button", { name: /^Isla Munro,/u });
  // The development server sends the staff pages file by file on a first visit: only the arrival waits longer.
  await expect(row).toBeVisible({ timeout: 20_000 });
  await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 1_000);
  await row.click();
  await expect(page.getByText("Reading the layout they sent…")).toBeVisible();
  if (comes === "late") {
    await page.clock.runFor(PANEL_OPENING_MS + 100);
    await page.clock.resume();
  }
  return { answer: () => { waiting.shift()?.(); }, saysItChanged: () => { changed(); }, asked: () => asked };
}

/** How far down its own panel each thing stands that can be pressed at or below the layout. */
async function places(page: Page): Promise<Readonly<Record<string, number>>> {
  return page.locator(".enq-sent").evaluate((section) => {
    const top = section.getBoundingClientRect().top;
    const panel = section.closest(".enq-panel") ?? document.body;
    const found: Record<string, number> = {};
    for (const one of panel.querySelectorAll("a[href], button")) {
      const box = one.getBoundingClientRect();
      if (box.height > 0 && box.top > top && one.textContent !== "Try again") found[one.textContent ?? ""] = Math.round(box.top - top);
    }
    return found;
  });
}

for (const [size, viewport] of [["desk", { width: 1366, height: 768 }], ["phone", { width: 390, height: 844 }], ["small phone", { width: 360, height: 640 }]] as const) {
  test(`the layout that came with an enquiry is drawn as it was sent, and moves nothing when it comes (${size})`, async ({ page, context }) => {
    await page.setViewportSize(viewport);
    const desk = await openLead(page, ["drawn"]);
    const layout = page.locator(".enq-sent");
    await expect(layout.getByText("Version 2, sent Mon 28 Sep, 10:06")).toBeVisible();
    const before = await places(page);
    expect(Object.keys(before).length).toBeGreaterThan(1);
    desk.answer();
    await expect(layout.getByRole("img", { name: "The layout as they sent it: 54 pieces in the Grand Hall" })).toBeVisible();
    await expect(layout.getByText("and 1 more kind of item")).toBeVisible();
    expect(await places(page)).toEqual(before);
    // Two cloths of one table are told apart by the last word of their names: none is cut short.
    expect(await layout.locator("dt").evaluateAll((names) => names.filter((name) => name.scrollWidth > name.clientWidth).map((name) => name.textContent))).toEqual([]);
    desk.saysItChanged();
    await expect(layout.getByText("Their layout has been changed since they sent this enquiry.")).toBeVisible();
    expect(await places(page)).toEqual(before);
    await layout.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath("drawn.png") });
    expect(await unreadableText(page, ".enq-sent", `the layout they sent, ${size}`)).toEqual([]);
    expect(await layout.evaluate((section) => section.scrollWidth <= section.clientWidth)).toBe(true);

    // Most layouts hold a kind or two. One that comes while the panel is opening leaves no gap over the way to it.
    const other = await context.newPage();
    await other.setViewportSize(viewport);
    const soon = await openLead(other, ["one kind"], "at once"), theirs = other.locator(".enq-sent");
    soon.answer();
    await expect(theirs.locator("dt")).toHaveText(["6ft Round Table with 8 chairs"]);
    await other.clock.resume();
    const [last, way] = [await theirs.locator("dt").boundingBox(), await theirs.getByRole("link", { name: /^Open their layout/u }).boundingBox()];
    expect((way?.y ?? 0) - ((last?.y ?? 0) + (last?.height ?? 0))).toBeGreaterThan(8);
    expect((way?.y ?? 0) - ((last?.y ?? 0) + (last?.height ?? 0))).toBeLessThan(32);
    await theirs.scrollIntoViewIfNeeded();
    await other.screenshot({ path: test.info().outputPath("one-kind.png") });
  });

  test(`where its answer is lost the desk says so, reads it again at a press, and moves nothing (${size})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const desk = await openLead(page, ["lost", "none"]);
    const layout = page.locator(".enq-sent"), before = await places(page);
    desk.answer();
    await expect(layout.getByText("The layout they sent could not be read.")).toBeVisible();
    await expect(layout.getByRole("link", { name: /^Open their layout/u })).toHaveAttribute("href", `/plan/${LEAD.configurationId ?? ""}`);
    await layout.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath("lost.png") });
    expect(await places(page)).toEqual(before);
    expect(await unreadableText(page, ".enq-sent", `a layout that could not be read, ${size}`)).toEqual([]);
    await layout.getByRole("button", { name: "Try again" }).press("Enter");
    await expect(layout.getByRole("heading", { name: "The layout they sent" })).toBeFocused();
    await expect(layout.getByText("Reading the layout they sent…")).toBeVisible();
    desk.answer();
    // Nobody is led to a layout that isn't there any more, and what stands below keeps its place all the same.
    await expect(layout.getByText("Their layout has been removed since, so it cannot be shown.")).toBeVisible();
    await expect(layout.locator("p[role=status]")).toHaveText("Their layout has been removed since, so it cannot be shown.");
    await expect(layout.getByRole("link")).toHaveCount(0);
    const others = Object.fromEntries(Object.entries(before).filter(([name]) => !name.startsWith("Open their layout")));
    expect(Object.keys(others).length).toBeGreaterThan(0);
    expect(await places(page)).toEqual(others);
    expect(desk.asked()).toBe(2);
  });
}
