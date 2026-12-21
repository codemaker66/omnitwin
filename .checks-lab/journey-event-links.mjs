// The planner's event link for a room with no layout yet, as venue staff and as a client see it, starting one, and
// each way a start can stop (after only); and the Share lens's client link before the press, refused, made with its
// copy refused, and stopped at a step. At a 1366 laptop's window and on a phone of 390 by 844; phones have no Share
// lens, so the lens is taken at 1366 and at 980, where the right-hand dock is at its narrowest. Taken on the code
// before the change too, which lacks the new parts: they are looked for with count(), never waited for.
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
/** What a person reads and can press: every paragraph (the hidden status too), and each control with its size. */
const said = (panel) => panel.evaluate((node) => ({
  heading: node.querySelector("h1")?.textContent ?? null,
  words: [...node.querySelectorAll("p")].map((p) => `${p.classList.contains("vv-sr-only") ? "[read aloud] " : ""}${p.textContent.replace(/\s+/gu, " ").trim()}`),
  buttons: [...node.querySelectorAll("a, button")].map((one) => {
    const box = one.getBoundingClientRect();
    const off = one.disabled === true || one.getAttribute("aria-disabled") === "true";
    return `${one.textContent.replace(/\s+/gu, " ").trim()} [${String(Math.round(box.width))}x${String(Math.round(box.height))}${off ? ", unavailable" : ""}]`;
  }),
}));
const startNamed = (page) => page.getByRole("button", { name: "Start a layout for this event" });

await photograph(async (session) => {
  const after = session.label === "after";

  for (const [size, window] of SIZES) {
    // No layout yet, as venue staff: the way to start one is offered (after), or only the operations and Check again (before).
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
      const start = startNamed(page);
      await start.focus();
      await start.click();
      const working = page.getByRole("button", { name: "Starting the layout…" });
      await working.waitFor({ state: "visible", timeout: 20000 });
      const focused = await working.evaluate((button) => document.activeElement === button);
      if (!focused) throw new Error("the start lost the focus while it works");
      await shot.take(`starting-${size}-working`, { panel, facts: { ...await said(panel), focused } });
      if (!opens) return;
      await page.getByTestId(shot.run.touch ? "mobile-planner-topbar" : "cockpit-shell").waitFor({ state: "visible", timeout: 120000 });
      await page.waitForFunction(() => document.querySelector("[data-testid=planner-threshold]") === null
        && !(document.querySelector("[data-testid=planner-behind-threshold]")?.hasAttribute("inert") ?? false), null, { timeout: 120000, polling: 250 });
      const address = new URL(page.url());
      if (address.pathname !== `/plan/${MADE}` || address.searchParams.get("eventId") !== EVENT) throw new Error(`opened ${address.pathname}${address.search}`);
      await shot.take(`starting-${size}-opened`, { facts: { address: `${address.pathname}${address.search}` } });
    });

    // A press whose answer is lost: it says the layout may be made, and Try again opens it rather than making a second.
    await session.open({ name: `answer-lost-${size}`, as: "staff", ...window, path: LINK, ready: eventScreen,
      answers: {
        "GET /events/*/phase-graph": { json: GRAPH },
        "GET /client-home": { json: HOME },
        "POST /configurations": { status: 503, times: 1 },
      } }, async (shot) => {
      const panel = shot.page.locator(".vv-state-panel");
      await startNamed(shot.page).click();
      await shot.page.getByRole("button", { name: "Try again" }).waitFor({ state: "visible", timeout: 20000 });
      await shot.take(`answer-lost-${size}`, { panel, facts: await said(panel) });
    });

    // A session that has run out partway: it says so, and Sign in leads back to this event link.
    await session.open({ name: `signed-out-${size}`, as: "staff", ...window, path: LINK, ready: eventScreen,
      answers: {
        "GET /events/*/phase-graph": { json: GRAPH },
        "GET /client-home": { status: 401, json: { error: "Session expired", code: "UNAUTHORIZED" } },
      } }, async (shot) => {
      const panel = shot.page.locator(".vv-state-panel");
      await startNamed(shot.page).click();
      const signIn = shot.page.getByRole("link", { name: "Sign in" });
      await signIn.waitFor({ state: "visible", timeout: 20000 });
      await shot.take(`signed-out-${size}`, { panel, facts: { ...await said(panel), signIn: await signIn.getAttribute("href") } });
    });
  }

  if (after) {
    // The layout made, and this account refused the link: it says the layout is kept, and who links it.
    await session.open({ name: "link-refused-desk", as: "staff", viewport: [1366, 641], path: LINK, ready: eventScreen,
      answers: {
        "GET /events/*/phase-graph": { json: GRAPH },
        "GET /client-home": { json: HOME },
        "POST /configurations": { status: 201, json: MADE_ROW },
        "POST /events/*/configuration-links": { status: 403, json: { error: "Insufficient permissions", code: "FORBIDDEN" } },
      } }, async (shot) => {
      const panel = shot.page.locator(".vv-state-panel");
      await startNamed(shot.page).click();
      await panel.getByRole("alert").waitFor({ state: "visible", timeout: 20000 });
      await shot.take("link-refused-desk", { panel, facts: await said(panel) });
    });

    // A start from a moment ago, on this device, with no answer yet (the page was reloaded while it asked): waited for.
    await session.open({ name: "under-way-desk", as: "staff", viewport: [1366, 641], path: LINK, ready: eventScreen,
      answers: { "GET /events/*/phase-graph": { json: GRAPH } } }, async (shot) => {
      const panel = shot.page.locator(".vv-state-panel");
      await shot.page.evaluate(({ key, userId, name }) => {
        window.localStorage.setItem(key, JSON.stringify({ version: 1, userId, name, before: [], askedAt: Date.now() - 4000, configurationId: null }));
      }, { key: `venviewer.eventLayoutStart.${EVENT}.${GRAND_HALL.id}`, userId: PEOPLE.staff.id, name: EVENT_NAME });
      await startNamed(shot.page).click();
      await shot.page.getByRole("button", { name: "Try again" }).waitFor({ state: "visible", timeout: 20000 });
      await shot.take("under-way-desk", { panel, facts: await said(panel) });
    });
  }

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
      controls: [...block.querySelectorAll("a, button")].map((one) => {
        const box = one.getBoundingClientRect();
        const off = one.disabled === true || one.getAttribute("aria-disabled") === "true";
        return `${one.textContent.replace(/\s+/gu, " ").trim()} [${String(Math.round(box.width))}x${String(Math.round(box.height))}${off ? ", unavailable" : ""}${one.className.includes("--ghost") ? ", calm" : ""}]`;
      }),
    };
  }, at);
  for (const viewport of [[1366, 641], [980, 641]]) {
    const size = viewport.join("x");
    await session.open({ name: `share-staff-${size}`, as: "staff", viewport, objects: roundsOfTen(12, PLAN) }, async (shot) => {
      const panel = await shareLens(shot);
      const facts = await section(panel);
      if (after && (await panel.getByTestId("share-consequence").count()) !== 1) throw new Error("no word before the press");
      await shot.take(`share-staff-${size}`, { panel, facts });
    });
  }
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
  });
  // A link made, and the browser refusing the copy.
  await session.open({ name: "share-copy-refused-1366x641", as: "staff", objects: roundsOfTen(12, PLAN), answers: CHAIN }, async (shot) => {
    const panel = await shareLens(shot);
    await panel.getByTestId("share-create").click();
    await panel.getByTestId("share-url").waitFor({ state: "visible", timeout: 30000 });
    await shot.page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("The browser refused.")) } });
    });
    await panel.getByTestId("share-copy").click();
    if (after) await panel.getByTestId("share-copy-refused").waitFor({ state: "visible", timeout: 10000 });
    else await shot.page.waitForTimeout(1500);
    await panel.getByTestId("share-result").evaluate((node) => { node.scrollIntoView({ block: "end" }); });
    const selected = await shot.page.evaluate(() => {
      const at = document.activeElement;
      if (at instanceof HTMLInputElement) return `field: ${at.value.slice(at.selectionStart ?? 0, at.selectionEnd ?? 0)}`;
      return `page: ${String(window.getSelection() ?? "")}`;
    });
    const facts = await section(panel);
    await panel.getByTestId("share-result").evaluate((node) => { node.scrollIntoView({ block: "end" }); });
    if (after) {
      const short = facts.controls.filter((one) => /^(Copy link|Preview as the client) /u.test(one) && Number(/x(\d+)/u.exec(one)?.[1] ?? 0) < 44);
      if (short.length > 0) throw new Error(`under 44 px: ${short.join("; ")}`);
    }
    await shot.take("share-copy-refused-1366x641", { panel, facts: { ...facts, selected } });
  });
  // The link stopped at its last step: the proposal is sent, its link is not made.
  await session.open({ name: "share-link-step-failed-1366x641", as: "staff", objects: roundsOfTen(12, PLAN),
    answers: { ...CHAIN, "POST /proposals/*/share-token": { status: 422, json: { error: "Refused", code: "PROPOSAL_HAS_NO_VERSION" } } } }, async (shot) => {
    const panel = await shareLens(shot);
    await panel.getByTestId("share-create").click();
    await panel.getByTestId("share-error").waitFor({ state: "visible", timeout: 30000 });
    const facts = await section(panel);
    if (after && (await panel.getByTestId("share-open-proposals").count()) !== 1) throw new Error("no way to Proposals after a proposal was made");
    await shot.take("share-link-step-failed-1366x641", { panel, facts });
  });
  // No answer came back from marking it sent: it may be sent, so the words say "may" and lead to Proposals.
  await session.open({ name: "share-sent-unanswered-1366x641", as: "staff", objects: roundsOfTen(12, PLAN),
    answers: { ...UP_TO_SENT, "POST /proposals/*/transition": { status: 503 } } }, async (shot) => {
    const panel = await shareLens(shot);
    await panel.getByTestId("share-create").click();
    await panel.getByTestId("share-error").waitFor({ state: "visible", timeout: 30000 });
    await shot.take("share-sent-unanswered-1366x641", { panel, facts: await section(panel) });
  });
});
