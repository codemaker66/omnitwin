import { expect, test, type Page, type Request } from "@playwright/test";
import { CreateNoteSchema, NOTE_LINK_KINDS, NOTE_TAKE_BACK_MINUTES, type Note, type NoteAbout, type NoteSubject } from "@omnitwin/types";
import type { Enquiry } from "../src/api/enquiries.js";
import { unreadableText } from "./support/readability.js";

// ---------------------------------------------------------------------------
// E2E: "Write down" in the staff header when the day is not kind (T-1103).
//
// Whoever answers the phone writes one line, on whatever page they are, and
// whom it is about stands on the screen before anything is kept. Here, on a
// phone, the answer to Keep never comes and they go on to another page: the
// note waits in the header and goes under the key of the first press, so the
// venue holds it once, and it is read on the enquiry it is about. At a desk,
// with the keyboard alone, two clients have one name, neither is taken until
// one is chosen, and the note is taken back. The words are in no address. The
// API is emulated as it serves the desk; the journeys walk the same box
// against the real one.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const id = (n: number): string => `00000000-0000-4000-8000-0000000084${String(n).padStart(2, "0")}`;
const VENUE_ID = id(1);
const HALL_ID = id(2);
const ENQUIRY_ID = id(3);
const FRASER_ID = id(4);
const BRIDE_ID = id(5);
const ROWER_ID = id(6);
const DEAL_ID = id(7);

const ENQUIRY: Enquiry = {
  id: ENQUIRY_ID, venueId: VENUE_ID, spaceId: HALL_ID, configurationId: null, userId: null,
  guestEmail: "elaine@notes.example.test", guestPhone: null, guestName: null, state: "submitted", name: "Elaine Fraser",
  email: "elaine@notes.example.test", preferredDate: "2027-05-14", eventType: "wedding", estimatedGuests: 100, message: null,
  source: "website", roomChosen: true, createdAt: "2026-12-20T09:00:00.000Z", updatedAt: "2026-12-20T09:00:00.000Z",
};

const person = (contactId: string, name: string, about: Pick<NoteSubject, "detail" | "occasion" | "day" | "links">): NoteSubject =>
  ({ kind: "contact", id: contactId, name, others: 0, inTouch: { id: contactId, name }, ...about });
const FRASER = person(FRASER_ID, "Elaine Fraser", { detail: null, occasion: "wedding", day: "2027-05-14", links: { contact: FRASER_ID, enquiry: ENQUIRY_ID } });
const BRIDE = person(BRIDE_ID, "Elaine Murray", { detail: null, occasion: "wedding", day: "2027-06-12", links: { contact: BRIDE_ID, deal: DEAL_ID } });
const ROWER = person(ROWER_ID, "Elaine Murray", { detail: "Kelvin Rowing Society", occasion: null, day: null, links: { contact: ROWER_ID } });

function whom(words: string): NoteAbout {
  const found = words.includes("Elaine Fraser") ? [FRASER] : words.includes("Elaine Murray") ? [BRIDE, ROWER] : [];
  return { found, clear: found.length === 1, named: found.length > 0, more: false, newEnquiry: false };
}

/** The desk's API: what was pressed, what was taken back, where anything was asked, and whether the next press gets an answer. */
interface Desk {
  loseTheAnswer: boolean;
  readonly presses: Request[];
  readonly takenBack: string[];
  readonly addresses: string[];
}

async function openDesk(page: Page): Promise<Desk> {
  const desk: Desk = { loseTheAnswer: false, presses: [], takenBack: [], addresses: [] };
  const kept = new Map<string, Note>();
  page.on("request", (request) => { desk.addresses.push(decodeURIComponent(request.url())); });
  await page.addInitScript(({ venueId, userId }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: userId, email: "sales@notes.example.test", role: "sales", platformRole: "none", venueId, name: "Sorcha Notes" },
      writable: false,
    });
  }, { venueId: VENUE_ID, userId: id(91) });
  await page.route(`${API}/**`, (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const { pathname } = url;
    const notes = `/venues/${VENUE_ID}/notes`;
    if (pathname === `${notes}/about`) {
      const asked = request.postDataJSON() as { readonly words?: string };
      void route.fulfill({ json: { data: whom(asked.words ?? "") } });
    } else if (pathname === notes && request.method() === "POST") {
      desk.presses.push(request);
      // The server keeps the note under its key, and only then is the answer lost.
      const key = request.headers()["idempotency-key"] ?? "none";
      const sent = CreateNoteSchema.parse(request.postDataJSON());
      const before = kept.get(key);
      const note: Note = before ?? {
        id: crypto.randomUUID(), kind: sent.kind, direction: sent.direction, words: sent.words, author: "Sorcha Notes", at: new Date().toISOString(),
        links: NOTE_LINK_KINDS.flatMap((kind) => {
          const on = sent.links[kind];
          return on === undefined ? [] : [{ kind, id: on, name: kind === "deal" ? "Murray wedding" : kind === "enquiry" ? "Elaine Fraser" : "Elaine" }];
        }),
        takeBackUntil: new Date(Date.now() + NOTE_TAKE_BACK_MINUTES * 60_000).toISOString(),
      };
      kept.set(key, note);
      if (desk.loseTheAnswer) void route.abort("connectionreset");
      else void route.fulfill({ status: before === undefined ? 201 : 200, json: { data: note } });
    } else if (pathname === notes) {
      const on = [...url.searchParams.values()][0];
      void route.fulfill({ json: { data: { notes: [...kept.values()].filter((note) => note.links.some((link) => link.id === on)), older: null } } });
    } else if (pathname.startsWith(`${notes}/`)) {
      const noteId = pathname.slice(notes.length + 1);
      desk.takenBack.push(noteId);
      for (const [key, note] of kept) if (note.id === noteId) kept.delete(key);
      void route.fulfill({ json: { data: { id: noteId } } });
    } else if (pathname === "/enquiries") {
      void route.fulfill({ json: { data: [ENQUIRY], meta: { total: 1, limit: 20, offset: 0, order: "created_desc" } } });
    } else if (pathname === `/enquiries/${ENQUIRY_ID}`) {
      void route.fulfill({ json: { data: ENQUIRY } });
    } else if (pathname === `/enquiries/${ENQUIRY_ID}/history` || pathname === "/clients/upcoming" || pathname === "/clients/recent") {
      void route.fulfill({ json: { data: [] } });
    } else if (pathname === `/venues/${VENUE_ID}` || pathname === "/venues") {
      const venue = { id: VENUE_ID, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null,
        spaces: [{ id: HALL_ID, venueId: VENUE_ID, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [], sortOrder: 0 }] };
      void route.fulfill({ json: { data: pathname === "/venues" ? [venue] : venue } });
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
  await expect(page.locator("button[data-enquiry-id]").filter({ has: page.locator(".enq-row__title").getByText("Elaine Fraser", { exact: true }) })).toBeVisible({ timeout: 20_000 });
  return desk;
}

/** How far the page, or one part of it, runs past its own right edge. */
const sidewaysBy = (page: Page, part = "html"): Promise<number> =>
  page.locator(part).first().evaluate((element) => element.scrollWidth - element.clientWidth);

/** The page opened from More, as a person changes page on a phone. */
async function goTo(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.locator(".dashboard-layout-more-links").getByRole("button", { name, exact: true }).click();
}

test.describe("Write down in the staff header", () => {
  test("keeps a note whose answer was lost on a phone, waits with it on another page, and is read once on the enquiry", async ({ page }) => {
    const words = "Elaine Fraser rang, wants 120 chairs not 100, ring back Friday";
    await page.setViewportSize({ width: 390, height: 844 });
    const desk = await openDesk(page);
    expect(await sidewaysBy(page, ".dashboard-layout-header")).toBeLessThanOrEqual(0);
    await page.getByRole("button", { name: "Write down", exact: true }).click();
    const box = page.getByRole("dialog", { name: "Write down", exact: true });
    const field = box.getByLabel("A call or a note", { exact: true });
    await expect(field).toBeFocused();
    await field.fill(words);
    await expect(box.getByText("wedding, Friday 14 May 2027", { exact: true })).toBeVisible();
    await expect(box.getByRole("radio", { name: "They rang us", exact: true })).toBeChecked();
    await expect(box.getByText("This counts as being in touch with Elaine Fraser.", { exact: true })).toBeVisible();
    const keep = box.getByRole("button", { name: "Keep on Elaine Fraser’s record and enquiry", exact: true });
    // The button that says where it goes is in reach on the narrowest phone too.
    for (const size of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(size);
      await expect(keep).toBeInViewport({ ratio: 1 });
      expect(await sidewaysBy(page), `the page at ${String(size.width)} px`).toBeLessThanOrEqual(0);
      expect(await sidewaysBy(page, ".note-box__scroll"), `the box at ${String(size.width)} px`).toBeLessThanOrEqual(0);
      expect(await sidewaysBy(page, ".dashboard-layout-header"), `the header at ${String(size.width)} px`).toBeLessThanOrEqual(0);
    }
    expect(await unreadableText(page, ".note-box", "a note on a phone")).toEqual([]);

    // The line drops as it is kept: nobody can tell yet, and the box says that, in view.
    desk.loseTheAnswer = true;
    await keep.click();
    const lost = box.getByText("No answer came, so nobody can tell yet whether the note was kept.", { exact: false });
    await expect(lost).toBeInViewport();
    expect(await unreadableText(page, ".note-box", "a lost answer on a phone")).toEqual([]);

    // Put away and gone on to another page: the header says that it waits, and it is all there.
    await box.getByRole("button", { name: "Close, and keep what you wrote", exact: true }).click();
    const waiting = page.getByRole("button", { name: "Write down, a note is waiting to be kept", exact: true });
    await expect(waiting).toBeFocused();
    await goTo(page, "Clients");
    await expect(page.getByRole("searchbox", { name: "Search clients" })).toBeVisible();
    await waiting.click();
    await expect(field).toHaveValue(words);
    await expect(lost).toBeInViewport();
    desk.loseTheAnswer = false;
    await keep.click();
    await expect(page.getByText("Kept on Elaine Fraser’s record and enquiry.", { exact: false })).toBeVisible();
    await expect(box).toHaveCount(0);
    expect(desk.presses).toHaveLength(2);
    const [first, second] = desk.presses;
    expect(first?.headers()["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/u);
    expect(second?.headers()["idempotency-key"]).toBe(first?.headers()["idempotency-key"]);
    expect(second?.postData()).toBe(first?.postData());

    // Read where it belongs, once.
    await goTo(page, "Enquiries");
    await page.locator("button[data-enquiry-id]").filter({ has: page.locator(".enq-row__title").getByText("Elaine Fraser", { exact: true }) }).click();
    const read = page.getByRole("region", { name: "Calls and notes", exact: true });
    await expect(read.getByRole("listitem")).toHaveCount(1);
    await expect(read.getByText("They rang us", { exact: true })).toBeVisible();
    await expect(read.getByText(words, { exact: true })).toBeVisible();
    expect(await sidewaysBy(page)).toBeLessThanOrEqual(0);
    expect(await unreadableText(page, ".notes-on", "the notes on an enquiry on a phone")).toEqual([]);
    expect(desk.addresses.filter((address) => /elaine|120 chairs/iu.test(address))).toEqual([]);
  });

  test("takes neither of two clients of one name, keeps it on the one chosen and takes it back, with the keyboard alone", async ({ page }) => {
    const words = "Elaine Murray rang about the boat dinner, ring back Friday";
    await page.setViewportSize({ width: 1440, height: 900 });
    const desk = await openDesk(page);
    const open = page.getByRole("button", { name: "Write down", exact: true });
    await open.focus();
    await page.keyboard.press("Enter");
    const box = page.getByRole("dialog", { name: "Write down", exact: true });
    const field = box.getByLabel("A call or a note", { exact: true });
    await expect(field).toBeFocused();
    await page.keyboard.type(words);

    // Both are shown, with what tells them apart, and the button names nobody.
    const both = box.getByRole("list", { name: "Which one is it about?", exact: true }).getByRole("button");
    await expect(both).toHaveText(["Elaine Murraywedding, Saturday 12 June 2027", "Elaine MurrayKelvin Rowing Society"]);
    await expect(box.getByRole("button", { name: "Keep", exact: true })).toBeVisible();
    expect(await unreadableText(page, ".note-box", "two of one name at a desk")).toEqual([]);

    // Pressed all the same, it keeps nothing, says what is missing, and leads there.
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(box.getByText("Say who or what it is about, then press Keep.", { exact: true })).toBeVisible();
    await expect(both.first()).toBeFocused();
    expect(desk.presses).toHaveLength(0);
    await page.keyboard.press("Tab");
    await expect(both.nth(1)).toBeFocused();
    await page.keyboard.press("Enter");
    const keep = box.getByRole("button", { name: "Keep on Elaine Murray’s record", exact: true });
    await expect(keep).toBeFocused();
    await expect(box.getByText("Kelvin Rowing Society", { exact: true })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(box).toHaveCount(0);
    await expect(open).toBeFocused();
    expect(desk.presses).toHaveLength(1);
    expect(desk.presses[0]?.postDataJSON()).toEqual({ kind: "call", direction: "in", words, links: { contact: ROWER_ID } });

    // It was the other one. Whoever wrote it takes it back, and the words are there to go where they belong.
    await page.keyboard.press("Enter");
    const back = box.getByRole("button", { name: "Take it back", exact: true });
    await expect(back).toHaveAccessibleDescription("On Elaine Murray’s record");
    await back.focus();
    await page.keyboard.press("Enter");
    await expect(box.getByText("Taken back: nobody reads it any more.", { exact: false })).toBeVisible();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(words);
    expect(desk.takenBack).toHaveLength(1);
    await expect(back).toHaveCount(0);

    // Escape puts the box away and keeps every word.
    await page.keyboard.press("Escape");
    await expect(box).toHaveCount(0);
    const waiting = page.getByRole("button", { name: "Write down, a note is waiting to be kept", exact: true });
    await expect(waiting).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(field).toHaveValue(words);
    expect(desk.addresses.filter((address) => /elaine|boat dinner/iu.test(address))).toEqual([]);
  });
});
