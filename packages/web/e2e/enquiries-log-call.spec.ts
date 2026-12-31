import { expect, test, type Page, type Request } from "@playwright/test";
import type { CalendarResponse, EnquirySentenceReading, KnownCallers } from "@omnitwin/types";
import type { Enquiry } from "../src/api/enquiries.js";
import { unreadableText } from "./support/readability.js";
import { repliesAnswered } from "./support/enquiry-replies.js";
import { walkBackUp } from "./support/covered-focus.js";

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

const sidewaysBy = (page: Page): Promise<number> =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe("Log a call on the Enquiries desk", () => {
  test("keeps a call whose answer was lost on a phone, offers it from the list, and logs it once", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const desk = await openDesk(page, { people: [], more: false });
    await page.getByRole("button", { name: "Log a call", exact: true }).click();
    const call = page.getByRole("region", { name: "Log a call", exact: true });
    await call.getByLabel("What they said", { exact: true }).fill(NOTE);
    await expect(call.getByLabel("Name", { exact: true })).toHaveValue("Una Kerr");
    await expect(call.getByText("Not in a field: “bringing a piper”. The whole note is kept with the enquiry.", { exact: true })).toBeVisible();
    expect(await sidewaysBy(page)).toBeLessThanOrEqual(0);
    expect(await unreadableText(page, ".call-intake", "a call on a phone")).toEqual([]);

    // The line drops as it is logged: nobody can tell yet, and the page says that, in view.
    // The press comes before the caller has been looked up, and waits for that by itself.
    desk.loseTheAnswer = true;
    await call.getByRole("button", { name: "Log it", exact: true }).click();
    const lost = call.getByText("No answer came, so nobody can tell yet whether the call was logged.", { exact: false });
    await expect(lost).toBeInViewport();
    expect(await unreadableText(page, ".call-intake", "a lost answer on a phone")).toEqual([]);

    // Going back up the call and the desk, the keyboard's place never lies under the header.
    const back = await walkBackUp(page);
    expect(back.places).toBeGreaterThan(8);
    expect(back.covered).toEqual([]);

    // Put away: the list offers it without a word on whether it was logged, and the focus is on
    // the button that opens a call. Opened again, the call still says that nobody can tell.
    await call.getByRole("button", { name: "Back to enquiries", exact: true }).click();
    await expect(page.getByRole("button", { name: "Log a call", exact: true })).toBeFocused();
    const kept = page.getByText("You have not finished with a call:", { exact: true });
    await expect(kept).toBeVisible();
    await page.getByRole("button", { name: /^Una Kerr/u }).first().click();
    await expect(call.getByLabel("What they said", { exact: true })).toHaveValue(NOTE);
    await expect(lost).toBeInViewport();
    desk.loseTheAnswer = false;
    await call.getByRole("button", { name: "Log it", exact: true }).click();
    await expect(page.getByText("Note of the call", { exact: true })).toBeVisible();
    expect(desk.presses).toHaveLength(2);
    const [first, second] = desk.presses;
    expect(first?.headers()["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/u);
    expect(second?.headers()["idempotency-key"]).toBe(first?.headers()["idempotency-key"]);
    expect(second?.postData()).toBe(first?.postData());
    await page.getByRole("button", { name: /Back to enquiries/u }).click();
    await expect(kept).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Una Kerr,/u })).toHaveCount(1);
  });

  test("is written, put right and logged with the keyboard alone, and Escape keeps what was typed", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const desk = await openDesk(page, BOTH);
    const open = page.getByRole("button", { name: "Log a call", exact: true });
    await open.focus();
    await page.keyboard.press("Enter");
    const call = page.getByRole("region", { name: "Log a call", exact: true });
    await expect(call.getByLabel("What they said", { exact: true })).toBeFocused();
    await page.keyboard.type(NOTE);

    // A guess says that it is one, and two people the venue knows share the number.
    const guests = call.getByLabel("Guests", { exact: true });
    await expect(guests).toHaveValue("60");
    await expect(guests).toHaveAccessibleDescription("Check this. A number on its own: read as the guest count.");
    await expect(call.getByRole("group", { name: "Is the caller one of these?", exact: true })).toBeVisible();
    await expect(call.getByText("All 2 rooms free on Saturday 12 June 2027.", { exact: true })).toBeVisible();
    expect(await unreadableText(page, ".call-intake", "a call at a desk")).toEqual([]);

    await page.keyboard.press("Escape");
    await expect(call).toHaveCount(0);
    await expect(open).toBeFocused();
    await expect(page.getByText("You have a call not logged yet:", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: /^Una Kerr/u }).first().focus();
    await page.keyboard.press("Enter");
    await expect(call.getByLabel("What they said", { exact: true })).toHaveValue(NOTE);

    await guests.focus();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("65");
    const ruaridh = call.getByRole("radio", { name: /^Ruaridh Kerr, Kerr and Sons/u });
    await ruaridh.focus();
    await page.keyboard.press("Space");
    await expect(ruaridh).toBeChecked();
    // Enter in a field logs the call, as it does in any form.
    await guests.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Note of the call", { exact: true })).toBeVisible();
    expect(desk.presses).toHaveLength(1);
    expect(desk.presses[0]?.postDataJSON()).toMatchObject({ sentence: NOTE, name: "Una Kerr", guests: 65, contactId: RUARIDH_ID, spoke: true });
  });
});
