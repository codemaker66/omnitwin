import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { PlannerSaveServer, SAVE_API, SAVE_GRAND_HALL, SAVE_VENUE, signInAs, type SeedUser } from "./support/planner-save-server.js";
import { unreadableText } from "./support/readability.js";

// ---------------------------------------------------------------------------
// E2E: the first layout of an event in the diary, begun in Trades Hall Studio.
//
// Somebody at the venue follows an event's link, the room has no layout, and
// they press once. The plan opens in Studio, and Back goes to where the link
// was. Where the platform's answer is lost, the page says that it can't know,
// and the next press opens the plan that was made rather than a second.
//
// The platform is made up, and Studio's page is a stand-in of a line: its
// address and its answer about whether it is open are the site's own.
// ---------------------------------------------------------------------------

const EVENT = "00000000-0000-4000-8000-000000009001";
const VENUE = "00000000-0000-4000-8000-000000009002";
const DIARY = "/a-diary-with-a-link";
const STAMP = "2026-12-20T10:00:00.000Z";
const STAFF: SeedUser = { id: "00000000-0000-4000-8000-000000009003", email: "staff@fixture.test", role: "staff", platformRole: "none", venueId: VENUE, name: "Fixture Staff" };
const START = "Start a layout for this event";

test.describe.configure({ timeout: 120_000 });

interface Platform {
  readonly page: Page;
  /** The bodies of the plans that were asked for. */
  readonly asked: readonly Record<string, unknown>[];
  /** While false, a plan is made and its answer never arrives. */
  readonly answers: (arrive: boolean) => void;
}

/** A browser at a made-up diary that links to the event, a platform that makes one plan for it, and a site on which Studio is open. */
async function atTheDiary(context: BrowserContext): Promise<Platform> {
  const server = new PlannerSaveServer();
  await server.attach(context);
  await signInAs(context, STAFF);
  const asked: Record<string, unknown>[] = [];
  let made: string | null = null;
  let arrive = true;
  await context.route((url) => url.origin === SAVE_API && url.pathname === `/events/${EVENT}/phase-graph`, (route) => route.fulfill({ json: { data: {
    event: { id: EVENT, venueId: VENUE, createdBy: null, name: "Winter dinner", eventType: "dinner", status: "in_planning", startsAt: null, endsAt: null,
      guestCount: 40, clientName: null, notes: null, createdAt: STAMP, updatedAt: STAMP },
    phases: [], scenarios: [], layoutVariants: [], phaseLayoutSnapshots: [],
    configurationLinks: made === null ? [] : [{ id: "00000000-0000-4000-8000-000000009004", eventId: EVENT, configurationId: made, layoutVariantId: null, linkType: "source_configuration", createdAt: STAMP }],
  } } }));
  await context.route(`${SAVE_API}/venues/${VENUE}`, (route) => route.fulfill({ json: { data: { ...SAVE_VENUE, id: VENUE, spaces: [{ ...SAVE_GRAND_HALL, venueId: VENUE }] } } }));
  await context.route((url) => url.origin === SAVE_API && url.pathname === "/configurations/summaries", (route) => route.fulfill({
    json: { data: made === null ? [] : [{ id: made, name: "Winter dinner", spaceId: SAVE_GRAND_HALL.id, venueId: VENUE }] },
  }));
  await context.route(`${SAVE_API}/plans`, async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    asked.push(body);
    if (made !== null) return route.fulfill({ status: 409, json: { error: "This event has a layout in this room already. No other was made.", code: "EVENT_HAS_LAYOUT" } });
    made = String(body["id"]);
    server.seedLayout({ id: made, spaceId: SAVE_GRAND_HALL.id, userId: STAFF.id, name: "Winter dinner", tablesAtX: [] });
    server.saveInStudio(made);
    if (!arrive) return route.abort("connectionreset");
    return route.fulfill({ json: { data: { id: made, code: null, revision: 1, removals: 0, digest: "a".repeat(64), savedAt: STAMP } } });
  });
  await context.route((url) => url.pathname === DIARY, (route) => route.fulfill({
    contentType: "text/html", body: `<!doctype html><title>A diary</title><a href="/plan?eventId=${EVENT}&space=grand-hall">The event's layout</a>`,
  }));
  await context.route((url) => url.pathname === "/studio/state.json", (route) => route.fulfill({ json: { studio: "open" } }));
  await context.route((url) => url.pathname === "/studio/index.html", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Studio, a stand-in</title><h1>Studio</h1>" }));
  const page = await context.newPage();
  await page.goto(DIARY);
  return { page, asked, answers: (does) => { arrive = does; } };
}

const placeOf = (page: Page): string => {
  const { pathname, search } = new URL(page.url());
  return `${pathname}${search}`;
};

test("one press begins an event's first layout in Studio, and Back goes to where the link was", async ({ context }) => {
  const { page, asked } = await atTheDiary(context);
  await page.getByRole("link", { name: "The event's layout" }).click();
  await page.getByRole("button", { name: START }).click({ timeout: 60_000 });
  await expect(page.getByRole("heading", { name: "Studio" })).toBeVisible({ timeout: 60_000 });
  const id = String(asked[0]?.["id"]);
  expect(asked).toEqual([{ id, venueSlug: SAVE_VENUE.slug, spaceSlug: "grand-hall", eventId: EVENT }]);
  expect(id).toMatch(/^[0-9a-f-]{36}$/u);
  expect(placeOf(page)).toBe(`/studio/index.html?plan=${id}`);

  await page.goBack();
  await expect(page).toHaveTitle("A diary");
  expect(placeOf(page)).toBe(DIARY);
});

test("an answer that is lost on a phone: the page says that it can't know, and the next press opens the layout that was made", async ({ context }, testInfo) => {
  const { page, asked, answers } = await atTheDiary(context);
  await page.setViewportSize({ width: 390, height: 844 });
  answers(false);
  await page.getByRole("link", { name: "The event's layout" }).click();
  await page.getByRole("button", { name: START }).click({ timeout: 60_000 });
  const said = page.getByRole("alert").filter({ hasText: "It is not known whether the layout was made." });
  await expect(said).toBeInViewport({ ratio: 1, timeout: 30_000 });
  const again = page.getByRole("button", { name: "Try again" });
  await expect(again).toBeInViewport({ ratio: 1 });
  expect(await unreadableText(page, "main", "the answer was lost")).toEqual([]);
  await testInfo.attach("not-known-phone", { body: await page.screenshot({ path: testInfo.outputPath("not-known.png") }), contentType: "image/png" });

  answers(true);
  await again.click();
  await expect(page.getByRole("heading", { name: "Studio" })).toBeVisible({ timeout: 60_000 });
  expect(asked).toHaveLength(2);
  // The first press's plan, not the one that the second press named.
  expect(placeOf(page)).toBe(`/studio/index.html?plan=${String(asked[0]?.["id"])}`);
  await page.goBack();
  await expect(page).toHaveTitle("A diary");
});
