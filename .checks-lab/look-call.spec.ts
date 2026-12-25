import { expect, test } from "@playwright/test";
const OUT = process.env.LAB_OUT ?? ".";
const API = "http://localhost:3001";
const VENUE = "00000000-0000-4000-8000-000000008301";
const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ROOMS = [["Grand Hall", 1], ["Saloon", 2], ["Reception Room", 3], ["Robert Adam Room", 4]] as const;
const NOTE = "Fiona Baird, 0141 496 0512, wedding on Saturday 12 June 2027 in the Saloon, about 60, bringing a piper and asked about parking for two coaches";
const EARLIER = [["Elaine Fraser", "website", "2026-12-20T09:00:00.000Z"], ["Ross MacLeod", "planner", "2026-12-19T09:00:00.000Z"], ["Priya Nair", "phone", "2026-12-18T09:00:00.000Z"]].map(([name, source, at], i) => ({
  id: id(700 + i), venueId: VENUE, spaceId: id(1), configurationId: null, userId: null, guestEmail: i === 2 ? null : `guest${String(i)}@calls.example.test`, guestPhone: i === 2 ? "07700 900733" : null, guestName: name,
  state: "submitted", name, email: i === 2 ? null : `guest${String(i)}@calls.example.test`, preferredDate: "2027-05-14", eventType: "wedding", estimatedGuests: 120, message: "Is that Friday free? We are about 120.", source, roomChosen: true, createdAt: at, updatedAt: at,
}));
const LOGGED = { ...EARLIER[0], id: id(800), spaceId: id(2), guestEmail: null, email: null, guestPhone: "0141 496 0512", guestName: "Fiona Baird", name: "Fiona Baird", preferredDate: "2027-06-12", estimatedGuests: 60, message: NOTE, source: "phone",
  createdAt: "2026-12-23T10:00:00.000Z", updatedAt: "2026-12-23T10:00:00.000Z", firstResponseAt: "2026-12-23T10:00:00.000Z", firstResponseChannel: "phone", firstResponseBy: id(91) };
const READING = {
  today: "2026-12-23", timeZone: "Europe/London", name: { value: "Fiona Baird", from: "Fiona Baird", confidence: "read", why: null },
  phone: { value: "01414960512", from: "0141 496 0512", confidence: "read", why: null }, email: null,
  date: { value: "2027-06-12", from: "Saturday 12 June 2027", confidence: "read", why: null }, dayNotRead: null,
  guests: { value: 60, from: "about 60", confidence: "guessed", why: "A number on its own: read as the guest count." },
  occasion: { value: "wedding", from: "wedding", confidence: "read", why: null }, room: { value: { spaceId: id(2), name: "Saloon" }, from: "Saloon", confidence: "read", why: null },
  notUnderstood: ["bringing a piper and asked about parking for two coaches"],
};
const KNOWN = { more: false, people: [
  { contactId: id(501), name: "Fiona Baird", organisationName: null, email: "fiona@calls.example.test", phone: "0141 496 0512", matchedBy: ["phone"] },
  { contactId: id(502), name: "Clyde Dance School", organisationName: "Clyde Dance School of Performing Arts and Movement", email: null, phone: "0141 496 0512", matchedBy: ["phone", "email"] },
] };
const booking = (n: number, room: number, title: string, kind: string, from: string, to: string): object => ({
  entryType: "booking", id: id(900 + n), venueId: VENUE, spaceId: id(room), configurationId: null, enquiryId: null, eventId: null, kind, state: kind, jointFlag: false, seriesId: null, status: "active", rank: kind === "hold" ? 1 : null, title, eventType: "wedding",
  startsAt: from, endsAt: to, setupStartsAt: null, teardownEndsAt: null, decisionAt: kind === "hold" ? "2027-05-30T11:00:00.000Z" : null, ownerUserId: null, nextAction: null, nextActionDueAt: null, guestCount: null, notes: null, fixtureSource: null,
  createdBy: null, createdAt: "2026-11-01T09:00:00.000Z", updatedAt: "2026-11-01T09:00:00.000Z",
});
type Mode = { read: "ok" | "fail" | "never"; log: "ok" | "lost" | "never"; known: object; logged: boolean };

async function open(page: any, width: number, height: number, mode: Mode): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.addInitScript((venueId: string) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: { id: "00000000-0000-4000-8000-000000000091", email: "sales@calls.example.test", role: "sales", platformRole: "none", venueId, name: "Sorcha Calls" }, writable: false });
  }, VENUE);
  await page.route(`${API}/**`, async (route: any) => {
    const url = new URL(route.request().url()), path = url.pathname;
    const say = (data: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data } });
    const rows = mode.logged ? [LOGGED, ...EARLIER] : EARLIER;
    const one = /^\/enquiries\/([0-9a-f-]{36})(\/history)?$/u.exec(path);
    if (path.endsWith("/enquiry-intake/read")) return mode.read === "never" ? undefined : mode.read === "fail" ? route.fulfill({ status: 500, json: { error: "x", code: "INTERNAL" } }) : say(READING);
    if (path.endsWith("/enquiry-intake/known-callers")) return say(mode.known);
    if (path.endsWith("/enquiry-intake")) {
      if (mode.log === "never") return undefined;
      if (mode.log === "lost") return route.abort("connectionreset");
      mode.logged = true;
      return say({ enquiryId: id(800), person: { contactId: id(501), name: "Fiona Baird", isNew: false }, answered: true }, 201);
    }
    if (path === "/enquiries") return route.fulfill({ json: { data: rows, meta: { total: rows.length, limit: 20, offset: 0, order: "created_desc" } } });
    if (path === "/enquiries/reply-alarm") return say({ thresholdHours: 24, overdue: 0, enquiries: [], waiting: 0 });
    if (one !== null) return one[2] === "/history" ? say([]) : say(rows.find((row: any) => row.id === one[1]));
    if (path === `/venues/${VENUE}` || path === "/venues") {
      const venue = { id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null,
        spaces: ROOMS.map(([name, n]) => ({ id: id(n), venueId: VENUE, name, slug: name.toLowerCase().replaceAll(" ", "-"), widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [], sortOrder: n })) };
      return say(path === "/venues" ? [venue] : venue);
    }
    if (path === "/calendar") return say({ venueId: VENUE, rooms: ROOMS.map(([name, n]) => ({ id: id(n), name, slug: name.toLowerCase().replaceAll(" ", "-"), sortOrder: n })),
      range: { from: "2027-06-11T23:00:00.000Z", to: "2027-06-12T23:00:00.000Z" },
      conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." } } }, entries: [
      booking(1, 1, "Fraser wedding", "ink", "2027-06-12T12:00:00.000Z", "2027-06-12T22:00:00.000Z"), booking(2, 2, "Lindsay dinner", "hold", "2027-06-12T17:00:00.000Z", "2027-06-12T22:00:00.000Z"),
    ] });
    if (path === "/notifications/unread-count") return say({ unread: 0 });
    if (path === "/notifications") return say([]);
    console.log(`  not staged: ${route.request().method()} ${path}`);
    return route.fulfill({ status: 404, json: { error: "Not found", code: "NOT_FOUND" } });
  });
  page.on("pageerror", (error: Error) => { console.log(`  PAGE ERROR ${error.message}`); });
  await page.goto("/dashboard?view=enquiries");
  await expect(page.getByRole("button", { name: /^Elaine Fraser,/u })).toBeVisible({ timeout: 30_000 });
}
async function shot(page: any, name: string, whole = false): Promise<void> {
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: whole });
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (wide > 0) console.log(`  ${name}: SIDEWAYS ${String(wide)} px`);
  const small = await page.evaluate(() => [...document.querySelectorAll(".call-intake button, .call-intake input, .call-intake select, .call-intake label.call-choice, .enq-head__log")].map((e) => { const b = e.getBoundingClientRect(); return { w: b.width, h: b.height, t: (e.getAttribute("aria-label") ?? e.textContent ?? "").slice(0, 30), k: (e as HTMLInputElement).type ?? "" }; }).filter((b) => b.k !== "radio" && b.w > 0 && (b.h < 24 || b.w < 24)));
  if (small.length > 0) console.log(`  ${name}: SMALL ${JSON.stringify(small)}`);
}
for (const [size, width, height] of [["1440", 1440, 900], ["1024", 1024, 768], ["390", 390, 844], ["320", 320, 640]] as const) {
  test(`a call at ${size}`, async ({ page }) => {
    test.setTimeout(240_000);
    const mode: Mode = { read: "ok", log: "ok", known: KNOWN, logged: false };
    await open(page, width, height, mode);
    await shot(page, `${size}-1-desk`);
    await page.getByRole("button", { name: "Log a call", exact: true }).click();
    const call = page.getByRole("region", { name: "Log a call", exact: true });
    await shot(page, `${size}-2-empty`);
    await call.getByRole("button", { name: "Log it", exact: true }).click();
    await shot(page, `${size}-3-nothing-written`);
    await call.getByLabel("What they said", { exact: true }).fill(NOTE);
    await expect(call.getByLabel("Name", { exact: true })).toHaveValue("Fiona Baird");
    await expect(call.getByText("That day in the Diary")).toBeVisible();
    await expect(call.getByText("could not be read", { exact: false })).toHaveCount(0);
    await shot(page, `${size}-4-read-back`);
    await shot(page, `${size}-5-read-back-whole`, true);
    await call.getByRole("radio", { name: /^No, they left a message/u }).scrollIntoViewIfNeeded();
    await shot(page, `${size}-6-lower-down`);
    mode.log = "lost";
    await call.getByRole("button", { name: "Log it", exact: true }).click();
    await expect(call.getByText("No answer came", { exact: false })).toBeVisible();
    await shot(page, `${size}-7-no-answer`);
    await page.keyboard.press("Escape");
    await expect(page.getByText("You have not finished with a call:")).toBeVisible();
    await shot(page, `${size}-8-kept-on-the-desk`);
    await page.getByRole("button", { name: "Fiona Baird", exact: true }).click();
    mode.log = "never";
    // Opened again, the caller is looked up afresh: a press before that stops for whoever is found.
    await expect(call.getByRole("radio", { name: /^Somebody else/u })).toBeVisible();
    await call.getByRole("button", { name: "Log it", exact: true }).click();
    await expect(call.getByRole("button", { name: "Logging the call…" })).toBeVisible();
    await shot(page, `${size}-9-logging`);
  });
  test(`a call kept, and a note that cannot be read, at ${size}`, async ({ page }) => {
    test.setTimeout(240_000);
    const mode: Mode = { read: "fail", log: "ok", known: { people: [], more: false }, logged: false };
    await open(page, width, height, mode);
    await page.getByRole("button", { name: "Log a call", exact: true }).click();
    const call = page.getByRole("region", { name: "Log a call", exact: true });
    await call.getByLabel("What they said", { exact: true }).fill(NOTE);
    await expect(call.getByText("The note could not be read just now.", { exact: false })).toBeVisible();
    await shot(page, `${size}-a-not-read`);
    mode.read = "ok";
    await call.getByRole("button", { name: "read it again" }).click();
    await expect(call.getByLabel("Name", { exact: true })).toHaveValue("Fiona Baird");
    await call.getByRole("button", { name: "Log it", exact: true }).click();
    await expect(page.getByText("Note of the call", { exact: true })).toBeVisible();
    await shot(page, `${size}-b-logged`);
  });
}
