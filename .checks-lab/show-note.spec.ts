import { expect, test, type Page } from "@playwright/test";

// Pictures of "Write down" and of the calls and notes where they are read, at 390, 1440 and 320. Every name is made up.
// Copy it into packages/web/e2e of the tree that is looked at (it reads e2e/support), set LAB_OUT, and run it alone:
//   npx playwright test e2e/look-note.spec.ts --project=chromium --workers=1
// Each scene has something going wrong in it too. Printed: a page that runs sideways, a header that does, a target
// smaller than 24 px, words too faint to read, what was asked and not staged, and errors on the page.
import { emulate } from "./support/diary-timetable.js";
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

const OUT = process.env.LAB_OUT ?? ".";
const API = "http://localhost:3001";
const id = (n: number): string => `00000000-0000-4000-8000-0000000085${String(n).padStart(2, "0")}`;
const VENUE = id(1), HALL = id(2), ENQUIRY = id(3), FRASER = id(4), BRIDE = id(5), ROWER = id(6), DEAL = id(7);
const SIZES = [["390", 390, 844], ["1440", 1440, 900], ["320", 320, 640]] as const;

const who = (contact: string, name: string, more: object): object => ({ kind: "contact", id: contact, name, others: 0, detail: null, occasion: null, day: null, inTouch: { id: contact, name }, ...more });
/** The open enquiry itself: the server answers with the very record that was asked about. */
const asOpen = (enquiry: string, person: object): object => ({ ...person, kind: "enquiry", id: enquiry });
const FRASER_IS = who(FRASER, "Elaine Fraser", { occasion: "wedding", day: "2027-05-14", links: { contact: FRASER, enquiry: ENQUIRY } });
const BRIDE_IS = who(BRIDE, "Elaine Murray", { occasion: "wedding", day: "2027-06-12", links: { contact: BRIDE, deal: DEAL } });
const ROWER_IS = who(ROWER, "Elaine Murray", { detail: "Kelvin Rowing Society and Friends of the Clyde Boathouse", links: { contact: ROWER } });
const TOM = id(8), TOMS = id(9);
const TOM_IS = who(TOM, "Tom Reid", { occasion: "conference", day: "2027-09-03", links: { contact: TOM, enquiry: TOMS } });
const about = (words: string): object => {
  const found = words.includes("Tom Reid") ? [TOM_IS] : words.includes("Fraser") ? [FRASER_IS] : words.includes("Murray") ? [BRIDE_IS, ROWER_IS] : [];
  return { found, clear: found.length === 1, named: found.length > 0, more: false, newEnquiry: found.length === 0 && /\d/u.test(words) };
};
const ROW = { id: ENQUIRY, venueId: VENUE, spaceId: HALL, configurationId: null, userId: null, guestEmail: "elaine@notes.example.test", guestPhone: null, guestName: null, state: "submitted", name: "Elaine Fraser",
  email: "elaine@notes.example.test", preferredDate: "2027-05-14", eventType: "wedding", estimatedGuests: 100, message: "Is that Friday free? We are about 100.", source: "website", roomChosen: true, createdAt: "2026-12-20T09:00:00.000Z", updatedAt: "2026-12-20T09:00:00.000Z" };
const TOMS_ROW = { ...ROW, id: TOMS, name: "Tom Reid", guestEmail: "tom@notes.example.test", email: "tom@notes.example.test", preferredDate: "2027-09-03", eventType: "conference", estimatedGuests: 60, message: "A day for sixty, with lunch.", createdAt: "2026-12-19T09:00:00.000Z" };
const LINKS = [{ kind: "contact", id: FRASER, name: "Elaine Fraser" }, { kind: "enquiry", id: ENQUIRY, name: "Elaine Fraser" }];
const LONG = "We rang back. The Saturday has gone, so she would take the Friday if the Grand Hall is free from noon.\nAsked about:\n- a piper at the door\n- two coaches at half past eleven, from Kirkintilloch and Milngavie\n- whether her grandfather's Hammermen banner may hang behind the top table";
const note = (n: number, kind: string, direction: string | null, words: string, author: string, at: string, links: readonly object[] = LINKS): object => ({ id: id(20 + n), kind, direction, words, author, at, links, takeBackUntil: null });
const OLD = [
  note(1, "call", "in", "Elaine Fraser rang, wants 120 chairs not 100, ring back Friday", "Catherine Tait", "2026-12-22T11:05:00.000Z"),
  note(2, "call", "out", LONG, "Sorcha Reid", "2026-12-21T15:40:00.000Z"),
  note(3, "note", null, "Her sister Morag may ring instead; she has the guest list.", "a former colleague", "2025-06-03T08:12:00.000Z"),
];
/** Where the older ones begin, as the server gives it. */
const OLDER = `2025-06-03T08:12:00.000000Z_${id(23)}`;
const FILE = { status: "live", complete: true, enquiriesElsewhere: 0, layouts: [],
  person: { name: "Elaine Fraser", emails: ["elaine@notes.example.test"], phones: ["0141 496 0142"], organisation: null, role: null, records: [{ kind: "contact", id: FRASER }] },
  entries: [
    { kind: "enquiry", id: ENQUIRY, at: "2026-12-20T09:00:00.000Z", summary: "Enquiry · wedding", route: `/enquiries/${ENQUIRY}`, facts: { state: "submitted", type: "wedding", day: "2027-05-14", guests: 100, room: "Grand Hall" } },
    { kind: "deal", id: DEAL, at: "2026-12-21T10:00:00.000Z", summary: "Deal · Fraser wedding", route: `/opportunities/${DEAL}`, facts: { title: "Fraser wedding", state: "new", won: false, amountMinor: 1_240_000, currency: "GBP", day: "2027-05-14", guests: 100 } },
  ] };
const DEAL_ROW = { id: DEAL, venueId: VENUE, clientAccountId: null, primaryContactId: FRASER, sourceEnquiryId: null, ownerUserId: null, title: "Fraser wedding", stage: "new", eventType: "wedding", preferredDate: "2027-05-14", guestCount: 100,
  estimatedValueMinor: 1_240_000, currency: "GBP", nextAction: "Draft the proposal", nextActionDueAt: null, createdAt: "2026-12-21T10:00:00.000Z", updatedAt: "2026-12-21T10:00:00.000Z", closedAt: null, deletedAt: null, contactName: "Elaine Fraser" };
const line = (n: number, type: string, direction: string | null, body: string, createdByName: string | null, createdAt: string): object => ({ id: id(40 + n), opportunityId: DEAL, type, body, createdBy: null, createdAt, direction, createdByName });
const STAGES = ["new", "qualified", "proposal_drafting", "proposal_sent", "negotiation", "won", "lost", "archived"];

/** What a venue's notes routes answer: whether they do, whose record is open, and the notes that stand on it. */
interface Mode { lookup: "ok" | "fail" | "never"; keep: "ok" | "lost" | "never"; notes: "ok" | "fail" | "never" | "older-fails"; open: object; old: readonly object[]; readonly kept: object[] }
const mode = (change: Partial<Mode> = {}): Mode => ({ lookup: "ok", keep: "ok", notes: "ok", open: FRASER_IS, old: OLD, kept: [], ...change });
/** The floor's own notes on a booking, and the booking as what a note is about. */
const onBooking = (booking: string, name: string, day: string): Partial<Mode> => {
  const links = [{ kind: "booking", id: booking, name }];
  return {
    open: { kind: "booking", id: booking, name, others: 0, detail: "Grand Hall", occasion: "dinner", day, inTouch: null, links: { booking } },
    old: [
      note(11, "note", null, "The piper comes in by the side door and needs a room to tune in.", "Calum Keeper", "2026-09-14T15:20:00.000Z", links),
      note(12, "call", "in", "The caterer rang: the ovens are coming at two, not three.\nThey need the back stairs clear until four and somebody to show them where the three-phase socket is.", "Catherine Tait", "2026-09-11T08:45:00.000Z", links),
      note(13, "note", null, "Last year the top table stood under the balcony, and the speeches could not be heard at the back.", "a former colleague", "2025-09-19T09:05:00.000Z", links),
    ],
  };
};

/** The notes routes alone, for a page whose other answers come from elsewhere. */
async function notesOf(page: Page, venue: string, now: Mode, clock: () => number = Date.now): Promise<void> {
  await page.route(`${API}/venues/${venue}/notes**`, (route) => answerNotes(route, venue, now, clock));
  await page.route(`${API}/venues/${venue}/notes/**`, (route) => answerNotes(route, venue, now, clock));
}
async function answerNotes(route: any, venue: string, now: Mode, clock: () => number): Promise<void> {
  const request = route.request(), url = new URL(request.url()), path = url.pathname, at = `/venues/${venue}/notes`;
  const refuse = (): Promise<void> => route.fulfill({ status: 500, json: { error: "x", code: "INTERNAL_ERROR" } });
  if (path === `${at}/about`) {
    if (now.lookup === "never") return undefined;
    if (now.lookup === "fail") return refuse();
    const asked = request.postDataJSON();
    if (asked.on !== undefined) return route.fulfill({ json: { data: { found: [now.open], clear: true, named: true, more: false, newEnquiry: false } } });
    return route.fulfill({ json: { data: about(asked.words ?? asked.search ?? "") } });
  }
  if (path === at && request.method() === "POST") {
    if (now.keep === "never") return undefined;
    if (now.keep === "lost") return route.abort("connectionreset");
    const sent = request.postDataJSON();
    const kept = { id: id(60 + now.kept.length), kind: sent.kind, direction: sent.direction ?? null, words: sent.words, author: "Sorcha Reid", at: new Date(clock()).toISOString(), links: LINKS, takeBackUntil: new Date(clock() + 600_000).toISOString() };
    now.kept.unshift(kept);
    return route.fulfill({ status: 201, json: { data: kept } });
  }
  if (path === at) {
    if (now.notes === "never") return undefined;
    if (now.notes === "fail") return refuse();
    if (url.searchParams.has("before")) return now.notes === "older-fails" ? refuse() : route.fulfill({ json: { data: { notes: [], older: null } } });
    return route.fulfill({ json: { data: { notes: [...now.kept, ...now.old], older: now.notes === "older-fails" ? OLDER : null } } });
  }
  const gone = path.slice(at.length + 1);
  now.kept.splice(0, now.kept.length, ...now.kept.filter((one: any) => one.id !== gone));
  return route.fulfill({ json: { data: { id: gone } } });
}

async function open(page: Page, width: number, height: number, now: Mode, path: string): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.addInitScript((venueId: string) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: { id: "00000000-0000-4000-8000-000000008591", email: "sorcha@notes.example.test", role: "manager", platformRole: "none", venueId, name: "Sorcha Reid" }, writable: false });
  }, VENUE);
  await page.route(`${API}/**`, async (route: any) => {
    const url = new URL(route.request().url()), at = url.pathname;
    const say = (data: unknown): Promise<void> => route.fulfill({ json: { data } });
    if (at === "/enquiries") return route.fulfill({ json: { data: [ROW, TOMS_ROW], meta: { total: ((({ submitted: 2, under_review: 2, approved: 14, rejected: 4, withdrawn: 1 }) as Record<string, number>)[new URL(route.request().url()).searchParams.get("status") ?? ""] ?? 23), limit: 20, offset: 0, order: "created_desc" } } });
    if (at === "/enquiries/reply-alarm") return say({ thresholdHours: 24, overdue: 0, enquiries: [], waiting: 0 });
    if (at === `/enquiries/${ENQUIRY}`) return say(ROW);
    if (at === `/enquiries/${TOMS}`) return say(TOMS_ROW);
    if (at === `/enquiries/${TOMS}/history` || at === `/enquiries/${ENQUIRY}/history` || at === "/clients/upcoming" || at === "/clients/recent") return say([]);
    if (at === `/clients/file/contact/${FRASER}`) return say(FILE);
    if (at === "/crm/pipeline") return say({ opportunities: [DEAL_ROW], todayTasks: [], stageCounts: Object.fromEntries(STAGES.map((s) => [s, s === "new" ? 1 : 0])), stageValues: Object.fromEntries(STAGES.map((s) => [s, s === "new" ? 1_240_000 : 0])),
      due: { overdue: 0, today: 0 }, pipelineValueMinor: 1_240_000, currency: "GBP", page: { total: 1, limit: 50, offset: 0, taskTotal: 0, taskLimit: 50, taskOffset: 0 } });
    if (at === `/opportunities/${DEAL}`) return say({ opportunity: DEAL_ROW, tasks: [], proposals: [], history: [], contact: null, room: "Grand Hall", latestQuote: null, activities: [
      line(1, "call", "in", "Elaine Fraser rang, wants 120 chairs not 100, ring back Friday", "Catherine Tait", "2026-12-22T11:05:00.000Z"),
      line(2, "call", "out", LONG, "Sorcha Reid", "2026-12-21T15:40:00.000Z"),
      line(3, "note", null, "Kept before a note said whose it was.", null, "2026-12-21T10:20:00.000Z"),
      line(4, "system", null, "Opportunity created.", null, "2026-12-21T10:00:00.000Z"),
    ] });
    if (at === `/venues/${VENUE}` || at === "/venues") {
      const venue = { id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London",
        spaces: [{ id: HALL, venueId: VENUE, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [], sortOrder: 0 }] };
      return say(at === "/venues" ? [venue] : venue);
    }
    if (at === "/notifications/unread-count") return say({ unread: 0 });
    if (at.startsWith("/notifications")) return say([]);
    console.log(`  not staged: ${route.request().method()} ${at}`);
    return route.fulfill({ status: 404, json: { error: "Not found", code: "NOT_FOUND" } });
  });
  await notesOf(page, VENUE, now);
  page.on("pageerror", (error) => { console.log(`  PAGE ERROR ${error.message}`); });
  await page.goto(path);
}

async function shot(page: Page, name: string, part: string | null = null): Promise<void> {
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  const wide = await page.evaluate(() => ["html", ".dashboard-layout-header", ".note-box__scroll", ".notes-on"].flatMap((where) => {
    const over = [...document.querySelectorAll(where)].map((e) => e.scrollWidth - e.clientWidth).filter((by) => by > 0);
    return over.length === 0 ? [] : [`${where} ${String(Math.max(...over))} px`];
  }));
  if (wide.length > 0) console.log(`  ${name}: SIDEWAYS ${wide.join(", ")}`);
  const small = await page.evaluate(() => [...document.querySelectorAll(".note-box button, .note-box textarea, .note-box input[type=search], .note-box input[type=text], .note-sort label, .notes-on button, .dashboard-layout-write")]
    .map((e) => { const b = e.getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height), t: (e.getAttribute("aria-label") ?? e.textContent ?? "").slice(0, 30) }; }).filter((b) => b.w > 0 && (b.h < 24 || b.w < 24)));
  if (small.length > 0) console.log(`  ${name}: SMALL ${JSON.stringify(small)}`);
  if (part !== null) {
    const faint = await unreadableText(page, part, name);
    if (faint.length > 0) console.log(`  ${name}: FAINT ${JSON.stringify(faint)}`);
  }
}
const WRITE = { name: /^Write down/u };
const boxOf = (page: Page) => page.getByRole("dialog", { name: "Write down", exact: true });
const wordsOf = (page: Page) => boxOf(page).getByLabel("A call or a note", { exact: true });

for (const [size, width, height] of SIZES) {
  test(`the box at ${size}`, async ({ page }) => {
    test.setTimeout(240_000);
    const now = mode();
    await open(page, width, height, now, "/dashboard?view=enquiries");
    await expect(page.getByRole("button", { name: /^Elaine Fraser,/u })).toBeVisible({ timeout: 30_000 });
    const box = boxOf(page), words = wordsOf(page);
    await shot(page, `${size}-a1-the-header`);
    await page.getByRole("button", WRITE).click();
    await expect(words).toBeFocused();
    await shot(page, `${size}-a2-empty`, ".note-box");
    now.lookup = "never";
    await words.fill("Elaine Fraser rang, wants 120 chairs");
    await expect(box.getByText("Looking up who it is about…")).toBeVisible();
    await shot(page, `${size}-a3-looking-up`, ".note-box");
    now.lookup = "fail";
    await words.fill("Elaine Fraser rang, wants 120 chairs not 100");
    await expect(box.getByText("could not be looked up just now", { exact: false })).toBeVisible();
    await shot(page, `${size}-a4-not-looked-up`, ".note-box");
    now.lookup = "ok";
    await box.getByRole("button", { name: "Look again" }).click();
    await expect(box.getByText("wedding, Friday 14 May 2027", { exact: true })).toBeVisible();
    await shot(page, `${size}-a5-one-clear`, ".note-box");
await show(page, "note-one", width, null, 900);
    await box.getByRole("button", { name: "Change", exact: true }).click();
    await shot(page, `${size}-a6-change`, ".note-box");
    await words.fill("Elaine Murray rang about the boat dinner, ring back Friday");
    await expect(box.getByRole("heading", { name: "Which one is it about?" })).toBeVisible();
    await shot(page, `${size}-a7-two-alike`, ".note-box");
await show(page, "note-two", width, null, 900);
    await box.getByRole("button", { name: "Keep", exact: true }).click();
    await expect(box.getByText("Say who or what it is about, then press Keep.")).toBeVisible();
    await shot(page, `${size}-a8-pressed-too-soon`, ".note-box");
    await words.fill("Dinner for 80 on 14 May 2027, will ring back, 07700 900619");
    await expect(box.getByRole("button", { name: "This is a new enquiry" })).toBeVisible();
    await shot(page, `${size}-a9-a-new-enquiry`, ".note-box");
    await words.fill(`Elaine Fraser rang. ${"She went on about the chairs. ".repeat(140)}`);
    await expect(box.getByText(/^This is \d+ characters more than one note holds\.$/u)).toBeVisible();
    await shot(page, `${size}-a10-too-long`, ".note-box");
  });

  test(`one client's record open and another named, at ${size}`, async ({ page }) => {
    test.setTimeout(240_000);
    const now = mode();
    // The enquiry that is open answers as itself: the note is on it, and nothing else is.
    now.open = asOpen(ENQUIRY, FRASER_IS);
    await open(page, width, height, now, "/dashboard?view=enquiries");
    await page.getByRole("button", { name: /^Elaine Fraser,/u }).click({ timeout: 30_000 });
    const box = boxOf(page), words = wordsOf(page);
    await page.getByRole("button", WRITE).click();
    const keep = box.getByRole("button", { name: /^Keep on Elaine Fraser/u });
    await expect(keep).toBeVisible();
    await words.fill("Tom Reid rang, sixty for lunch, wants the ramp at the side door");
    await expect(box.locator(".note-about__instead").getByText("The words name Tom Reid", { exact: false })).toBeVisible();
    await expect(box.getByText("is open now, and this note was begun before.", { exact: false })).toHaveCount(0);
    await shot(page, `${size}-g1-the-words-name-another`, ".note-box");
    await keep.click();
    await expect(box.getByRole("alert").filter({ hasText: "Say which of them it is on" })).toBeVisible();
    await shot(page, `${size}-g2-pressed-before-saying-which`, ".note-box");
    await words.fill("Elaine Murray rang, eighty for the boat dinner");
    await expect(box.getByText("Which one is it about?", { exact: false })).toBeVisible();
    await shot(page, `${size}-g3-two-of-that-name`, ".note-box");
    now.lookup = "fail";
    await words.fill("Elaine Murray rang, eighty for the boat dinner, ring back Friday");
    await expect(box.getByText("could not be looked up just now", { exact: false })).toBeVisible();
    await shot(page, `${size}-g4-the-names-not-looked-up`, ".note-box");
    now.lookup = "ok";
    await words.fill("wants 120 chairs not 100");
    await expect(box.getByText("The words", { exact: false })).toHaveCount(0);
    await page.keyboard.press("Escape");
    const back = page.getByRole("button", { name: "Back to enquiries" });
    if (await back.count() > 0) await back.click();
    now.open = asOpen(TOMS, TOM_IS);
    await page.getByRole("button", { name: /^Tom Reid,/u }).click();
    await page.getByRole("button", WRITE).click();
    await expect(box.getByText("Tom Reid is open now, and this note was begun before.", { exact: false })).toBeVisible();
    await shot(page, `${size}-g5-another-record-is-open-now`, ".note-box");
  });

  test(`a lost answer, and one taken back, at ${size}`, async ({ page }) => {
    test.setTimeout(240_000);
    const now = mode({ keep: "lost" });
    await open(page, width, height, now, "/dashboard?view=enquiries");
    await expect(page.getByRole("button", { name: /^Elaine Fraser,/u })).toBeVisible({ timeout: 30_000 });
    const box = boxOf(page), words = wordsOf(page);
    await page.getByRole("button", WRITE).click();
    await words.fill("Elaine Fraser rang, wants 120 chairs not 100, ring back Friday");
    const keep = box.getByRole("button", { name: /^Keep on Elaine Fraser/u });
    await keep.click();
    await expect(box.getByText("No answer came", { exact: false })).toBeVisible();
    await shot(page, `${size}-b1-no-answer`, ".note-box");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Write down, a note is waiting to be kept" })).toBeVisible();
    await shot(page, `${size}-b2-waits-in-the-header`);
    await page.getByRole("button", WRITE).click();
    now.keep = "never";
    await expect(keep).toBeVisible();
    await keep.click();
    await expect(box.getByRole("button", { name: "Keeping it…" })).toBeVisible();
    await shot(page, `${size}-b3-keeping`, ".note-box");
  });

  test(`kept, and taken back, at ${size}`, async ({ page }) => {
    test.setTimeout(240_000);
    const now = mode({ old: [] });
    await open(page, width, height, now, "/dashboard?view=enquiries");
    await expect(page.getByRole("button", { name: /^Elaine Fraser,/u })).toBeVisible({ timeout: 30_000 });
    const box = boxOf(page);
    await page.getByRole("button", WRITE).click();
    await wordsOf(page).fill("Elaine Fraser rang, wants 120 chairs not 100, ring back Friday");
    await box.getByRole("button", { name: /^Keep on Elaine Fraser/u }).click();
    await expect(page.getByText("Kept on Elaine Fraser", { exact: false })).toBeVisible();
    await shot(page, `${size}-c1-kept`);
    await page.getByRole("button", WRITE).click();
    await expect(box.getByRole("heading", { name: "You kept these just now" })).toBeVisible();
    await shot(page, `${size}-c2-kept-just-now`, ".note-box");
    await box.getByRole("button", { name: "Take it back", exact: true }).click();
    await expect(box.getByText("Taken back: nobody reads it any more.", { exact: false })).toBeVisible();
    await shot(page, `${size}-c3-taken-back`, ".note-box");
  });

  test(`read on the enquiry, the client's page and the deal at ${size}`, async ({ page }) => {
    test.setTimeout(240_000);
    const now = mode({ notes: "never" });
    await open(page, width, height, now, "/dashboard?view=enquiries");
    await page.getByRole("button", { name: /^Elaine Fraser,/u }).click({ timeout: 30_000 });
    const read = page.getByRole("region", { name: "Calls and notes", exact: true });
    await expect(read.getByText("Reading the notes…")).toBeVisible();
    await read.scrollIntoViewIfNeeded();
    await shot(page, `${size}-d1-reading`, ".notes-on");
    now.notes = "older-fails";
    await page.reload();
    await page.getByRole("button", { name: /^Elaine Fraser,/u }).click({ timeout: 30_000 });
    await read.getByRole("button", { name: "Older", exact: true }).click();
    await expect(read.getByText("The older notes could not be read just now.", { exact: false })).toBeVisible();
    await read.scrollIntoViewIfNeeded();
    await shot(page, `${size}-d2-on-the-enquiry-older-not-read`, ".notes-on");
    await page.goto(`/dashboard?view=search&client=contact:${FRASER}`);
    await expect(read.getByRole("listitem")).toHaveCount(3, { timeout: 30_000 });
    await shot(page, `${size}-d3-the-client`, ".notes-on");
    await read.scrollIntoViewIfNeeded();
    await shot(page, `${size}-d4-the-client-lower-down`, ".notes-on");
    now.notes = "fail";
    await page.reload();
    await expect(read.getByRole("button", { name: "Read them again" })).toBeVisible({ timeout: 30_000 });
    await read.scrollIntoViewIfNeeded();
    await shot(page, `${size}-d5-the-client-not-read`, ".notes-on");
    await page.goto(`/dashboard?view=pipeline&opportunity=${DEAL}`);
    const call = page.getByText("They rang us, written down by Catherine Tait", { exact: false }).first();
    await expect(call).toBeVisible({ timeout: 30_000 });
    await call.scrollIntoViewIfNeeded();
    await shot(page, `${size}-d6-the-deal`);
    now.open = { kind: "deal", id: DEAL, name: "Fraser wedding", others: 0, detail: "Elaine Fraser", occasion: "wedding", day: "2027-05-14", inTouch: { id: FRASER, name: "Elaine Fraser" }, links: { deal: DEAL } };
    await page.getByRole("button", WRITE).click();
    await expect(boxOf(page).getByRole("button", { name: "Keep on the deal Fraser wedding", exact: true })).toBeVisible();
    await shot(page, `${size}-d7-about-the-deal-that-is-open`, ".note-box");
  });

  test(`read in the Diary's drawer at ${size}`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width, height });
    await emulate(page);
    const now = mode(onBooking("00000000-0000-4000-8000-000000009202", "Hammermen annual dinner", "2026-09-17"));
    // The Diary's own stand-in keeps its clock on 16 September 2026.
    await notesOf(page, "00000000-0000-4000-8000-000000009001", now, () => Date.parse("2026-09-16T08:00:00.000Z"));
    await page.goto("/diary?view=week&date=2026-09-17");
    const booking = page.getByRole("button", { name: /^Hammermen annual dinner — /u });
    await booking.click({ timeout: 30_000 });
    const read = page.getByRole("dialog", { name: "Booking details" }).getByRole("region", { name: "Calls and notes", exact: true });
    await expect(read.getByRole("listitem")).toHaveCount(3);
    await read.scrollIntoViewIfNeeded();
    await shot(page, `${size}-e1-the-drawer`, ".notes-on");
    await read.getByRole("button", { name: "Write one down" }).click();
    await expect(wordsOf(page)).toBeFocused();
    await shot(page, `${size}-e2-the-box-over-the-drawer`, ".note-box");
    now.notes = "fail";
    await page.goto("/diary?view=week&date=2026-09-17");
    await booking.click({ timeout: 30_000 });
    await expect(read.getByRole("button", { name: "Read them again" })).toBeVisible();
    await read.scrollIntoViewIfNeeded();
    await shot(page, `${size}-e3-the-drawer-not-read`, ".notes-on");
  });

  test(`read on the Day Board's open slot, and never on the wall, at ${size}`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width, height });
    const HOUSE = "20000000-0000-4000-8000-000000000002", ROOM = "30000000-0000-4000-8000-000000000001";
    const NOON = new Date("2026-10-03T12:00:00.000Z");
    const now = mode(onBooking("50000000-0000-4000-8000-000000000002", "Chamber dinner", "2026-10-03"));
    const booking = { entryType: "booking", id: "50000000-0000-4000-8000-000000000002", spaceId: ROOM, kind: "ink", status: "active", state: "ink", title: "Chamber dinner", eventType: "dinner", startsAt: "2026-10-03T12:05:00.000Z", endsAt: "2026-10-03T15:00:00.000Z",
      rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null, guestCount: 120 };
    await page.clock.setFixedTime(NOON);
    await page.addInitScript((venueId: string) => {
      Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
      Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: { id: "00000000-0000-4000-8000-000000008592", email: "keeper@notes.example.test", role: "hallkeeper", platformRole: "none", venueId, name: "Calum Keeper" }, writable: false });
    }, HOUSE);
    await page.route(`${API}/**`, (route: any) => {
      const at = new URL(route.request().url()).pathname;
      if (at === "/calendar") return route.fulfill({ json: { data: { venueId: HOUSE, range: { from: "2026-10-02T23:00:00.000Z", to: "2026-10-03T23:00:00.000Z" }, rooms: [{ id: ROOM, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }], entries: [booking],
        conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." } } } } } });
      if (at === `/venues/${HOUSE}`) return route.fulfill({ json: { data: { id: HOUSE, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [] } } });
      if (at === `/venues/${HOUSE}/requests` || at.startsWith("/notifications")) return route.fulfill({ json: { data: [] } });
      return route.abort("connectionrefused");
    });
    const asked: string[] = [];
    page.on("request", (request) => { if (request.url().includes("/notes")) asked.push(request.url()); });
    await notesOf(page, HOUSE, now, () => NOON.getTime());
    await page.goto("/hallkeeper/today");
    const card = page.getByRole("button", { name: /^Chamber dinner,/u }).first();
    await card.click({ timeout: 30_000 });
    const read = page.getByRole("region", { name: "Grand Hall: Chamber dinner" }).getByRole("region", { name: "Calls and notes", exact: true });
    await expect(read.getByRole("listitem")).toHaveCount(3);
    await read.scrollIntoViewIfNeeded();
    await shot(page, `${size}-f1-the-open-slot`, ".notes-on");
    now.notes = "fail";
    await page.reload();
    if (await read.count() === 0) await card.click({ timeout: 30_000 });
    await expect(read.getByRole("button", { name: "Read them again" })).toBeVisible();
    await read.scrollIntoViewIfNeeded();
    await shot(page, `${size}-f2-the-open-slot-not-read`, ".notes-on");
    if (width === 1440) {
      asked.length = 0;
      await page.goto("/hallkeeper/today?register=wall");
      await expect(page.getByRole("region", { name: "Grand Hall" })).toBeVisible({ timeout: 30_000 });
      await shot(page, `${size}-f3-the-wall`);
      console.log(`  the wall asked for notes: ${asked.length === 0 ? "never" : "YES, IT MUST NOT"}`);
    }
  });
}
