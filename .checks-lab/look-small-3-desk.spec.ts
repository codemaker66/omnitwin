import { expect, test, type Page, type Request } from "@playwright/test";
import type { CalendarResponse, EnquirySentenceReading, KnownCallers } from "@omnitwin/types";
import type { Enquiry } from "../src/api/enquiries.js";
import { unreadableText } from "./support/readability.js";
import { repliesAnswered } from "./support/enquiry-replies.js";

// ---------------------------------------------------------------------------
// E2E: "Log a call" on the Enquiries desk when the day is not kind (T-1024).
//
// Whoever answers the phone writes one note, and it is read back as fields.
// Here, on a phone, the answer to "Log it" never comes, and they go back to the
// list: the call is offered there and goes under the key of the first press,
// so the venue holds it once. At a desk, with the keyboard
// alone, a guess says that it is one, two people share the caller's number,
// and Escape puts the call away without losing a word. The API is emulated as
// it serves the desk; the journeys walk the same box against the real one.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const VENUE_ID = "00000000-0000-4000-8000-000000008301";
const HALL_ID = "00000000-0000-4000-8000-000000008302";
const SALOON_ID = "00000000-0000-4000-8000-000000008303";
const MADE_ID = "00000000-0000-4000-8000-000000008304";
const UNA_ID = "00000000-0000-4000-8000-000000008305";
const RUARIDH_ID = "00000000-0000-4000-8000-000000008306";
const NOTE = "Una Kerr, 07700 900512, wedding on 12 June 2027 in the Saloon, about 60, bringing a piper";

const EARLIER: Enquiry = {
  id: "00000000-0000-4000-8000-000000008307", venueId: VENUE_ID, spaceId: HALL_ID, configurationId: null, userId: null,
  guestEmail: "elaine@calls.example.test", guestPhone: null, guestName: null, state: "submitted", name: "Elaine Fraser",
  email: "elaine@calls.example.test", preferredDate: "2027-05-14", eventType: "wedding", estimatedGuests: 120, message: null,
  source: "website", roomChosen: true, createdAt: "2026-12-20T09:00:00.000Z", updatedAt: "2026-12-20T09:00:00.000Z",
};
const LOGGED: Enquiry = {
  ...EARLIER, id: MADE_ID, spaceId: SALOON_ID, guestEmail: null, email: null, guestPhone: "07700 900512", guestName: "Una Kerr", name: "Una Kerr",
  preferredDate: "2027-06-12", estimatedGuests: 60, message: NOTE, source: "phone", createdAt: "2026-12-22T09:00:00.000Z", updatedAt: "2026-12-22T09:00:00.000Z",
};
const READING: EnquirySentenceReading = {
  today: "2026-12-22", timeZone: "Europe/London",
  name: { value: "Una Kerr", from: "Una Kerr", confidence: "read", why: null },
  phone: { value: "07700900512", from: "07700 900512", confidence: "read", why: null },
  email: null,
  date: { value: "2027-06-12", from: "12 June 2027", confidence: "read", why: null },
  dayNotRead: null,
  guests: { value: 60, from: "60", confidence: "guessed", why: "A number on its own: read as the guest count." },
  occasion: { value: "wedding", from: "wedding", confidence: "read", why: null },
  room: { value: { spaceId: SALOON_ID, name: "Saloon" }, from: "Saloon", confidence: "read", why: null },
  notUnderstood: ["bringing a piper"],
};
const BOTH: KnownCallers = {
  people: [
    { contactId: UNA_ID, name: "Una Kerr", organisationName: null, email: "una@calls.example.test", phone: "07700 900512", matchedBy: ["phone"] },
    { contactId: RUARIDH_ID, name: "Ruaridh Kerr", organisationName: "Kerr and Sons", email: null, phone: "07700 900512", matchedBy: ["phone"] },
  ],
  more: false,
};

/** The desk's API: what it answers, what was pressed, and whether the next press gets an answer. */
interface Desk {
  known: KnownCallers;
  loseTheAnswer: boolean;
  readonly presses: Request[];
}

async function openDesk(page: Page, known: KnownCallers): Promise<Desk> {
  const desk: Desk = { known, loseTheAnswer: false, presses: [] };
  const kept = new Set<string>();
  await page.addInitScript(({ venueId }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: "00000000-0000-4000-8000-000000008391", email: "sales@calls.example.test", role: "sales", platformRole: "none", venueId, name: "Sorcha Calls" },
      writable: false,
    });
  }, { venueId: VENUE_ID });
  await page.route(`${API}/**`, (route) => {
    if (repliesAnswered(route)) return;
    const request = route.request();
    const { pathname } = new URL(request.url());
    const rows = kept.size > 0 ? [LOGGED, EARLIER] : [EARLIER];
    const single = /^\/enquiries\/([^/]+)(\/history)?$/u.exec(pathname);
    if (pathname === `/venues/${VENUE_ID}/enquiry-intake/read`) {
      void route.fulfill({ json: { data: READING } });
    } else if (pathname === `/venues/${VENUE_ID}/enquiry-intake/known-callers`) {
      void route.fulfill({ json: { data: desk.known } });
    } else if (pathname === `/venues/${VENUE_ID}/enquiry-intake`) {
      desk.presses.push(request);
      // The server keeps the call under its key, and only then is the answer lost.
      kept.add(request.headers()["idempotency-key"] ?? "none");
      if (desk.loseTheAnswer) void route.abort("connectionreset");
      else void route.fulfill({ status: 201, json: { data: { enquiryId: MADE_ID, person: { contactId: UNA_ID, name: "Una Kerr", isNew: desk.known.people.length === 0 }, answered: true } } });
    } else if (pathname === "/enquiries") {
      void route.fulfill({ json: { data: rows, meta: { total: rows.length, limit: 20, offset: 0, order: "created_desc" } } });
    } else if (single !== null) {
      const row = rows.find((candidate) => candidate.id === single[1]);
      if (row === undefined) void route.fulfill({ status: 404, json: { error: "Enquiry not found", code: "NOT_FOUND" } });
      else void route.fulfill({ json: { data: single[2] === "/history" ? [] : row } });
    } else if (pathname === `/venues/${VENUE_ID}` || pathname === "/venues") {
      const space = (id: string, name: string, sortOrder: number): Record<string, unknown> => ({
        id, venueId: VENUE_ID, name, slug: name.toLowerCase().replace(" ", "-"), widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [], sortOrder,
      });
      const venue = { id: VENUE_ID, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null,
        spaces: [space(HALL_ID, "Grand Hall", 0), space(SALOON_ID, "Saloon", 1)] };
      void route.fulfill({ json: { data: pathname === "/venues" ? [venue] : venue } });
    } else if (pathname === "/calendar") {
      const day: CalendarResponse = {
        venueId: VENUE_ID, entries: [], range: { from: "2027-06-11T23:00:00.000Z", to: "2027-06-12T23:00:00.000Z" },
        rooms: [{ id: HALL_ID, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }, { id: SALOON_ID, name: "Saloon", slug: "saloon", sortOrder: 1 }],
        conflicts: { conflicts: [], checks: {
          inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
        } },
      };
      void route.fulfill({ json: { data: day } });
    } else if (pathname === "/notifications/unread-count") {
      void route.fulfill({ json: { data: { unread: 0 } } });
    } else if (pathname.startsWith("/notifications")) {
      void route.fulfill({ json: { data: [] } });
    } else {
      void route.fulfill({ status: 404, json: { error: `Not mocked: ${pathname}` } });
    }
  });
  await page.goto("/dashboard?view=enquiries");
  // The development server sends the staff pages file by file on a first visit: only arrival is given longer.
  await expect(page.getByRole("button", { name: /^Elaine Fraser,/u })).toBeVisible({ timeout: 20_000 });
  return desk;
}

// The small mends of the third batch, looked at: the AI summary in the house's own colours, the page that says the 3D rooms are
// not ready, and the scan desk while it reads again and where nothing was staged.
test.use({ locale: "en-GB", timezoneId: "Europe/London", serviceWorkers: "block" });
test.describe.configure({ timeout: 150_000 });
const OUT = process.env["LAB_OUT"] ?? "test-results";

async function readable(page: Page, root: string): Promise<void> {
  const faint = await unreadableText(page, root, "as it is drawn");
  expect(faint).toEqual([]);
}

for (const [width, height] of [[1440, 900], [390, 844]] as const) {
  const size = String(width);
  test(`the AI summary at ${size}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openDesk(page, { people: [], more: false });
    await page.route(`${API}/ai/status**`, (route) => { void route.fulfill({ json: { data: { configured: true, provider: "anthropic", model: "a model", disabledReason: null } } }); });
    let answer = false;
    await page.route(`${API}/enquiries/*/summary-draft`, (route) => {
      if (!answer) { void route.fulfill({ status: 502, json: { error: "No draft", code: "AI_DRAFT_FAILED" } }); return; }
      void route.fulfill({ json: { data: {
        schemaVersion: "ai_assistant.v0", useCase: "enquiry_summary", title: "Enquiry summary",
        body: "A wedding for about 120 guests on Friday 14 May 2027, asked for in the Grand Hall.\n\nNothing is said yet about the meal, the music or the time of arrival.",
        blockedUnsafeClaims: [], safeLanguageApplied: false, humanReviewRequired: true, provenance: "ai_generated", evidenceStatus: "unverified", sendState: "draft_only",
        generatedAt: "2026-12-22T09:00:00.000Z", digest: "a".repeat(64),
      } } });
    });
    await page.getByRole("button", { name: /^Elaine Fraser,/u }).click();
    const drafts = page.getByText("Draft with AI");
    await expect(drafts).toBeVisible({ timeout: 30_000 });
    await drafts.click();
    const panel = page.locator(".ai-draft-panel");
    await panel.evaluate((element) => { element.scrollIntoView({ block: "center", behavior: "instant" }); });
    await page.waitForTimeout(500);
    await panel.screenshot({ path: `${OUT}/ai-${size}.png` });
    await panel.getByRole("button", { name: "Draft summary" }).click();
    await expect(panel.getByText("The draft could not be written. Continue with manual review.")).toBeVisible();
    await readable(page, ".ai-draft-panel");
    await panel.screenshot({ path: `${OUT}/ai-${size}-refused.png` });
    answer = true;
    await panel.getByRole("button", { name: "Draft summary" }).click();
    await expect(panel.locator("textarea, [class*=body]").first()).toBeVisible();
    await page.waitForTimeout(500);
    await readable(page, ".ai-draft-panel");
    await panel.evaluate((element) => { element.scrollIntoView({ block: "center", behavior: "instant" }); });
    await page.screenshot({ path: `${OUT}/ai-${size}-written.png` });
  });

  test(`the page that says the 3D rooms are not ready at ${size}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/work-in-progress");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(500);
    await readable(page, "main");
    await page.screenshot({ path: `${OUT}/not-ready-${size}.png` });
    await page.keyboard.press("Tab");
    await page.screenshot({ path: `${OUT}/not-ready-${size}-focus.png` });
  });

  test(`the scan desk at ${size}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => {
      Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
      Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
        value: { id: "00000000-0000-4000-8000-000000008392", email: "platform@scans.example.test", role: "staff", platformRole: "admin", venueId: null, name: "Platform Admin" },
        writable: false,
      });
    });
    let files = 156;
    let hold: Promise<void> | null = null;
    await page.route(`${API}/**`, async (route) => {
      const { pathname } = new URL(route.request().url());
      if (!pathname.includes("capture-intake")) { await route.fulfill({ status: 404, json: { error: "Not mocked" } }); return; }
      if (hold !== null) await hold;
      await route.fulfill({ json: { data: {
        status: "staged", consistencyStatus: "consistent", qaStatus: "intake_verified",
        inspection: { schemaVersion: "venviewer.capture-intake.v1", planSha256: "a".repeat(64), inventoryFileCount: 9364, inventoryBytes: 89_601_723_000, hashedFileCount: files,
          plannedFileCount: files, plannedBytes: files === 0 ? 0 : 22_277_494_876, primaryCaptureFiles: files === 0 ? 0 : 1, vendorControlFiles: files === 0 ? 0 : 155, duplicateGroups: 0 },
        stageManifest: { schemaVersion: "venviewer.capture-stage.v1", planSha256: "a".repeat(64), fileCount: files, totalBytes: files === 0 ? 0 : 22_277_494_876 },
        caveats: ["SOURCE_BYTES_ARE_NOT_RUNTIME_READY", "NO_RECONSTRUCTION_QA"], roots: { sourceRoot: "scans/source", stagingRoot: "scans/stage" },
      } } });
    });
    await page.goto("/dev/capture-intake");
    await expect(page.getByRole("heading", { name: "Verified candidate source stage" })).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: `${OUT}/scans-${size}.png`, fullPage: true });
    let go: () => void = () => undefined;
    hold = new Promise((resolve) => { go = resolve; });
    files = 0;
    await page.getByRole("button", { name: /^Re-read/u }).click();
    await expect(page.getByRole("heading", { name: "Verified candidate source stage" })).toBeVisible();
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${OUT}/scans-${size}-reading-again.png` });
    go();
    await expect(page.getByRole("heading", { name: "Nothing staged · the inspection chose no files" })).toBeVisible();
    await page.screenshot({ path: `${OUT}/scans-${size}-nothing-staged.png`, fullPage: true });
  });
}
