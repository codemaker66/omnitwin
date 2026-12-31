import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test, type Page, type Route } from "@playwright/test";
import { EventDayOpsBoardSchema, type SentSupplierPass, type SupplierPassEmailed } from "@omnitwin/types";
import type { SupplierPassBoard, SupplierPassSummary } from "../src/api/supplier-coordination.js";
import { ARRIVAL, BAND, CATERER_PASS, EVENT_ID, NEW_PASS, NOW, board, emailed, emailingBoard, pass, sentPass } from "../src/components/supplier-passes/__tests__/pass-fixtures.js";
import { repliesAnswered } from "./support/enquiry-replies.js";
import { unreadableText } from "./support/readability.js";

// Pictures of "Send pass": the sheet with an address, without one and at every end of a press, the board with each thing it can say of a pass,
// the question before a withdrawal, the first screen's line, the supplier's page once its link has closed, and the email itself, at 390 and
// 1440 px. Put beside the browser stories (packages/web/e2e/) to run; LAB_OUT names the folder. Every name, address and number is made up.
// Each picture is also read: nothing under 12 px or 4.5 to 1, no press lower than 44 px, nothing wider than the screen, the keyboard on
// something that is there. (Two that were there before, and are other pages' too, are 40 px: the desk's "Log a call" and the button of every email.)
test.use({ locale: "en-GB", timezoneId: "Europe/London", launchOptions: { args: ["--lang=en-GB"] }, serviceWorkers: "block" });
const OUT = process.env["LAB_OUT"] ?? "test-results";
const API = "http://localhost:3001";
const WIDTHS = [390, 1440] as const;
const id = (n: number): string => `00000000-0000-4000-8000-${String(970_000 + n).padStart(12, "0")}`;
const VENUE = id(1);
const HASH = "d".repeat(64);

const DAY = EventDayOpsBoardSchema.parse({
  event: {
    id: EVENT_ID, venueId: VENUE, createdBy: null, name: "Moncrieff reunion dinner", eventType: "dinner", status: "ready_for_ops",
    startsAt: "2026-12-05T13:00:00.000Z", endsAt: "2026-12-05T23:00:00.000Z", guestCount: 60, clientName: null, notes: null, createdAt: NOW, updatedAt: NOW,
  },
  phases: [], handoffPack: null, assignments: [], issues: [], statusUpdates: [],
  setupProgress: { totalTasks: 0, doneTasks: 0, blockedTasks: 0, activeTasks: 0, percent: 0 }, supplierArrivals: [], escalationNotes: [],
  changesSinceLastHandoff: { handoffPackId: null, summary: "No changes.", added: [], removed: [], changed: [], currentSnapshotHash: HASH, previousSnapshotHash: null },
  sourceStatus: "missing_handoff",
});

type Answer = "waits" | "cut off" | SentSupplierPass | readonly [status: number, code: string, words: string, more?: Readonly<Record<string, unknown>>];
interface House {
  board: SupplierPassBoard;
  role: "staff" | "hallkeeper";
  /** What a press of Send is answered with. */
  press: Answer;
}

const json = (route: Route, status: number, body: unknown): Promise<void> => route.fulfill({ status, json: body });

async function stand(page: Page, width: number, given: Partial<House>): Promise<House> {
  const house: House = { board: emailingBoard(), role: "staff", press: sentPass(), ...given };
  await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
  await page.clock.setFixedTime(new Date(NOW));
  await page.addInitScript(({ venueId, role }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: { id: "e2e-user", email: "isla@venue.test", role, platformRole: "none", venueId, name: "Isla Reid" }, writable: false });
  }, { venueId: VENUE, role: house.role });
  await page.route(`${API}/**`, async (route: Route): Promise<void> => {
    if (repliesAnswered(route)) return;
    const request = route.request(), { pathname } = new URL(request.url());
    const data = (value: unknown, status = 200): Promise<void> => json(route, status, { data: value });
    if (request.method() === "POST" && /^\/supplier-coordination\/(?:events|packs)\/[^/]+\/(?:pass-)?emails$/u.test(pathname)) {
      const { press } = house;
      if (press === "waits") return undefined;
      if (press === "cut off") return route.abort("connectionreset");
      if ("packId" in press) return data(press, 201);
      return json(route, press[0], { code: press[1], error: press[2], ...press[3] });
    }
    switch (pathname) {
      case `/supplier-coordination/events/${EVENT_ID}/passes`: return data(house.board);
      case "/supplier-coordination/passes-to-send": return data({ events: 2, soonest: EVENT_ID });
      case `/events/${EVENT_ID}/ops-board`: return data(DAY);
      case `/events/${EVENT_ID}/change-feed`: case `/events/${EVENT_ID}/changes-awaiting-acknowledgement`: case `/events/${EVENT_ID}/change-acknowledgements`: return data([]);
      case "/enquiries": return json(route, 200, { data: [], meta: { total: 0, limit: 20, offset: 0, order: "created_desc" } });
      case "/notifications/unread-count": return data({ unread: 0 });
      case "/notifications": case "/bookings": return data([]);
      case "/venues": return data([{ id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [] }]);
      default: return json(route, 404, { error: `Not mocked: ${pathname}`, code: "NOT_FOUND" });
    }
  });
  return house;
}

const section = (page: Page): ReturnType<Page["locator"]> => page.locator(".supplier-passes");
const sheet = (page: Page): ReturnType<Page["getByRole"]> => page.getByRole("dialog");

async function open(page: Page, width: number, given: Partial<House>): Promise<House> {
  const house = await stand(page, width, given);
  await page.goto(`/ops/events/${EVENT_ID}#supplier-passes`);
  await expect(section(page).getByRole("heading", { name: "Supplier passes" })).toBeVisible({ timeout: 30_000 });
  return house;
}

/** The picture as the person has it, the whole of it, and what is wrong with either. */
async function look(page: Page, name: string, width: number, scope: string, keyboard = true): Promise<void> {
  const what = `${name} at ${String(width)}`;
  await page.evaluate(() => document.fonts.ready);
  // Whatever slides or fades in has come to rest. What turns for as long as something is at work never does, and is not waited for.
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((one) => Number.isFinite(Number(one.effect?.getComputedTiming().endTime ?? 0)))
    .map((one) => one.finished.then(() => null, () => null))));
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}-seen.png` });
  const read = page.locator(scope).first();
  // A sheet scrolls inside itself: the screen is made as tall as what is in it, for the picture of the whole.
  const tall = await read.evaluate((one) => one.scrollHeight);
  if (scope === ".issue-pass-sheet") await page.setViewportSize({ width, height: Math.ceil(tall / (width < 641 ? 0.94 : 1)) + 4 });
  await read.screenshot({ path: `${OUT}/${name}-${String(width)}.png` });
  // A web address written out inside a sentence is text to copy: its line is as tall as the text.
  const low = await read.locator("a:visible, button:visible, textarea:visible, input:visible, summary:visible, label:visible:has(input)").evaluateAll((all) => all
    .map((one) => {
      const pressed = one.closest("label") ?? one;
      return [(one.getAttribute("aria-label") ?? one.textContent ?? one.getAttribute("type") ?? "").slice(0, 60), Math.round(pressed.getBoundingClientRect().height * 10) / 10] as const;
    }).filter(([words, height]) => height > 1 && height < 44 && !words.startsWith("https://") && !(height >= 40 && ["Log a call", "Open your brief"].includes(words.trim()))).map(([words, height]) => `${words}: ${String(height)} px`));
  expect.soft(low, `${what}: presses lower than a finger`).toEqual([]);
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${what}: wider than the screen by`).toBeLessThanOrEqual(0);
  // A press that cannot be used is exempt from contrast, as in accessibility-audit.ts: only a word that no usable press carries is read.
  const resting = await read.locator("[aria-disabled='true'], [disabled]").evaluateAll((all) => all.map((one) => (one.textContent ?? "").trim()).filter((words) => words !== ""));
  expect.soft((await unreadableText(page, scope, what)).filter((line) => !resting.some((words) => line.includes(`"${words}"`)))).toEqual([]);
  if (keyboard) expect.soft(await page.evaluate(() => document.activeElement?.tagName ?? "nothing"), `${what}: the keyboard`).not.toBe("BODY");
}

const refused = (over: Partial<SupplierPassEmailed> = {}): SupplierPassEmailed => emailed({ state: "not_sent", sentAt: null, why: "address_refused", canSendAgain: false }, over);
const SILENT = emailed({ state: "unknown", sentAt: null, why: null, canSendAgain: true });
const row = (n: number, title: string, over: Partial<SupplierPassSummary>): SupplierPassSummary => pass({ id: id(100 + n), title, supplierName: title, ...over });
const EVERY_ROW: readonly SupplierPassSummary[] = [
  row(1, "Clyde Catering", { emailed: emailed() }),
  row(2, "The Ceilidh Collective", { emailed: emailed({}, { to: "ali@ceilidh.example" }), openedAt: "2026-12-01T14:01:00.000Z" }),
  row(3, "Bloom & Co", { status: "draft", live: false, issuedAt: null, link: null, emailed: null }),
  row(4, "Kelvin Lights", { emailed: refused({ to: "crew@kelvin-lights.example" }) }),
  row(5, "Harbour Hire", { emailed: SILENT }),
  row(6, "Merchant Marquees", { emailed: null }),
  row(7, "Strathclyde String Quartet with the long name that a real supplier sometimes has", { emailed: emailed({ state: "going", sentAt: null, canSendAgain: false }) }),
  row(8, "Piper to the Trades", { emailed: emailed(), expiresAt: "2026-12-03T23:00:00.000Z", link: { tokenPrefix: "abcdefgh", createdAt: NOW, expiresAt: "2026-12-03T23:00:00.000Z", revokedAt: null, lastViewedAt: null } }),
  row(9, "Garden Room Harpist", { status: "revoked", live: false, revokedAt: "2026-12-01T13:00:00.000Z", emailed: emailed() }),
];

for (const width of WIDTHS) {
  test(`the sheet at ${String(width)}`, async ({ context }) => {
    test.setTimeout(420_000);
    const scene = async (name: string, given: Partial<House>, act: (page: Page, house: House) => Promise<void>, scope = ".issue-pass-sheet"): Promise<void> => {
      const page = await context.newPage();
      const house = await open(page, width, given);
      await act(page, house);
      await look(page, name, width, scope);
      await page.close();
    };
    const issue = async (page: Page): Promise<void> => {
      await section(page).getByRole("button", { name: "Issue pass", exact: true }).click();
      await expect(sheet(page)).toBeVisible();
    };
    const send = async (page: Page): Promise<void> => {
      await issue(page);
      await sheet(page).getByRole("button", { name: "Send pass", exact: true }).click();
    };
    const say = (page: Page, words: string | RegExp): Promise<void> => expect(sheet(page)).toContainText(words, { timeout: 30_000 });

    await scene("sheet-with-an-address", {}, async (page) => {
      await issue(page);
      await say(page, "Goes to: bookings@clyde.example");
      await expect(sheet(page).getByRole("button", { name: "Send pass", exact: true })).toBeEnabled();
    });
    // The band is on file without an address.
    const bandOnly = emailingBoard({
      suppliers: board().suppliers.filter((one) => one.id === BAND),
      eventLines: { catering: [], arrivals: [{ id: id(20), supplierName: "The Ceilidh Collective", category: "band", arrivalWindow: "16:00, the main door" }] },
    });
    const asks = async (page: Page): Promise<void> => { await issue(page); await say(page, "No email address is on file for The Ceilidh Collective."); };
    await scene("sheet-without-an-address", { board: bandOnly }, asks);
    await scene("sheet-two-addresses-typed", { board: bandOnly }, async (page) => {
      await asks(page);
      await sheet(page).getByLabel("Email address").fill("ali@ceilidh.example, bookings@ceilidh.example");
      await sheet(page).getByRole("button", { name: "Send pass", exact: true }).click();
      await expect(sheet(page).getByRole("alert")).toBeVisible();
    });
    // A firm that nobody has put on file: its name is the Day Board's.
    await scene("sheet-not-on-file", { board: emailingBoard({ suppliers: [], scope: board().scope.map((item) => ({ ...item, supplierId: null })),
      eventLines: { catering: [], arrivals: [{ id: id(20), supplierName: "Clyde Catering", category: "Caterer", arrivalWindow: "14:30, the side door" }] } }) }, async (page) => {
      await issue(page);
      await expect(sheet(page).getByLabel("Their name or firm")).toHaveValue("Clyde Catering");
    });
    await scene("sheet-sending", { press: "waits" }, async (page) => { await send(page); await say(page, "Sending the pass…"); });
    await scene("sheet-refused", { press: sentPass({ state: "not_sent", sentAt: null, why: "address_refused" }) }, async (page, house) => {
      // The board has the pass from the press on, not before: with it already there, the sheet would open on the next supplier.
      await issue(page);
      house.board = emailingBoard({ passes: [pass({ id: NEW_PASS, emailed: refused() })] });
      await sheet(page).getByRole("button", { name: "Send pass", exact: true }).click();
      await say(page, "The email service refused it: check the address.");
    });
    await scene("sheet-no-answer", { press: "cut off" }, async (page) => { await send(page); await say(page, "No clear answer came"); });
    await scene("sheet-no-answer-from-the-email-service", { press: sentPass({ state: "unknown", sentAt: null, canSendAgain: true }) }, async (page) => { await send(page); await say(page, "we cannot tell whether it went"); });
    await scene("sheet-sign-in-ended", { press: [401, "UNAUTHORIZED", "Sign in"] }, async (page) => { await send(page); await say(page, "Your sign-in has ended"); });
    await scene("sheet-plan-compiled-since", { press: [409, "PLAN_COMPILED_SINCE", "The plan was compiled again since you opened this, so yours has not gone.", { to: null, mayHaveGone: false, compiledAt: NOW }] }, async (page) => { await send(page); await expect(sheet(page).getByRole("button", { name: "Open it on the new plan" })).toBeVisible(); });
    await scene("sheet-email-not-set-up", { board: emailingBoard({ emailing: { refusal: { code: "EMAIL_NOT_SET_UP", error: "The venue's email is not set up to send from here. Copy the message instead." }, testVenue: false, answersTo: "events@venue.test" } }) }, async (page) => {
      await issue(page);
      await expect(sheet(page).getByRole("button", { name: "Copy the message instead" })).toBeVisible();
    });
    await scene("sheet-takes-the-place-of-an-earlier-one", { board: emailingBoard({ passes: [pass({ emailed: emailed(), planChangedAt: "2026-12-01T10:00:00.000Z" })] }) }, async (page) => {
      await section(page).getByRole("button", { name: "Make a fresh pass" }).click();
      await say(page, "This takes the place of the page we sent");
    });
    await scene("sheet-of-a-pass-made-and-not-sent", { board: emailingBoard({ passes: [pass({ id: CATERER_PASS, status: "draft", live: false, issuedAt: null, link: null, emailed: null })] }) }, async (page) => {
      await section(page).getByRole("button", { name: "Send Clyde Catering's pass" }).click();
      await say(page, "and not sent yet");
    });
    // One that the email service took though it was wrong, and the record was mended since.
    const again = async (page: Page): Promise<void> => {
      await section(page).getByRole("button", { name: "Send again: Clyde Catering's pass" }).click();
      await expect(sheet(page)).toBeVisible();
    };
    const wrongOne = emailingBoard({ passes: [pass({ contactEmail: "bookings@clide.example", emailed: emailed({}, { to: "bookings@clide.example" }) })] });
    await scene("sheet-again-offers-another-address", { board: wrongOne }, async (page) => {
      await again(page);
      await say(page, "Their record has bookings@clyde.example now.");
    });
    await scene("sheet-again-to-another-address", { board: wrongOne }, async (page) => {
      await again(page);
      await sheet(page).getByRole("button", { name: "Send it to another address" }).click();
      await expect(sheet(page).getByLabel("Email address")).toBeFocused();
    });
    await scene("sheet-again-address-taken-off", {
      board: emailingBoard({ passes: [pass({ emailed: emailed() })] }),
      press: [409, "PASS_ADDRESS_CHANGED", "The address was taken off this pass since you opened this, so yours has not gone.", { to: null, mayHaveGone: false }],
    }, async (page, house) => {
      await again(page);
      house.board = emailingBoard({ passes: [pass({ contactEmail: null, emailed: emailed({}, { to: null }) })] });
      await sheet(page).getByRole("button", { name: "Send pass", exact: true }).click();
      await say(page, "The address was taken off this pass since you opened this, so yours has not gone.");
    });
    await scene("sheet-again-event-moved-on", { board: emailingBoard({ passes: [pass({ emailed: emailed(),
      eventLines: { arrivalId: ARRIVAL, changed: [{ kind: "arrival", title: "Your arrival", said: "14:30, the side door", now: "16:00, the front door" }] } })] }) }, async (page) => {
      await again(page);
      await expect(sheet(page).getByRole("button", { name: "Make a fresh pass" })).toBeVisible();
    });
    await scene("sheet-two-by-one-name", { board: emailingBoard({
      suppliers: board().suppliers.flatMap((one) => one.id === BAND ? [one] : [one, { ...one, id: id(77), email: "events@clyde-catering.example" }]),
      scope: board().scope.map((item) => ({ ...item, supplierId: null })),
    }) }, async (page) => {
      await issue(page);
      await expect(sheet(page).getByRole("combobox", { name: /^Supplier/u })).toHaveValue("");
      await sheet(page).getByRole("combobox", { name: /^Supplier/u }).selectOption({ label: "Clyde Catering (events@clyde-catering.example)" });
    });
    await scene("board-just-sent", {}, async (page, house) => {
      house.press = sentPass();
      await issue(page);
      house.board = emailingBoard({ passes: [pass({ id: NEW_PASS, emailed: emailed() })] });
      await sheet(page).getByRole("button", { name: "Send pass", exact: true }).click();
      await expect(section(page).getByRole("status").first()).toHaveText("Sent to Clyde Catering on Tue 1 Dec, 14:05.", { timeout: 30_000 });
    }, ".supplier-passes");
  });

  test(`the board at ${String(width)}`, async ({ context }) => {
    test.setTimeout(240_000);
    const page = await context.newPage();
    await open(page, width, { board: emailingBoard({ passes: [...EVERY_ROW] }) });
    await expect(section(page).getByText("Withdrawn", { exact: true })).toBeVisible();
    await look(page, "board-every-state", width, ".supplier-passes");
    await section(page).getByRole("button", { name: "Withdraw Clyde Catering's pass" }).click();
    await expect(section(page).getByRole("group", { name: /^Withdraw Clyde Catering's pass\?/u })).toBeVisible();
    await look(page, "board-asks-before-withdrawing", width, ".supplier-passes");
    await page.close();
    const reader = await context.newPage();
    await open(reader, width, { role: "hallkeeper", board: emailingBoard({ canIssue: false, passes: EVERY_ROW.slice(0, 5) }) });
    await expect(section(reader).getByText("The events team issue and withdraw passes.")).toBeVisible();
    await look(reader, "board-for-a-hallkeeper", width, ".supplier-passes", false);
    await reader.close();
  });

  test(`the first screen's line at ${String(width)}`, async ({ page }) => {
    await stand(page, width, {});
    await page.goto("/dashboard?view=enquiries");
    await expect(page.getByRole("link", { name: /2 events with a supplier's page to send/u })).toBeVisible({ timeout: 30_000 });
    await look(page, "first-screen", width, "main", false);
  });

  test(`the supplier's page once its link has closed, at ${String(width)}`, async ({ page }) => {
    let code = "";
    await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
    await page.route(`${API}/**`, (route) => json(route, 404, { error: "This link does not open.", code }));
    for (const [name, closed, words] of [
      ["withdrawn", "SUPPLIER_LINK_WITHDRAWN", "The venue withdrew this page"], ["replaced", "SUPPLIER_LINK_REPLACED", "The venue has made you a newer one."], ["ended", "SUPPLIER_LINK_ENDED", "It has reached its last day."],
    ] as const) {
      code = closed;
      await page.goto("/supplier-share/mail-test-only");
      await expect(page.getByRole("main")).toContainText(words);
      await look(page, `supplier-link-${name}`, width, "main", false);
    }
  });

  test(`the email itself at ${String(width)}`, async ({ page }) => {
    test.setTimeout(120_000);
    // The API's own letter, printed by its own code.
    const letter = (facts: Readonly<Record<string, unknown>>): string => execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e",
      'import { supplierPassEmail } from "./src/services/supplier-pass-email.js"; process.stdout.write((await supplierPassEmail(JSON.parse(process.argv[1]))).html);', JSON.stringify(facts)],
    { cwd: fileURLToPath(new URL("../../api", import.meta.url)), encoding: "utf8" });
    const full = {
      venueName: "Trades Hall Glasgow", day: "Saturday 5 December", rooms: "Grand Hall", arrivals: [{ title: "Your arrival", window: "14:30, the side door" }],
      address: "85 Glassford Street, Glasgow G1 1UH", contact: { name: "Isla Reid", phone: "0141 496 0100" }, until: "Sat 12 Dec", addressedTo: "Rowan Kerr", earlier: null,
      link: "https://pages.example.test/supplier-share/mail-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE",
    };
    await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
    for (const [name, facts] of [
      ["email", full], ["email-takes-the-place-of-an-earlier-one", { ...full, earlier: { sentAt: "2026-11-21T10:00:00.000Z" } }],
      ["email-with-little-known", { ...full, day: null, rooms: null, arrivals: [], address: null, contact: null, until: null, addressedTo: null }],
    ] as const) {
      await page.setContent(letter(facts));
      await look(page, name, width, "body", false);
    }
  });
}
