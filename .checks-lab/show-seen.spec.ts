import { expect, test, type Page, type Route } from "@playwright/test";
import { DEPARTMENT_NOT_NAMED, EventDayOpsBoardSchema, EventNumbersReadingSchema, NumbersSeenSchema, NumbersToldStandingSchema, NUMBERS_TOLD_CHANGED, type EventNumbers, type NumbersSeen, type NumbersToldStanding } from "@omnitwin/types";
import { WEDDING, serveWedding } from "./support/guest-numbers-server.js";
import { unreadableText } from "./support/readability.js";

test.use({ deviceScaleFactor: 2, locale: "en-GB", launchOptions: { args: ["--lang=en-GB"] } });

/** The moment as the owner is to see it: a window that holds the whole form, and put back as it was. */
async function show(page: Page, name: string, width: number, at: string | null, tall: number, block: "start" | "center" | "end" | "only" = "start", phone = 844): Promise<void> {
  if (width !== 390 && width !== 1440) return;
  const was = page.viewportSize();
  await page.setViewportSize({ width, height: width < 500 ? phone : tall });
  await page.waitForTimeout(600);
  const file = `${process.env["LAB_OUT"] ?? "test-results"}/${name}-${String(width)}.png`;
  if (at !== null && block === "only") {
    await page.locator(at).first().screenshot({ path: file, animations: "disabled" });
    if (was !== null) await page.setViewportSize(was);
    return;
  }
  if (at !== null) await page.locator(at).first().evaluate((one, where) => { one.scrollIntoView({ block: where, behavior: "instant" }); }, block === "only" ? "start" : block);
  await page.waitForTimeout(500);
  await page.screenshot({ path: file });
  if (was !== null) await page.setViewportSize(was);
}

// Pictures of who knows an event's guest numbers, at phone and desktop size: the place on the event's own day in every
// state, a press in doubt that the connection settles, the way there from the enquiry, the list in Venue settings, and
// the first screen's line, alone and among the others. It measures too that no row moves when a sentence comes and goes.
// Put beside the browser stories (packages/web/e2e/) to run; LAB_OUT names the folder for the pictures. Every name is made up. Not part of the product.

test.use({ locale: "en-GB", timezoneId: "Europe/London", launchOptions: { args: ["--lang=en-GB"] } });
const OUT = process.env["LAB_OUT"] ?? "test-results";
const API = "http://localhost:3001";
const VENUE = "50000000-0000-4000-8000-000000000010";
const said = (n: number): string => `60000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const FOUR = ["Kitchen", "Bar", "Cleaning", "Front of house"];

const of = (expected: number | null, guaranteed: number | null = 120, setFor: number | null = null): EventNumbers =>
  ({ headcountExpected: expected, headcountGuaranteed: guaranteed, headcountSetFor: setFor });
const by = (n: number, numbers: EventNumbers, saidBy: string, at: string) => ({ id: said(n), numbers, saidBy, at });
const NEW = of(130), OLD = of(120);
const ASKED = { state: "asked", since: "2026-10-06T08:41:00.000Z" } as const;
const seen = (over: Partial<NumbersSeen>): NumbersSeen => NumbersSeenSchema.parse({ numbers: NEW, floor: ASKED, departments: FOUR.map((name) => ({ name, last: null })), over: false, mayName: false, ...over });

const STATES: readonly (readonly [string, NumbersSeen])[] = [
  ["a nobody named", seen({ departments: [], mayName: true })],
  ["b none know", seen({})],
  ["c some know, and one was told the number before", seen({ departments: [
    { name: "Kitchen", last: by(1, OLD, "Isla Grant", "2026-10-02T09:20:00.000Z") }, { name: "Bar", last: by(2, NEW, "Isla Grant", "2026-10-06T08:50:00.000Z") },
    { name: "Cleaning", last: null }, { name: "Front of house", last: by(3, NEW, "Moira Kerr", "2026-10-05T16:05:00.000Z") },
  ] })],
  ["d all know", seen({ floor: { state: "acknowledged", by: "Hector Hallkeeper", at: "2026-10-06T08:55:00.000Z" }, departments: FOUR.map((name, at) => ({ name, last: by(at + 1, NEW, "Isla Grant", "2026-10-06T08:50:00.000Z") })) })],
  ["e one number alone", seen({ numbers: of(1250, null), departments: [{ name: "Kitchen", last: by(1, of(1200, null), "Isla Grant", "2025-12-29T09:20:00.000Z") }] })],
  ["f no number yet", seen({ numbers: of(null, null), floor: { state: "not_asked" } })],
  ["f2 the number was taken away", seen({ numbers: of(null, null), departments: [
    { name: "Kitchen", last: by(1, NEW, "Isla Grant", "2026-10-05T09:20:00.000Z") }, { name: "Bar", last: null }, { name: "Cleaning", last: by(2, OLD, "Catherine Tait", "2026-10-02T09:20:00.000Z") },
  ] })],
  ["g over", seen({ over: true, departments: [{ name: "Kitchen", last: by(1, NEW, "Isla Grant", "2026-10-05T09:20:00.000Z") }, { name: "Bar", last: null }] })],
  ["h long names", seen({ departments: [
    { name: "Housekeeping and the cloakroom upstairs", last: by(1, NEW, "Alexandrina MacGillivray-Farquharson", "2026-10-05T09:20:00.000Z") }, { name: "Kitchen", last: null },
  ] })],
];

/** The page as a person has it, the part this change made, and what is too faint, too small to press or too wide there. */
async function look(page: Page, name: string, width: number, part: string): Promise<void> {
  const called = name.replaceAll(", ", "-").replaceAll(" ", "-");
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.locator(part).first().scrollIntoViewIfNeeded();
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((one) => one.effect?.getComputedTiming().endTime !== Infinity).map((one) => one.finished.catch(() => undefined))).then(() => undefined));
  await page.screenshot({ path: `${OUT}/${called}-${String(width)}.png` });
  await page.locator(part).first().screenshot({ path: `${OUT}/${called}-${String(width)}-part.png` });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} at ${String(width)}: nothing runs off the side`).toBeLessThanOrEqual(1);
  expect.soft(await unreadableText(page, part, `${name} at ${String(width)}`)).toEqual([]);
  if (width < 600) {
    const small = await page.locator(`${part} button:visible, ${part} a:visible, ${part} input:visible`).evaluateAll((all) => all
      .map((one) => ({ what: (one.textContent ?? one.id).trim().slice(0, 40), height: Math.round(one.getBoundingClientRect().height) })).filter((one) => one.height < 44));
    if (small.length > 0) console.log(`SMALL ${name} ${JSON.stringify(small)}`);
  }
}

const json = (route: Route, data: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data } });
const PLACE = ".event-numbers";
const SEEN = `${API}/events/${WEDDING.event}/numbers-seen`;
/** The event's board once its day is over: the same wedding, closed. */
const CLOSED = EventDayOpsBoardSchema.parse({
  event: {
    id: WEDDING.event, venueId: VENUE, createdBy: null, name: "Sinclair wedding", eventType: "wedding", status: "closed", startsAt: "2026-10-05T12:00:00.000Z", endsAt: "2026-10-05T22:00:00.000Z",
    guestCount: 130, clientName: "Anna Sinclair", notes: null, createdAt: "2026-09-01T09:00:00.000Z", updatedAt: "2026-10-06T07:00:00.000Z",
  },
  phases: [], handoffPack: null, assignments: [], issues: [], statusUpdates: [],
  setupProgress: { totalTasks: 0, doneTasks: 0, blockedTasks: 0, activeTasks: 0, percent: 0 }, supplierArrivals: [], escalationNotes: [],
  changesSinceLastHandoff: { handoffPackId: null, summary: "No handoff yet.", added: [], removed: [], changed: [], currentSnapshotHash: null, previousSnapshotHash: null },
  sourceStatus: "missing_handoff",
});
const DAY = `/ops/events/${WEDDING.event}#guest-numbers`;

/** The form's reading, with whom the venue tells its numbers. */
async function formReads(page: Page, stands: () => NumbersSeen): Promise<void> {
  await page.route(`${API}/events/${WEDDING.event}/numbers`, (route) => {
    const { numbers, departments } = stands();
    return json(route, EventNumbersReadingSchema.parse({
      numbers, follows: { deal: { id: WEDDING.deal, name: "Sinclair wedding", guests: numbers.headcountExpected }, enquiries: [], phases: [] }, keeps: { phases: [], proposals: [], layouts: [] },
      departments: departments.map(({ name, last }) => ({ name, last: last?.numbers ?? null })),
    }));
  });
}
/** The same, with this department told these numbers, or with its word taken back. */
const withWord = (stands: NumbersSeen, name: string, told: boolean): NumbersSeen =>
  ({ ...stands, departments: stands.departments.map((one) => (one.name === name ? { name, last: told ? by(9, stands.numbers, "Catherine Tait", "2026-10-06T09:00:00.000Z") : null } : one)) });
/** Where every row and every button of the list stands on the page, whatever is scrolled. */
const places = (page: Page): Promise<readonly number[]> => page.locator(".event-numbers__knowing").evaluate((list) =>
  [...list.querySelectorAll("li, button")].flatMap((one) => { const { left, right, top, bottom } = one.getBoundingClientRect(); return one.tagName === "LI" ? [top + scrollY, bottom + scrollY] : [top + scrollY, bottom + scrollY, left, right]; }));
const furthest = (from: readonly number[], to: readonly number[]): number => (from.length === to.length ? Math.max(...from.map((was, at) => Math.abs(was - (to[at] ?? Number.NaN)))) : Number.NaN);

for (const width of [390, 1440]) {
  const height = width < 500 ? 844 : 900;
  test.describe(`who knows the guest numbers, at ${String(width)}`, () => {
    test.use({ viewport: { width, height } });

    for (const [name, state] of STATES) {
      test(`event ${name}`, async ({ page }) => {
        const world = await serveWedding(page);
        world.numbers = state.numbers;
        await page.route(SEEN, (route) => json(route, state));
        if (state.over) await page.route(`${API}/events/${WEDDING.event}/ops-board`, (route) => json(route, CLOSED));
        await page.goto(DAY);
        await expect(page.getByRole("region", { name: "Guest numbers", exact: true }).getByText("Reading who knows the numbers…")).toHaveCount(0);
        await expect(page.getByRole("heading", { level: 2, name: "Guest numbers", exact: true })).toBeFocused();
        await look(page, `event ${name}`, width, PLACE);
        if (name.startsWith("c ")) { await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); }); await show(page, "seen-some", width, PLACE, 1000, "center"); }
      });
    }

    test("event i a press, a refused one, one with no answer, and the form", async ({ page }) => {
      const world = await serveWedding(page);
      world.numbers = NEW;
      let stands = seen({});
      let meets: "written" | "refused" | "lost" = "written";
      await page.route(SEEN, async (route) => {
        if (route.request().method() === "GET") { await json(route, stands); return; }
        const { department } = route.request().postDataJSON() as { department: string };
        if (meets === "refused") {
          stands = { ...stands, departments: stands.departments.filter((one) => one.name !== department) };
          await route.fulfill({ status: 409, json: { error: `${department} is no longer on the venue’s list, so nothing was written down.`, code: DEPARTMENT_NOT_NAMED } });
        } else if (meets === "lost") await route.abort("connectionreset");
        else {
          stands = withWord(stands, department, true);
          await json(route, { department, numbers: NEW, first: true, seen: stands }, 201);
        }
      });
      await formReads(page, () => stands);
      await page.goto(DAY);
      const place = page.getByRole("region", { name: "Guest numbers", exact: true });
      await place.getByRole("button", { name: "They know: Kitchen", exact: true }).click();
      await expect(place.getByText("Written down: Kitchen knows 130 expected and 120 guaranteed.")).toBeVisible();
      await look(page, "event i1 written down", width, PLACE);
      meets = "lost";
      await place.getByRole("button", { name: "They know: Bar", exact: true }).click();
      await expect(place.getByText("Bar. No answer came, and nothing is written down. Press again: it is written once.")).toBeVisible();
      await expect(place.getByRole("alert").filter({ hasText: "Bar. No answer came" })).toBeInViewport({ ratio: 1 });
      await look(page, "event i2 no answer", width, PLACE);
      meets = "refused";
      await place.getByRole("button", { name: "They know: Cleaning", exact: true }).click();
      await expect(place.getByText(/^Cleaning is no longer on the venue’s list/u)).toBeVisible();
      await look(page, "event i3 refused", width, PLACE);
      await place.getByRole("button", { name: "Change the guest numbers", exact: true }).click();
      await place.getByRole("textbox", { name: "Expected", exact: true }).fill("140");
      await expect(place.getByText("The floor will be asked to acknowledge it. You tell Kitchen, Bar and Front of house yourself: nothing is sent to them.")).toBeVisible();
      await look(page, "event i4 the form", width, PLACE);
    });

    for (const [name, start, button, first, then] of [
      ["they know", seen({}), "They know: Kitchen", "Kitchen. No answer came, so nobody can tell yet whether it was written down. Once the connection is back, its line says how it stands.",
        "Written down: Kitchen knows 130 expected and 120 guaranteed."],
      ["take it back", withWord(seen({}), "Kitchen", true), "Take it back: Kitchen", "Kitchen. No answer came, so nobody can tell yet whether it was taken back. Once the connection is back, its line says how it stands.",
        "Taken back for Kitchen. It stays on record that it was said and taken back."],
    ] as const) {
      test(`event l a press in doubt, ${name}, settled once the connection is back`, async ({ page, context }) => {
        const world = await serveWedding(page);
        world.numbers = NEW;
        let stands: NumbersSeen = start;
        let line = true;
        await page.route((url) => url.href.startsWith(SEEN), async (route) => {
          if (!line) { await route.abort("internetdisconnected"); return; }
          if (route.request().method() === "GET") { await json(route, stands); return; }
          // It arrives and is written, and the line goes before its answer.
          stands = withWord(stands, "Kitchen", name === "they know");
          line = false;
          await route.abort("connectionreset");
        });
        await page.goto(DAY);
        const place = page.getByRole("region", { name: "Guest numbers", exact: true });
        await place.getByRole("button", { name: button, exact: true }).click();
        await expect(place.getByRole("alert").filter({ hasText: "nobody can tell yet" })).toHaveText(first);
        await context.setOffline(true);
        await look(page, `event l ${name} 1 nobody can tell yet`, width, PLACE);
        line = true;
        await context.setOffline(false);
        await expect(place.getByRole("status").filter({ hasText: "Kitchen" })).toHaveText(then);
        await expect(place.getByText("nobody can tell yet")).toHaveCount(0);
        await look(page, `event l ${name} 2 settled`, width, PLACE);
      });
    }

    test("event m nothing in the list moves for a press or for what is said of it", async ({ page }) => {
      const world = await serveWedding(page);
      world.numbers = NEW;
      let stands = STATES.find(([name]) => name.startsWith("c "))?.[1] ?? seen({});
      let answer = (): void => undefined;
      await page.route((url) => url.href.startsWith(SEEN), async (route) => {
        const asked = route.request();
        if (asked.method() === "GET") { await json(route, stands); return; }
        await new Promise<void>((arrives) => { answer = arrives; });
        if (asked.url().endsWith("/taking-back")) {
          stands = withWord(stands, "Kitchen", false);
          await json(route, stands);
          return;
        }
        const { department } = asked.postDataJSON() as { department: string };
        stands = withWord(stands, department, true);
        await json(route, { department, numbers: NEW, first: true, seen: stands }, 201);
      });
      await page.goto(DAY);
      const place = page.getByRole("region", { name: "Guest numbers", exact: true });
      const button = (name: string) => place.getByRole("button", { name, exact: true });
      await expect(button("They know: Kitchen")).toBeVisible();
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const before = await places(page);
      const measured: string[] = [];
      const measure = async (what: string): Promise<void> => {
        const moved = furthest(before, await places(page));
        measured.push(`${what} ${moved.toFixed(2)}`);
        expect.soft(moved, `${what}, at ${String(width)}`).toBeLessThanOrEqual(1);
      };
      await button("They know: Kitchen").click();
      await expect(button("Writing it down… Kitchen")).toBeVisible();
      await measure("awaiting the answer");
      answer();
      await expect(place.getByText("Written down: Kitchen knows 130 expected and 120 guaranteed.")).toBeVisible();
      await measure("with the sentence");
      await button("They know: Cleaning").click();
      await expect(button("Writing it down… Cleaning")).toBeVisible();
      await measure("after the next press");
      answer();
      await expect(place.getByText("Written down: Cleaning knows 130 expected and 120 guaranteed.")).toBeVisible();
      await measure("with the next sentence");
      // "Take it back" came where "They know" was: for half a second it takes no press.
      await page.waitForTimeout(700);
      await button("Take it back: Kitchen").click();
      await expect(button("Taking it back… Kitchen")).toBeVisible();
      await measure("taking one back");
      answer();
      await expect(place.getByText("Taken back for Kitchen. It stays on record that it was said and taken back.")).toBeVisible();
      await measure("with what was taken back");
      console.log(`MOVED at ${String(width)}, in pixels: ${measured.join("; ")}`);
      await look(page, "event m after three presses", width, PLACE);
    });

    test("event n the numbers change under somebody, who is asked what they told", async ({ page, context }) => {
      const world = await serveWedding(page);
      world.numbers = OLD;
      let stands = seen({ numbers: OLD });
      await page.route((url) => url.href.startsWith(SEEN), async (route) => {
        const asked = route.request();
        if (asked.method() === "GET") { await json(route, stands); return; }
        const { department, numbers } = asked.postDataJSON() as { department: string; numbers: EventNumbers };
        const last = by(9, numbers, "Catherine Tait", "2026-10-06T09:00:00.000Z");
        stands = { ...stands, departments: stands.departments.map((one) => (one.name === department ? { name: department, last } : one)) };
        await json(route, { department, numbers, first: true, seen: stands }, 201);
      });
      await page.goto(DAY);
      const place = page.getByRole("region", { name: "Guest numbers", exact: true });
      await expect(place.getByRole("button", { name: "They know: Kitchen", exact: true })).toBeVisible();
      // A colleague gives another number while the page stands open; it reads again once the line is back.
      world.numbers = NEW;
      stands = seen({});
      await context.setOffline(true);
      await context.setOffline(false);
      await expect(place.getByRole("status").filter({ hasText: "changed" })).toHaveText("The numbers changed while this page was open. Now: 130 expected and 120 guaranteed. Before: 120 expected and 120 guaranteed.");
      await look(page, "event n1 changed under somebody", width, PLACE);
      await page.waitForTimeout(700);
      await place.getByRole("button", { name: "They know: Kitchen", exact: true }).click();
      const question = page.getByRole("dialog", { name: "What was Kitchen told?", exact: true });
      await expect(question).toBeVisible();
      await expect(question.getByRole("button")).toHaveText(["Leave it", "120 expected and 120 guaranteed", "130 expected and 120 guaranteed"]);
      await look(page, "event n2 what was it told", width, "[role=dialog]");
      await page.waitForTimeout(700);
      await question.getByRole("button", { name: "120 expected and 120 guaranteed", exact: true }).click();
      await expect(place.getByText("Written down: Kitchen knows 120 expected and 120 guaranteed. It is 130 expected and 120 guaranteed now, and they have yet to hear that.")).toBeVisible();
      await look(page, "event n3 told the number before", width, PLACE);
    });

    test("event o three departments pressed one after another on a slow line", async ({ page }) => {
      const world = await serveWedding(page);
      world.numbers = NEW;
      let stands = seen({});
      const waiting: (() => void)[] = [];
      const came: string[] = [];
      await page.route((url) => url.href.startsWith(SEEN), async (route) => {
        const asked = route.request();
        if (asked.method() === "GET") { await json(route, stands); return; }
        const { department } = asked.postDataJSON() as { department: string };
        came.push(department);
        await new Promise<void>((arrives) => { waiting.push(arrives); });
        stands = withWord(stands, department, true);
        await json(route, { department, numbers: NEW, first: true, seen: stands }, 201);
      });
      await page.goto(DAY);
      const place = page.getByRole("region", { name: "Guest numbers", exact: true });
      for (const name of ["Kitchen", "Bar", "Cleaning"]) await place.getByRole("button", { name: `They know: ${name}`, exact: true }).click();
      await expect(place.getByRole("button", { name: /^Writing it down… /u })).toHaveCount(3);
      expect(came, "one at a time").toEqual(["Kitchen"]);
      await look(page, "event o1 three on their way", width, PLACE);
      for (const [at, name] of ["Kitchen", "Bar", "Cleaning"].entries()) {
        await expect.poll(() => waiting.length).toBe(at + 1);
        waiting[at]?.();
        await expect(place.getByText(`Written down: ${name} knows 130 expected and 120 guaranteed.`)).toBeVisible();
      }
      expect(came).toEqual(["Kitchen", "Bar", "Cleaning"]);
      await look(page, "event o2 all three written down", width, PLACE);
    });

    test("event p a number came and went, and two of them, and what is asked then", async ({ page, context }) => {
      const world = await serveWedding(page);
      world.numbers = NEW;
      let stands = seen({ departments: [{ name: "Kitchen", last: by(1, OLD, "Isla Grant", "2026-10-02T09:20:00.000Z") }, { name: "Bar", last: null }] });
      const sent: unknown[] = [];
      await page.route((url) => url.href.startsWith(SEEN), async (route) => {
        const asked = route.request();
        if (asked.method() === "GET") { await json(route, stands); return; }
        const body = asked.postDataJSON() as { department: string; numbers: EventNumbers };
        sent.push(body);
        const last = by(9, body.numbers, "Catherine Tait", "2026-10-06T09:00:00.000Z");
        stands = { ...stands, departments: stands.departments.map((one) => (one.name === body.department ? { name: body.department, last } : one)) };
        await json(route, { department: body.department, numbers: body.numbers, first: true, seen: stands }, 201);
      });
      const reads = async (numbers: EventNumbers): Promise<void> => {
        world.numbers = numbers;
        stands = { ...stands, numbers };
        await context.setOffline(true);
        const answered = page.waitForResponse((answer) => answer.url() === SEEN);
        await context.setOffline(false);
        await answered;
        await page.waitForTimeout(700);
      };
      await page.goto(DAY);
      const place = page.getByRole("region", { name: "Guest numbers", exact: true });
      await expect(place.getByRole("button", { name: "They know: Kitchen", exact: true })).toBeVisible();
      // While the kitchen is on the telephone the number is put back to the one it knew.
      await reads(OLD);
      await expect(place.getByRole("status").filter({ hasText: "changed" })).toHaveText("The numbers changed while this page was open. Now: 120 expected and 120 guaranteed. Before: 130 expected and 120 guaranteed.");
      await look(page, "event p1 the number came back", width, PLACE);
      await place.getByRole("button", { name: "Take it back: Kitchen", exact: true }).click();
      const back = page.getByRole("dialog", { name: "Take it back for Kitchen?", exact: true });
      await expect(back.getByRole("button")).toHaveText(["Leave it", "They were told 130 expected and 120 guaranteed", "Take it back"]);
      await look(page, "event p2 they were told the one between", width, "[role=dialog]");
      // The second tap of a double one answers nothing.
      await page.waitForTimeout(700);
      await back.getByRole("button", { name: "They were told 130 expected and 120 guaranteed", exact: true }).dblclick();
      await expect(place.getByText("Written down: Kitchen knows 130 expected and 120 guaranteed. It is 120 expected and 120 guaranteed now, and they have yet to hear that.")).toBeVisible();
      await page.waitForTimeout(700);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect(sent).toHaveLength(1);
      await reads(of(150, 120));
      await reads(of(160, 120));
      await place.getByRole("button", { name: "They know: Bar", exact: true }).click();
      const which = page.getByRole("dialog", { name: "What was Bar told?", exact: true });
      await expect(which).toBeVisible();
      await look(page, "event p3 more than two it can be", width, "[role=dialog]");
      await page.waitForTimeout(700);
      await which.getByRole("button", { name: "150 expected and 120 guaranteed", exact: true }).click();
      await expect(place.getByText("Written down: Bar knows 150 expected and 120 guaranteed. It is 160 expected and 120 guaranteed now, and they have yet to hear that.")).toBeVisible();
    });

    test("event r signing out while presses are on their way", async ({ page }) => {
      const world = await serveWedding(page);
      world.numbers = NEW;
      let stands = seen({});
      const waiting: (() => void)[] = [];
      await page.route((url) => url.href.startsWith(SEEN), async (route) => {
        const asked = route.request();
        if (asked.method() === "GET") { await json(route, stands); return; }
        const { department } = asked.postDataJSON() as { department: string };
        await new Promise<void>((arrives) => { waiting.push(arrives); });
        stands = withWord(stands, department, true);
        await json(route, { department, numbers: NEW, first: true, seen: stands }, 201);
      });
      await page.goto(DAY);
      const place = page.getByRole("region", { name: "Guest numbers", exact: true });
      for (const name of ["Kitchen", "Bar"]) await place.getByRole("button", { name: `They know: ${name}`, exact: true }).click();
      await page.getByRole("button", { name: /^Account: /u }).click();
      await page.getByRole("button", { name: "Sign Out", exact: true }).click();
      const question = page.getByRole("dialog", { name: "Sign out before everything is sent?", exact: true });
      await expect(question).toContainText("Still on its way: who knows the guest numbers (2 departments). If you sign out now, what has not been sent yet is not saved.");
      await look(page, "event r1 signing out before they are sent", width, "[role=dialog]");
      for (const at of [0, 1]) {
        await expect.poll(() => waiting.length).toBe(at + 1);
        waiting[at]?.();
      }
      const nothing = page.getByRole("dialog", { name: "Sign out?", exact: true });
      await expect(nothing).toContainText("Nothing is on its way any more. The page says what came of it.");
      await look(page, "event r2 nothing is left to wait for", width, "[role=dialog]");
      await nothing.getByRole("button", { name: "Stay signed in", exact: true }).click();
      await expect(place.getByText("Written down: Bar knows 130 expected and 120 guaranteed.")).toBeVisible();
    });

    test("the way there, beside what was saved on the enquiry", async ({ page }) => {
      const world = await serveWedding(page);
      world.numbers = OLD;
      const stands = (): NumbersSeen => seen({ numbers: world.numbers, departments: [{ name: "Kitchen", last: by(1, OLD, "Isla Grant", "2026-10-02T09:20:00.000Z") }, { name: "Bar", last: null }] });
      await formReads(page, stands);
      await page.route(SEEN, (route) => json(route, stands()));
      await page.goto(`/dashboard?view=enquiries&enquiry=${WEDDING.enquiry}`);
      const enquiry = page.getByRole("region", { name: "Anna Sinclair" });
      const save = async (count: string, saved: RegExp): Promise<void> => {
        await enquiry.getByRole("button", { name: "Change the guest numbers" }).click();
        await enquiry.getByRole("textbox", { name: "Expected" }).fill(count);
        await enquiry.getByRole("button", { name: "Save the numbers" }).click();
        await expect(enquiry.getByRole("status").filter({ hasText: "Saved" })).toHaveText(saved);
      };
      await save("130", /You tell Kitchen and Bar yourself: once they know, say so on the event’s page\.$/u);
      const way = enquiry.getByRole("link", { name: "Open the event’s guest numbers (opens in a new tab)" });
      expect.soft((await way.boundingBox())?.height ?? 0, "as high as a finger").toBeGreaterThanOrEqual(44);
      await look(page, "enquiry the way there", width, ".guest-numbers-place");
      const [day] = await Promise.all([page.waitForEvent("popup"), way.click()]);
      expect(new URL(day.url()).pathname + new URL(day.url()).hash).toBe(DAY);
      await day.close();
    });

    test("event j it could not be read", async ({ page }) => {
      await serveWedding(page);
      await page.route(SEEN, (route) => route.abort("connectionreset"));
      await page.goto(DAY);
      await expect(page.getByText("Who knows the numbers could not be read. Nothing has been changed.")).toBeVisible({ timeout: 30_000 });
      await look(page, "event j not read", width, PLACE);
    });

    test("settings, empty, typed, twice the same, saved, changed by a colleague, and taken off", async ({ page }) => {
      await serveWedding(page, "admin");
      const NONE: NumbersToldStanding = { rule: null, revision: 0, changedBy: null, changedAt: null };
      let stands = NONE;
      let colleague = false;
      await page.route(`${API}/venues/${VENUE}/numbers-told`, async (route) => {
        if (route.request().method() === "GET") { await json(route, stands); return; }
        if (colleague) {
          colleague = false;
          stands = NumbersToldStandingSchema.parse({ rule: { departments: ["Kitchen", "Stewards"] }, revision: stands.revision + 1, changedBy: "Ross Grant", changedAt: "2026-10-06T08:58:00.000Z" });
          await route.fulfill({ status: 409, json: { error: "The list was changed after you opened it. Nothing of yours has been saved.", code: NUMBERS_TOLD_CHANGED, details: stands } });
          return;
        }
        const { rule } = route.request().postDataJSON() as { rule: NumbersToldStanding["rule"] };
        stands = NumbersToldStandingSchema.parse({ rule, revision: stands.revision + 1, changedBy: "Catherine Tait", changedAt: "2026-10-06T09:00:00.000Z" });
        await json(route, stands);
      });
      await page.goto("/dashboard?view=settings#numbers-told");
      const part = "#numbers-told";
      const section = page.getByRole("region", { name: "Who is told the numbers", exact: true });
      const button = (name: string) => section.getByRole("button", { name: new RegExp(`^${name}`, "u") });
      await expect(button("Name them")).toBeVisible({ timeout: 20_000 });
      await look(page, "settings a nobody", width, part);
      await button("Name them").click();
      for (const [at, name] of FOUR.entries()) {
        if (at > 0) await button("Add another").click();
        await page.keyboard.type(name);
      }
      await look(page, "settings b four typed", width, part);
      await section.getByLabel("Department 3", { exact: true }).fill("kitchen");
      await button("Save the list").click();
      await expect(section.getByText("kitchen is there twice.")).toBeVisible();
      await look(page, "settings c twice the same", width, part);
      await section.getByLabel("Department 3", { exact: true }).fill("Cleaning");
      await button("Save the list").click();
      await expect(button("Change the list")).toBeVisible();
      await look(page, "settings d saved", width, part);
      await show(page, "seen-list", width, part, 900, "only", 1200);
      await button("Change the list").click();
      await section.getByRole("button", { name: "Take off: Bar", exact: true }).click();
      await look(page, "settings e one taken off", width, part);
      colleague = true;
      await button("Save the list").click();
      await expect(section.getByText(/^Somebody changed the list since you opened it/u)).toBeVisible();
      await look(page, "settings f changed by a colleague", width, part);
      await button("Save the list").click();
      await button("Take them all off").click();
      await look(page, "settings g taking them off", width, part);
    });

    for (const [name, others] of [["alone", false], ["among the others", true]] as const) {
      test(`first screen, the line ${name}`, async ({ page }) => {
        await serveWedding(page);
        await page.route(`${API}/events/numbers-to-pass-on`, (route) => json(route, { events: others ? 3 : 1, soonest: WEDDING.event }));
        await page.route(`${API}/requests/waiting`, (route) => json(route, { count: others ? 2 : 0 }));
        await page.route(`${API}/proposals/desk**`, (route) => route.fulfill({ json: {
          data: [], meta: { total: 0 }, statusCounts: {}, depositsToCome: others ? 4 : 0, agreementsUnsigned: others ? 1 : 0,
        } }));
        await page.goto("/dashboard");
        const line = page.getByTestId("numbers-to-pass-on");
        await expect(line).toHaveText(others ? "3 events with guest numbers to pass on" : "1 event with guest numbers to pass on", { timeout: 20_000 });
        await expect(page.getByTestId("what-waits").getByRole("listitem")).toHaveCount(others ? 4 : 1);
        await look(page, `first screen ${name}`, width, ".enq-waits");
        const [strip, item] = [await page.locator(".enq-waits").boundingBox(), await line.boundingBox()];
        console.log(`LINE ${name} at ${String(width)}: the strip is ${String(Math.round(strip?.height ?? 0))} high; this one starts at ${String(Math.round(item?.x ?? 0))} of ${String(width)}`);
        await line.focus();
        await expect.soft(line, "the keyboard brings it into sight").toBeInViewport({ ratio: 1 });
        await look(page, `first screen ${name}, with the keyboard on it`, width, ".enq-waits");
      });
    }
  });
}
