// The planner's event link for a room with no layout yet, as venue staff and as a client see it, starting one, and
// each way a start can stop, with where the keyboard is after each, as Chromium moves it; and the Share lens's client
// link before the press, at work, refused, made with its copy refused, and stopped at a step. At a 1366 laptop's window
// and on a phone of 390 by 844; phones have no Share lens, so the lens is taken at 1366 and at 980, where the right-hand
// dock is at its narrowest. "before" is the public code before the change: it has no start and no such stops, so only
// the screens it does have are taken there, and its checks are only recorded.
import { photograph, roundsOfTen, PEOPLE, PLAN, GRAND_HALL, VENUE } from "./frames-lib.mjs";
const { DEVICES } = await import("./planner-lib.mjs");

DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 } };
const EVENT = "00000000-0000-4000-8000-00000000e001";
const MADE = "00000000-0000-4000-8000-00000000a031";
const STAMP = "2026-12-20T10:00:00.000Z";
const EVENT_NAME = "Duncan and Reid wedding";
const LINK = `/plan?eventId=${EVENT}&space=grand-hall`;
const SIZES = [["desk", { viewport: [1366, 641] }], ["phone-390", { device: "phone-390" }]];

const GRAPH = { data: {
  event: { id: EVENT, venueId: VENUE.id, createdBy: null, name: EVENT_NAME, eventType: "wedding", status: "draft",
    startsAt: "2027-06-12T13:00:00.000Z", endsAt: "2027-06-13T00:00:00.000Z", guestCount: 120, clientName: null, notes: null,
    createdAt: STAMP, updatedAt: STAMP },
  phases: [], scenarios: [], layoutVariants: [], configurationLinks: [], phaseLayoutSnapshots: [],
} };
const SCHEDULE = { data: {
  event: { id: EVENT, venueId: VENUE.id, name: EVENT_NAME, eventType: "wedding", status: "draft",
    startsAt: "2027-06-12T13:00:00.000Z", endsAt: "2027-06-13T00:00:00.000Z", guestCount: 120 },
  venue: { id: VENUE.id, name: "Trades Hall", timezone: "Europe/London" }, scheduleState: "working", phases: [], layouts: [], slots: [],
} };
const MADE_ROW = { data: { id: MADE, spaceId: GRAND_HALL.id, venueId: VENUE.id, userId: PEOPLE.staff.id, name: EVENT_NAME, layoutStyle: "custom",
  guestCount: 0, isTemplate: false, visibility: "private", isPublicPreview: false, revision: 1, createdAt: STAMP, updatedAt: STAMP } };
const LINK_ROW = { data: { id: "00000000-0000-4000-8000-00000000e011", eventId: EVENT, configurationId: MADE, layoutVariantId: null,
  linkType: "source_configuration", createdAt: STAMP } };
const HOME = { data: { events: [], plans: [], planTotal: 0 } };
// The API's own refusals, as its routes send them: the limit of requests a minute (index.ts), a room gone (configurations.ts).
const LIMITED = { statusCode: 429, error: "Too many requests — please slow down.", code: "RATE_LIMITED", retryAfterSeconds: 42 };
const SPACE_GONE = { error: "Space not found", code: "NOT_FOUND" };
const EVENT_GONE = { error: "Event not found", code: "NOT_FOUND" };
// The create route's refusal of a body it will not take (configurations.ts), as zod reports a name too long.
const INVALID = { error: "Validation failed", code: "VALIDATION_ERROR",
  details: [{ origin: "string", code: "too_big", maximum: 200, inclusive: true, path: ["name"], message: "Too big: expected string to have <=200 characters" }] };

const PROPOSAL = { id: "00000000-0000-4000-8000-00000000c001", venueId: VENUE.id, opportunityId: null, enquiryId: null, configurationId: PLAN,
  title: "Wedding dinner", status: "draft", currentVersion: 0, shareCode: null, sentAt: null, createdBy: PEOPLE.staff.id,
  createdAt: STAMP, updatedAt: STAMP, deletedAt: null };
const SENT = { ...PROPOSAL, status: "sent", currentVersion: 1, sentAt: STAMP };
const CHAIN = {
  "POST /proposals": { status: 201, json: { data: PROPOSAL } },
  "POST /proposals/*/versions": { status: 201, json: { data: { id: "00000000-0000-4000-8000-00000000c011", proposalId: PROPOSAL.id, version: 1,
    payload: { schemaVersion: "venviewer.proposal-version.v1", title: "Wedding dinner", clientMessage: null, configurationId: PLAN,
      layoutRevision: null, capacityNote: null, quote: null }, sourceHash: "frames", createdBy: PEOPLE.staff.id, createdAt: STAMP } } },
  "POST /proposals/*/transition": { json: { data: SENT } },
  "POST /proposals/*/share-token": { status: 201, json: { data: { token: "frames-token", shareUrl: "/proposal-share/frames-token",
    tokenPrefix: "frames", proposal: SENT } } },
};

/** The chain as far as marking the proposal sent, for a press that stops there and never asks for its link. */
const UP_TO_SENT = Object.fromEntries(Object.entries(CHAIN).filter(([route]) => route !== "POST /proposals/*/share-token"));

/** The event link's own screen is ready when its heading is up and the arrival curtain has gone. */
const eventScreen = async (page) => {
  await page.locator(".vv-state-panel h1").waitFor({ state: "visible", timeout: 120000 });
  await page.getByText(/^(No linked layout for this room|Choose a saved layout|Could not open this event's layouts)$/u).waitFor({ state: "visible", timeout: 120000 });
  await page.waitForFunction(() => document.querySelector("[data-testid=planner-threshold]") === null, null, { timeout: 120000, polling: 250 });
};
/** What a person reads and can press: every paragraph (the hidden regions too), and each control with its size. */
const said = (panel) => panel.evaluate((node) => ({
  heading: node.querySelector("h1")?.textContent ?? null,
  words: [...node.querySelectorAll("p")].map((p) => `${p.classList.contains("vv-sr-only") ? "[read aloud] " : ""}${p.textContent.replace(/\s+/gu, " ").trim()}`),
  buttons: [...node.querySelectorAll("a, button")].map((one) => {
    const box = one.getBoundingClientRect();
    const off = one.disabled === true || one.getAttribute("aria-disabled") === "true";
    const named = one.getAttribute("aria-label");
    return `${one.textContent.replace(/\s+/gu, " ").trim()}${named === null ? "" : ` (named "${named}")`} [${String(Math.round(box.width))}x${String(Math.round(box.height))}${off ? ", unavailable" : ""}${one.getAttribute("aria-busy") === "true" ? ", busy" : ""}${one.disabled === true ? ", switched off" : ""}]`;
  }),
}));
/** Where the keyboard is, as the browser has moved it: the bare page, or a control by its kind and name. */
const keyboardOn = (page) => page.evaluate(() => {
  const at = document.activeElement;
  if (at === null || at === document.body || at === document.documentElement) return "the page";
  const name = at.getAttribute("aria-label") ?? (at instanceof HTMLInputElement ? `field holding ${at.value.slice(0, 30)}` : at.textContent ?? "");
  return `${at.tagName.toLowerCase()} "${name.replace(/\s+/gu, " ").trim()}"`;
});
/** The screen's news of a stop, once it has said it (its region may be there, empty, from the start). */
const stopSaid = (page) => page.waitForFunction(() => (document.querySelector(".vv-state-panel [role=alert]")?.textContent ?? "") !== "",
  null, { timeout: 30000, polling: 100 });
/** From now on the stand-in answers this route so, before anything it was told at the start. */
const answerFromNow = (api, route, answer) => {
  const [method, pattern] = route.split(" ");
  api.told.unshift({ route, method, path: new RegExp(`^${pattern.split("*").join("[^/]+")}$`, "u"), left: Infinity, used: 0, ...answer });
};
/** Presses the control that has the keyboard, and waits until the screen has worked and stopped; gives back the words of that stop. */
const pressAgain = async (page) => {
  await page.evaluate(() => {
    window.framesWorked = false;
    const watch = new MutationObserver(() => { if (document.querySelector(".vv-state-panel button[aria-busy='true']") !== null) window.framesWorked = true; });
    watch.observe(document.body, { subtree: true, childList: true, attributes: true });
  });
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.framesWorked === true && document.querySelector(".vv-state-panel button[aria-busy='true']") === null, null, { timeout: 30000, polling: 50 });
  return page.locator(".vv-state-panel [role=alert]").textContent();
};
const mustSay = (words, expected) => { if (words !== expected) throw new Error(`it says "${words}", not "${expected}"`); };
const startNamed = (page) => page.getByRole("button", { name: "Start a layout for this event" });
/** Pressed as a keyboard presses it: the keyboard on the start, then Enter. */
const pressStart = async (page) => {
  await startNamed(page).focus();
  await page.keyboard.press("Enter");
};

await photograph(async (session) => {
  const after = session.label === "after";
  // SCREENS names the screens to take, by a space between them; without it, all of them.
  const wanted = process.env.SCREENS?.split(" ");
  const openAny = session.open.bind(session);
  if (wanted !== undefined) session.open = (screen, work) => (wanted.includes(screen.name) ? openAny(screen, work) : Promise.resolve());
  /** After the change the keyboard must be where it says; before, where it was is only written down. */
  const keyboardMustBe = (where, expected) => { if (after && where !== expected) throw new Error(`the keyboard is on ${where}, not ${expected}`); };

  for (const [size, window] of SIZES) {
    // No layout yet, as venue staff: the way to start one is offered.
    await session.open({ name: `no-layout-staff-${size}`, as: "staff", ...window, path: LINK, ready: eventScreen,
      answers: { "GET /events/*/phase-graph": { json: GRAPH } } }, async (shot) => {
      const panel = shot.page.locator(".vv-state-panel");
      const facts = await said(panel);
      const offered = await startNamed(shot.page).count();
      if (after && offered !== 1) throw new Error(`staff are offered ${String(offered)} starts`);
      await shot.take(`no-layout-staff-${size}`, { panel, facts });
    });

    // No layout yet, as the event's client: never a start.
    await session.open({ name: `no-layout-client-${size}`, as: "client", ...window, path: LINK, ready: eventScreen,
      answers: { "GET /events/*/client-schedule": { json: SCHEDULE } } }, async (shot) => {
      const panel = shot.page.locator(".vv-state-panel");
      const facts = await said(panel);
      if ((await startNamed(shot.page).count()) !== 0) throw new Error("a client is offered a start");
      await shot.take(`no-layout-client-${size}`, { panel, facts });
    });

    if (!after) continue;

    // Starting one: the work under way, then (on the phone) the new layout open in the planner with the event carried.
    // The desk's planner opens the Diary's live socket for an event, which the stand-in cannot answer, so the desk
    // stops at the work under way.
    const opens = size !== "desk";
    await session.open({ name: `starting-${size}`, as: "staff", ...window, path: LINK, ready: eventScreen,
      answers: {
        "GET /events/*/phase-graph": { json: GRAPH },
        "GET /client-home": { json: HOME },
        "POST /configurations": { status: 201, delayMs: 40000, json: MADE_ROW },
        ...(opens ? { "POST /events/*/configuration-links": { status: 201, json: LINK_ROW } } : {}),
      } }, async (shot) => {
      const { page, api } = shot;
      api.seed({ id: MADE, name: EVENT_NAME, space: GRAND_HALL });
      Object.assign(api.layouts.get(MADE), { userId: PEOPLE.staff.id, isPublicPreview: false });
      const panel = page.locator(".vv-state-panel");
      await pressStart(page);
      const working = page.locator(".vv-state-panel button[aria-busy='true']");
      await working.waitFor({ state: "visible", timeout: 20000 });
      const keyboard = await keyboardOn(page);
      // The button keeps its name while it works; before, it took the working words as its name too.
      keyboardMustBe(keyboard, "button \"Start a layout for this event\"");
      await shot.take(`starting-${size}-working`, { panel, facts: { ...await said(panel), keyboard } });
      if (!opens) return;
      await page.getByTestId(shot.run.touch ? "mobile-planner-topbar" : "cockpit-shell").waitFor({ state: "visible", timeout: 120000 });
      await page.waitForFunction(() => document.querySelector("[data-testid=planner-threshold]") === null
        && !(document.querySelector("[data-testid=planner-behind-threshold]")?.hasAttribute("inert") ?? false), null, { timeout: 120000, polling: 250 });
      const address = new URL(page.url());
      if (address.pathname !== `/plan/${MADE}` || address.searchParams.get("eventId") !== EVENT) throw new Error(`opened ${address.pathname}${address.search}`);
      await shot.take(`starting-${size}-opened`, { facts: { address: `${address.pathname}${address.search}` } });
    });

    // A press whose answer failed: it may have been made, so Try again waits for it rather than making a second; the
    // keyboard stays on the button.
    await session.open({ name: `answer-lost-${size}`, as: "staff", ...window, path: LINK, ready: eventScreen,
      answers: {
        "GET /events/*/phase-graph": { json: GRAPH },
        "GET /client-home": { json: HOME },
        "POST /configurations": { status: 503, times: 1 },
      } }, async (shot) => {
      const panel = shot.page.locator(".vv-state-panel");
      await pressStart(shot.page);
      await shot.page.getByRole("button", { name: "Try again" }).waitFor({ state: "visible", timeout: 20000 });
      await stopSaid(shot.page);
      const keyboard = await keyboardOn(shot.page);
      keyboardMustBe(keyboard, "button \"Try again\"");
      await shot.take(`answer-lost-${size}`, { panel, facts: { ...await said(panel), keyboard } });
    });

    // A press whose answer failed, then its person signs out from the staff header: what was kept of it, which names the
    // event, is gone from the device. The staff pages' own reads fail here on purpose: only the header is looked at.
    await session.open({ name: `signs-out-${size}`, as: "staff", ...window, path: LINK, ready: eventScreen,
      answers: {
        "GET /events/*/phase-graph": { json: GRAPH },
        "GET /client-home": { json: HOME },
        "POST /configurations": { status: 503, times: 1 },
      } }, async (shot) => {
      const { page } = shot;
      const kept = () => page.evaluate(() => Object.keys(window.localStorage).filter((key) => key.startsWith("venviewer.eventLayoutStart.")).length);
      const named = () => page.evaluate((name) => Object.values({ ...window.localStorage }).filter((value) => value.includes(name)).length, EVENT_NAME);
      await pressStart(page);
      await stopSaid(page);
      const before = { kept: await kept(), namingTheEvent: await named() };
      if (before.kept !== 1 || before.namingTheEvent !== 1) throw new Error(`kept after the lost answer: ${JSON.stringify(before)}`);
      const site = new URL(page.url()).hostname;
      await page.route((url) => url.hostname !== site || url.port === "3001", (route) => route.fulfill({ status: 503, contentType: "application/json",
        headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" },
        body: JSON.stringify({ error: "Not looked at here", code: "UNAVAILABLE" }) }));
      await page.goto(new URL("/dashboard?view=proposals", page.url()).href);
      const account = page.getByRole("button", { name: "Account: Catherine Tait" });
      await account.waitFor({ state: "visible", timeout: 60000 });
      const here = await kept();
      if (here !== 1) throw new Error(`${String(here)} kept before signing out`);
      await account.click();
      await shot.take(`signs-out-${size}`, { facts: { before, here } });
      await page.getByRole("button", { name: "Sign Out", exact: true }).click();
      await page.waitForFunction(() => !Object.keys(window.localStorage).some((key) => key.startsWith("venviewer.eventLayoutStart.")), null, { timeout: 20000, polling: 100 });
      const left = { kept: await kept(), namingTheEvent: await named() };
      if (left.kept !== 0 || left.namingTheEvent !== 0) throw new Error(`left on the device: ${JSON.stringify(left)}`);
      session.say(`    signs-out-${size}: kept ${String(before.kept)} before, ${String(left.kept)} after; stored values naming the event ${String(before.namingTheEvent)} before, ${String(left.namingTheEvent)} after`);
    });

    // The API's limit of requests a minute: said as such, and the same press offered; the keyboard stays on it.
    await session.open({ name: `limited-${size}`, as: "staff", ...window, path: LINK, ready: eventScreen,
      answers: {
        "GET /events/*/phase-graph": { json: GRAPH },
        "GET /client-home": { json: HOME },
        "POST /configurations": { status: 429, json: LIMITED, times: 1 },
      } }, async (shot) => {
      const panel = shot.page.locator(".vv-state-panel");
      await pressStart(shot.page);
      await stopSaid(shot.page);
      const keyboard = await keyboardOn(shot.page);
      keyboardMustBe(keyboard, "button \"Try again\"");
      const facts = await said(panel);
      if (after && facts.words.some((words) => /too many requests|slow down/iu.test(words))) throw new Error("the API's own words are shown");
      await shot.take(`limited-${size}`, { panel, facts: { ...facts, keyboard } });
    });

    // The room gone from the venue since the page opened: nothing made, no start offered, the keyboard on Check again, which its words name.
    await session.open({ name: `room-gone-${size}`, as: "staff", ...window, path: LINK, ready: eventScreen,
      answers: {
        "GET /events/*/phase-graph": { json: GRAPH },
        "GET /client-home": { json: HOME },
        "POST /configurations": { status: 404, json: SPACE_GONE, times: 1 },
      } }, async (shot) => {
      const panel = shot.page.locator(".vv-state-panel");
      await pressStart(shot.page);
      await stopSaid(shot.page);
      const keyboard = await keyboardOn(shot.page);
      keyboardMustBe(keyboard, "button \"Check again\"");
      await shot.take(`room-gone-${size}`, { panel, facts: { ...await said(panel), keyboard } });
    });

    // A session that has run out partway: it says so, Sign in leads back to this event link, and has the keyboard.
    await session.open({ name: `signed-out-${size}`, as: "staff", ...window, path: LINK, ready: eventScreen,
      answers: {
        "GET /events/*/phase-graph": { json: GRAPH },
        "GET /client-home": { status: 401, json: { error: "Session expired", code: "UNAUTHORIZED" } },
      } }, async (shot) => {
      const panel = shot.page.locator(".vv-state-panel");
      await pressStart(shot.page);
      const signIn = shot.page.getByRole("link", { name: "Sign in" });
      await signIn.waitFor({ state: "visible", timeout: 20000 });
      const keyboard = await keyboardOn(shot.page);
      keyboardMustBe(keyboard, "a \"Sign in\"");
      await shot.take(`signed-out-${size}`, { panel, facts: { ...await said(panel), signIn: await signIn.getAttribute("href"), keyboard } });
    });

    // While the start works the person tabs on to Check again; then a stop takes Check again away (an answer that
    // failed, or a session that ran out). The keyboard goes to the way on the words name, never the bare page.
    for (const [stop, answer, wayOn] of [
      ["answer-lost", { "POST /configurations": { status: 503, delayMs: 8000, times: 1 } }, "button \"Try again\""],
      ["signed-out", { "GET /client-home": { status: 401, delayMs: 8000, json: { error: "Session expired", code: "UNAUTHORIZED" } } }, "a \"Sign in\""],
    ]) {
      await session.open({ name: `check-again-${stop}-${size}`, as: "staff", ...window, path: LINK, ready: eventScreen,
        answers: { "GET /events/*/phase-graph": { json: GRAPH }, "GET /client-home": { json: HOME }, ...answer } }, async (shot) => {
        const { page } = shot;
        const panel = page.locator(".vv-state-panel");
        await pressStart(page);
        await page.locator(".vv-state-panel button[aria-busy='true']").waitFor({ state: "visible", timeout: 20000 });
        for (let step = 0; step < 4 && await keyboardOn(page) !== "button \"Check again\""; step += 1) await page.keyboard.press("Tab");
        const moved = await keyboardOn(page);
        if (moved !== "button \"Check again\"") throw new Error(`Tab reached ${moved}, not Check again`);
        await stopSaid(page);
        const keyboard = await keyboardOn(page);
        keyboardMustBe(keyboard, wayOn);
        await shot.take(`check-again-${stop}-${size}`, { panel, facts: { ...await said(panel), tabbedTo: moved, keyboard } });
      });
    }

    // A read before the ask that gets no answer at all (the browser's request failed): nothing was made, and the
    // connection is named. The request is failed in the page, before the stand-in sees it.
    await session.open({ name: `unanswered-${size}`, as: "staff", ...window, path: LINK, ready: eventScreen,
      answers: { "GET /events/*/phase-graph": { json: GRAPH } } }, async (shot) => {
      const { page } = shot;
      const panel = page.locator(".vv-state-panel");
      await page.route((url) => url.pathname.endsWith("/client-home"), (route) => route.abort("failed"));
      await pressStart(page);
      await stopSaid(page);
      const keyboard = await keyboardOn(page);
      keyboardMustBe(keyboard, "button \"Try again\"");
      const facts = await said(panel);
      if (after && !facts.words.some((words) => words === "No layout was made: no answer came back. Check the connection, then try again.")) throw new Error("the connection is not named");
      await shot.take(`unanswered-${size}`, { panel, facts: { ...facts, keyboard } });
    });

    // The create route refusing the ask for a reason of its own (its 400): nothing was made, said with no cause the
    // screen cannot know, never in the API's words.
    await session.open({ name: `refused-create-${size}`, as: "staff", ...window, path: LINK, ready: eventScreen,
      answers: {
        "GET /events/*/phase-graph": { json: GRAPH },
        "GET /client-home": { json: HOME },
        "POST /configurations": { status: 400, json: INVALID, times: 1 },
      } }, async (shot) => {
      const panel = shot.page.locator(".vv-state-panel");
      await pressStart(shot.page);
      await stopSaid(shot.page);
      const keyboard = await keyboardOn(shot.page);
      keyboardMustBe(keyboard, "button \"Try again\"");
      const facts = await said(panel);
      if (after && facts.words.some((words) => /validation|connection/iu.test(words))) throw new Error("a cause the screen cannot know, or the API's words, is shown");
      await shot.take(`refused-create-${size}`, { panel, facts: { ...facts, keyboard } });
    });
  }


  if (after) for (const [size, window] of SIZES) {
    // The layout made, and the link refused: it says the layout is kept, and where it is found; the keyboard on the way on.
    await session.open({ name: `link-refused-${size}`, as: "staff", ...window, path: LINK, ready: eventScreen,
      answers: {
        "GET /events/*/phase-graph": { json: GRAPH },
        "GET /client-home": { json: HOME },
        "POST /configurations": { status: 201, json: MADE_ROW },
        "POST /events/*/configuration-links": { status: 403, json: { error: "Insufficient permissions", code: "FORBIDDEN" } },
      } }, async (shot) => {
      const panel = shot.page.locator(".vv-state-panel");
      await pressStart(shot.page);
      await stopSaid(shot.page);
      const keyboard = await keyboardOn(shot.page);
      keyboardMustBe(keyboard, "a \"Open event operations\"");
      await shot.take(`link-refused-${size}`, { panel, facts: { ...await said(panel), keyboard } });
    });

    // The layout made, and the answer to its link lost; then, with the connection down, Try again cannot read the event at
    // all, and still says that the layout was made; then the event is gone, and it says that beside it.
    await session.open({ name: `made-then-stopped-${size}`, as: "staff", ...window, path: LINK, ready: eventScreen,
      answers: {
        "GET /events/*/phase-graph": { json: GRAPH },
        "GET /client-home": { json: HOME },
        "POST /configurations": { status: 201, json: MADE_ROW },
        "POST /events/*/configuration-links": { status: 503 },
      } }, async (shot) => {
      const { page, api } = shot;
      const panel = page.locator(".vv-state-panel");
      const made = "The layout was made, but it is not known whether it is linked to this event. Try again to link it and open it.";
      await pressStart(page);
      await stopSaid(page);
      mustSay(await panel.locator("[role=alert]").textContent(), made);
      const down = (url) => url.pathname.endsWith("/phase-graph");
      await page.route(down, (route) => route.abort("failed"));
      mustSay(await pressAgain(page), made);
      let keyboard = await keyboardOn(page);
      keyboardMustBe(keyboard, "button \"Try again\"");
      await shot.take(`made-link-unknown-${size}`, { panel, facts: { ...await said(panel), keyboard } });
      await page.unroute(down);
      answerFromNow(api, "GET /events/*/phase-graph", { status: 404, json: EVENT_GONE });
      mustSay(await pressAgain(page), "The layout was made and is saved under the event's name, but this event or its room has changed since this page opened. Check again to see the event as it is now.");
      keyboard = await keyboardOn(page);
      keyboardMustBe(keyboard, "button \"Check again\"");
      await shot.take(`made-event-gone-${size}`, { panel, facts: { ...await said(panel), keyboard } });
    });

    // The answer to the ask lost, then the event gone: whether the layout was made is still not known, and it says so.
    await session.open({ name: `asked-then-gone-${size}`, as: "staff", ...window, path: LINK, ready: eventScreen,
      answers: {
        "GET /events/*/phase-graph": { json: GRAPH },
        "GET /client-home": { json: HOME },
        "POST /configurations": { status: 503, times: 1 },
      } }, async (shot) => {
      const { page, api } = shot;
      const panel = page.locator(".vv-state-panel");
      await pressStart(page);
      await stopSaid(page);
      answerFromNow(api, "GET /events/*/phase-graph", { status: 404, json: EVENT_GONE });
      mustSay(await pressAgain(page), "It is not known whether the layout was made, and this event or its room has changed since this page opened. Check again to see the event as it is now.");
      const keyboard = await keyboardOn(page);
      keyboardMustBe(keyboard, "button \"Check again\"");
      await shot.take(`asked-event-gone-${size}`, { panel, facts: { ...await said(panel), keyboard } });
    });

    // The account refused at the ask: no start is offered again, and the keyboard goes to the way on.
    await session.open({ name: `refused-${size}`, as: "staff", ...window, path: LINK, ready: eventScreen,
      answers: {
        "GET /events/*/phase-graph": { json: GRAPH },
        "GET /client-home": { json: HOME },
        "POST /configurations": { status: 403, json: { error: "Insufficient permissions", code: "FORBIDDEN" } },
      } }, async (shot) => {
      const panel = shot.page.locator(".vv-state-panel");
      await pressStart(shot.page);
      await stopSaid(shot.page);
      const keyboard = await keyboardOn(shot.page);
      keyboardMustBe(keyboard, "a \"Open event operations\"");
      await shot.take(`refused-${size}`, { panel, facts: { ...await said(panel), keyboard } });
    });
  }

  // A start from a moment ago, on this device, with no answer yet (the page was reloaded while it asked): waited for.
  if (after) await session.open({ name: "under-way-desk", as: "staff", viewport: [1366, 641], path: LINK, ready: eventScreen,
    answers: { "GET /events/*/phase-graph": { json: GRAPH } } }, async (shot) => {
    const panel = shot.page.locator(".vv-state-panel");
    // As each head keeps a press: the earlier head kept no time for the press itself.
    await shot.page.evaluate(({ key, userId, name, withSince }) => {
      const now = Date.now();
      window.localStorage.setItem(key, JSON.stringify({ version: 1, userId, name, ...(withSince ? { since: now - 4000 } : {}),
        before: [], askedAt: now - 4000, configurationId: null }));
    }, { key: `venviewer.eventLayoutStart.${EVENT}.${GRAND_HALL.id}`, userId: PEOPLE.staff.id, name: EVENT_NAME, withSince: after });
    await pressStart(shot.page);
    await shot.page.getByRole("button", { name: "Try again" }).waitFor({ state: "visible", timeout: 20000 });
    const keyboard = await keyboardOn(shot.page);
    keyboardMustBe(keyboard, "button \"Try again\"");
    await shot.take("under-way-desk", { panel, facts: { ...await said(panel), keyboard } });
  });

  // The Share lens's client link. Phones have no Share lens; 980 is where the dock is narrowest.
  const shareLens = async (shot) => {
    await shot.page.getByTestId("cockpit-rail").getByRole("button", { name: "Share", exact: true }).click();
    const panel = shot.page.getByTestId("share-lens-panel");
    await panel.waitFor({ state: "visible", timeout: 20000 });
    return panel;
  };
  /** The Client share link section, brought to the bottom of the dock: its words, and each control with its size. */
  const section = async (panel, at = "end") => panel.evaluate((node, where) => {
    const label = [...node.querySelectorAll("*")].find((one) => one.children.length === 0 && one.textContent.trim() === "Client share link");
    const block = label?.closest("section") ?? label?.parentElement?.parentElement ?? null;
    if (where === "end") block?.scrollIntoView({ block: "end" });
    else node.scrollTop = 0;
    if (block === null) return null;
    return {
      words: block.innerText.replace(/\s+/gu, " ").trim(),
      read: [...block.querySelectorAll("[role=alert], [role=status]")].map((one) => `${one.getAttribute("role")}: ${one.textContent.replace(/\s+/gu, " ").trim()}`),
      controls: [...block.querySelectorAll("a, button")].map((one) => {
        const box = one.getBoundingClientRect();
        const off = one.disabled === true || one.getAttribute("aria-disabled") === "true";
        const named = one.getAttribute("aria-label");
        return `${one.textContent.replace(/\s+/gu, " ").trim()}${named === null ? "" : ` (named "${named}")`} [${String(Math.round(box.width))}x${String(Math.round(box.height))}${off ? ", unavailable" : ""}${one.getAttribute("aria-busy") === "true" ? ", busy" : ""}${one.className.includes("--ghost") ? ", calm" : ""}]`;
      }),
    };
  }, at);
  /** The lens's news of a stop, once said (its region may be there, empty, from the start). */
  const shareStopSaid = (page) => page.waitForFunction(() => (document.querySelector("[data-testid=share-error]")?.textContent ?? "") !== "",
    null, { timeout: 30000, polling: 100 });
  /** Pressed as a keyboard presses it. */
  const pressCreate = async (panel, page) => {
    await panel.getByTestId("share-create").focus();
    await page.keyboard.press("Enter");
  };
  for (const viewport of [[1366, 641], [980, 641]]) {
    const size = viewport.join("x");
    await session.open({ name: `share-staff-${size}`, as: "staff", viewport, objects: roundsOfTen(12, PLAN) }, async (shot) => {
      const panel = await shareLens(shot);
      const facts = await section(panel);
      if (after && (await panel.getByTestId("share-consequence").count()) !== 1) throw new Error("no word before the press");
      await shot.take(`share-staff-${size}`, { panel, facts });
    });
  }
  // At work: the keyboard stays on the button, which keeps its name; the status beside it says the work.
  await session.open({ name: "share-creating-1366x641", as: "staff", objects: roundsOfTen(12, PLAN),
    answers: { "POST /proposals": { status: 201, delayMs: 40000, json: { data: PROPOSAL } } } }, async (shot) => {
    const panel = await shareLens(shot);
    await pressCreate(panel, shot.page);
    await panel.locator("[data-testid=share-create][aria-disabled='true']").waitFor({ state: "visible", timeout: 20000 });
    const keyboard = await keyboardOn(shot.page);
    keyboardMustBe(keyboard, "button \"Create client share link\"");
    const facts = await section(panel);
    if (after && !facts.controls.some((one) => one.includes(", busy"))) throw new Error("the working button does not say it is busy");
    await shot.take("share-creating-1366x641", { panel, facts: { ...facts, keyboard } });
  });
  // Someone the API would refuse: a planner signed in on their own saved plan (a hallkeeper's rail has no Share lens),
  // the lens from its top, where the fields used to be.
  await session.open({ name: "share-planner-1366x641", as: "planner", objects: roundsOfTen(12, PLAN) }, async (shot) => {
    const panel = await shareLens(shot);
    const facts = await section(panel, "top");
    const fields = await panel.locator("input, textarea").count();
    const offered = await panel.getByTestId("share-create").count();
    const next = await panel.getByTestId("share-next-step").count();
    if (after && (fields !== 0 || next !== 1)) throw new Error(`a refused planner sees ${String(fields)} fields and ${String(next)} next steps`);
    await shot.take("share-planner-1366x641", { panel, facts: { ...facts, fields, offered } });
    if (!after) return;
    const step = await section(panel);
    if (!step.words.includes("To have them look at this plan, use Submit for Approval.")) throw new Error(`it says ${step.words}`);
    await shot.take("share-planner-next-step-1366x641", { panel, facts: step });
  });
  // Tables moved clear of the doors a moment before, and the server failing every save of it: no link is made, nothing is asked for one,
  // and the words claim no more than that the save is not confirmed. Taken on the code before too, for its words.
  await session.open({ name: "share-unsaved-1366x641", as: "staff", objects: roundsOfTen(12, PLAN),
    answers: { "POST /configurations/*/objects/batch": { status: 503 } } }, async (shot) => {
    const { page } = shot;
    await page.getByTestId("door-clear-notice-move").click();
    const panel = await shareLens(shot);
    await pressCreate(panel, page);
    await shareStopSaid(page);
    const facts = await section(panel);
    const words = await page.getByTestId("share-error").textContent();
    const asked = shot.api.log.filter((one) => one.method === "POST" && one.path.startsWith("/proposals")).length;
    if (asked !== 0) throw new Error(`${String(asked)} proposal requests were sent for a layout not saved`);
    if (after && words !== "No link was made: the layout is not confirmed as saved yet. Once it has saved, try again.") throw new Error(`it says ${words}`);
    await shot.take("share-unsaved-1366x641", { panel, facts });
  });
  // The rest are the change's own words and controls.
  if (!after) return;
  // A link made, and the browser refusing the copy: the link is selected in its box, which has the keyboard.
  await session.open({ name: "share-copy-refused-1366x641", as: "staff", objects: roundsOfTen(12, PLAN), answers: CHAIN }, async (shot) => {
    const panel = await shareLens(shot);
    await panel.getByTestId("share-create").click();
    await panel.getByTestId("share-url").waitFor({ state: "visible", timeout: 30000 });
    await shot.page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("The browser refused.")) } });
    });
    await panel.getByTestId("share-copy").focus();
    await shot.page.keyboard.press("Enter");
    await shot.page.waitForFunction(() => (document.querySelector("[data-testid=share-copy-refused]")?.textContent ?? "") !== "", null, { timeout: 10000, polling: 100 });
    await panel.getByTestId("share-result").evaluate((node) => { node.scrollIntoView({ block: "end" }); });
    const selected = await shot.page.evaluate(() => {
      const at = document.activeElement;
      if (at instanceof HTMLInputElement) return `field: ${at.value.slice(at.selectionStart ?? 0, at.selectionEnd ?? 0)}`;
      return `page: ${String(window.getSelection() ?? "")}`;
    });
    if (!selected.startsWith("field: ") || !selected.endsWith("/proposal-share/frames-token")) throw new Error(`selected ${selected}`);
    const facts = await section(panel);
    await panel.getByTestId("share-result").evaluate((node) => { node.scrollIntoView({ block: "end" }); });
    const short = facts.controls.filter((one) => /^(Copy link|Preview as the client) /u.test(one) && Number(/x(\d+)\b/u.exec(one)?.[1] ?? 0) < 44);
    if (short.length > 0) throw new Error(`under 44 px: ${short.join("; ")}`);
    await shot.take("share-copy-refused-1366x641", { panel, facts: { ...facts, selected } });
  });
  // The link stopped at its last step: the proposal is sent, its link is not made; the keyboard stays on the button.
  await session.open({ name: "share-link-step-failed-1366x641", as: "staff", objects: roundsOfTen(12, PLAN),
    answers: { ...CHAIN, "POST /proposals/*/share-token": { status: 422, json: { error: "Refused", code: "PROPOSAL_HAS_NO_VERSION" } } } }, async (shot) => {
    const panel = await shareLens(shot);
    await pressCreate(panel, shot.page);
    await shareStopSaid(shot.page);
    const facts = await section(panel);
    if ((await panel.getByTestId("share-open-proposals").count()) !== 1) throw new Error("no way to Proposals after a proposal was made");
    const keyboard = await keyboardOn(shot.page);
    keyboardMustBe(keyboard, "button \"Make a new proposal\"");
    await shot.take("share-link-step-failed-1366x641", { panel, facts: { ...facts, keyboard } });
  });
  // The answer to marking it sent failed: it may be sent, so the words say it is not known, and lead to Proposals.
  await session.open({ name: "share-sent-unanswered-1366x641", as: "staff", objects: roundsOfTen(12, PLAN),
    answers: { ...UP_TO_SENT, "POST /proposals/*/transition": { status: 503 } } }, async (shot) => {
    const panel = await shareLens(shot);
    await pressCreate(panel, shot.page);
    await shareStopSaid(shot.page);
    const keyboard = await keyboardOn(shot.page);
    keyboardMustBe(keyboard, "button \"Make a new proposal\"");
    await shot.take("share-sent-unanswered-1366x641", { panel, facts: { ...await section(panel), keyboard } });
  });
  // A proposal made, and refused what goes in it: the words say what waits in Proposals, as the desk shows it.
  await session.open({ name: "share-version-refused-1366x641", as: "staff", objects: roundsOfTen(12, PLAN),
    answers: { "POST /proposals": CHAIN["POST /proposals"], "POST /proposals/*/versions": { status: 422, json: { error: "Refused", code: "VALIDATION_ERROR" } } } }, async (shot) => {
    const panel = await shareLens(shot);
    await pressCreate(panel, shot.page);
    await shareStopSaid(shot.page);
    mustSay(await panel.getByTestId("share-error").textContent(), "No link was made. The proposal waits in Proposals as a draft, with nothing written in it yet.");
    await shot.take("share-version-refused-1366x641", { panel, facts: await section(panel) });
  });
  // A proposal left at "marked as sent", then a second press that makes none: the way to the first is still there, and
  // the button still says that a press makes a new one.
  await session.open({ name: "share-earlier-left-1366x641", as: "staff", objects: roundsOfTen(12, PLAN),
    answers: { ...UP_TO_SENT, "POST /proposals/*/transition": { status: 503 } } }, async (shot) => {
    const { page, api } = shot;
    const panel = await shareLens(shot);
    await pressCreate(panel, page);
    await shareStopSaid(page);
    answerFromNow(api, "POST /proposals", { status: 429, json: LIMITED });
    const limited = "No link was made: Venviewer has had more requests from here in the last minute than it takes. Try again in a minute.";
    await page.keyboard.press("Enter");
    await page.waitForFunction((words) => document.querySelector("[data-testid=share-error]")?.textContent === words, limited, { timeout: 30000, polling: 100 });
    const href = await panel.getByTestId("share-open-proposals").getAttribute("href");
    if (href !== `/dashboard?view=proposals&proposal=${PROPOSAL.id}`) throw new Error(`Open Proposals leads to ${String(href)}`);
    const keyboard = await keyboardOn(page);
    keyboardMustBe(keyboard, "button \"Make a new proposal\"");
    await shot.take("share-earlier-left-1366x641", { panel, facts: { ...await section(panel), keyboard, href } });
  });
  // Another lens opened while the link is being made, and this one opened again: it is still at work and takes no second
  // press; left once more until the answer has failed, it says so when it is opened, and one proposal was asked for.
  await session.open({ name: "share-left-and-back-1366x641", as: "staff", objects: roundsOfTen(12, PLAN),
    answers: { ...UP_TO_SENT, "POST /proposals/*/transition": { status: 503, delayMs: 30000 } } }, async (shot) => {
    const { page } = shot;
    const guests = async () => {
      await page.getByTestId("cockpit-rail").getByRole("button", { name: "Guests", exact: true }).click();
      await page.getByLabel("Expected guests").waitFor({ state: "visible", timeout: 20000 });
    };
    const failed = page.waitForResponse((response) => /\/transition$/u.test(new URL(response.url()).pathname) && response.request().method() === "POST", { timeout: 90000 });
    await pressCreate(await shareLens(shot), page);
    await page.locator("[data-testid=share-create][aria-disabled='true']").waitFor({ state: "visible", timeout: 20000 });
    await guests();
    if ((await page.getByTestId("share-lens-panel").count()) !== 0) throw new Error("the Share lens is still open");
    const again = await shareLens(shot);
    const still = (await section(again))?.controls ?? [];
    if (!still.some((one) => one.startsWith("Creating link…") && one.includes(", busy"))) throw new Error(`opened again it offers ${still.join("; ")}`);
    // Pressed as a keyboard presses it: a pointer's click would wait here for the button to be free.
    await pressCreate(again, page);
    await guests();
    await failed;
    const panel = await shareLens(shot);
    await shareStopSaid(page);
    const facts = await section(panel);
    const made = shot.api.log.filter((one) => one.method === "POST" && one.path === "/proposals").length;
    if (made !== 1) throw new Error(`${String(made)} proposals were asked for`);
    if ((await panel.getByTestId("share-open-proposals").count()) !== 1) throw new Error("no way to Proposals");
    await shot.take("share-left-and-back-1366x641", { panel, facts: { ...facts, still, made } });
  });
  // A title holding a certainty the venue cannot show a client: named with its phrase, before anything is sent.
  await session.open({ name: "share-claim-1366x641", as: "staff", objects: roundsOfTen(12, PLAN) }, async (shot) => {
    const panel = await shareLens(shot);
    await panel.getByTestId("share-title").fill("Fire approved dinner");
    await pressCreate(panel, shot.page);
    await shareStopSaid(shot.page);
    const facts = await section(panel);
    if (after && /unsupported claim phrase|client-facing proposal text/iu.test(facts.words)) throw new Error("the shared check's own words are shown");
    const keyboard = await keyboardOn(shot.page);
    keyboardMustBe(keyboard, "button \"Create client share link\"");
    await shot.take("share-claim-1366x641", { panel, facts: { ...facts, keyboard } });
  });
  // The proposal refused by the API's limit of requests a minute: said in the lens's words, never the API's.
  await session.open({ name: "share-limited-1366x641", as: "staff", objects: roundsOfTen(12, PLAN),
    answers: { "POST /proposals": { status: 429, json: LIMITED } } }, async (shot) => {
    const panel = await shareLens(shot);
    await pressCreate(panel, shot.page);
    await shareStopSaid(shot.page);
    const facts = await section(panel);
    if (after && /too many requests|slow down/iu.test(facts.words)) throw new Error("the API's own words are shown");
    const keyboard = await keyboardOn(shot.page);
    keyboardMustBe(keyboard, "button \"Create client share link\"");
    await shot.take("share-limited-1366x641", { panel, facts: { ...facts, keyboard } });
  });
});
