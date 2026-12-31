import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { EMPTY_DRAFT } from "../proposals/proposals-desk-format.js";
import { rememberDraft, updateKept } from "../proposals/proposal-memory.js";
import { answer, CATHERINE, closePage, DEAL, DINNER, GALA, later, press, type Panel } from "../../../test/proposals-desk-api.js";
import { DINNER_PRICE, FACTS, GARDEN, HALL, HIRE, land, panelOf, rule, settled, startedPage, template, TYPED, type StartCall, type StartedApi } from "../../../test/started-proposal-api.js";

// ---------------------------------------------------------------------------
// A proposal that "Write the proposal" on an enquiry has just opened: it
// starts itself from the one template that fits, saves what needed nobody and
// asks whether to send it, and it is never quicker than the person.
// ---------------------------------------------------------------------------

let api: StartedApi;
beforeEach(() => { api = startedPage(); });
afterEach(closePage);

const failing = (): Response => answer({ error: "Something went wrong", code: "INTERNAL" }, 500);
const top = (panel: Panel): string => panel.getByTestId("start-top").textContent ?? "";
const inComposer = (panel: Panel): string => panel.getByTestId("start-composer").textContent ?? "";
const beside = (panel: Panel): string => panel.getByTestId("start-question").textContent ?? "";
const message = (panel: Panel): HTMLTextAreaElement => panel.getByTestId<HTMLTextAreaElement>("composer-message");
const SAVED = "Started from Assembly Hall wedding and saved as version 1. Nothing has gone to the client.";
const saves = (): number => api.times("POST", "/versions");

/** Nothing was put in and nothing kept. */
async function nothingBegun(panel: Panel): Promise<void> {
  await settled(api);
  expect(message(panel).value).toBe("");
  expect(saves()).toBe(0);
  expect(api.times("POST", "/quotes")).toBe(0);
}

describe("one template fits it best", () => {
  it("is priced from today's list, saved as version 1, and the question to send it stands open", async () => {
    land();
    const panel = await panelOf();
    const question = await panel.findByTestId("email-question");
    expect(within(question).getByText("Send version 1 to Fiona Baird?")).toBeDefined();
    expect(await panel.findByTestId("email-send")).toBeDefined();
    expect(beside(panel)).toBe(SAVED);
    // The template's own words, at the list's prices, for the event's guests: one flat rate and 120 heads.
    expect(api.saved).toHaveLength(1);
    expect(api.saved[0]?.clientMessage).toBe("Thank you for thinking of the Assembly Hall.");
    expect(api.saved[0]?.quote?.lineItems.map(({ description, quantity, unitAmountMinor }) => [description, quantity, unitAmountMinor])).toEqual([
      ["Assembly Hall hire", 1, 240_000], ["Wedding breakfast", 120, 6_500],
    ]);
    expect(api.saved[0]?.quote?.totalMinor).toBe(1_020_000);
    // Held to the check that was shown, as a press of Save is.
    const save = api.asked.find(({ method, url }) => method === "POST" && url.includes("/versions"));
    expect(save?.url).toContain("b".repeat(64));
    // Nothing goes to anybody without a press that names them.
    expect(api.presses).toHaveLength(0);
    expect(api.times("POST", "/share-token")).toBe(0);
    expect(api.status(GALA)).toBe("draft");
  });

  it("asks the API once for each thing, and for the letter twice at most: as the version is saved, and as its question opens", async () => {
    land();
    const panel = await panelOf();
    await panel.findByTestId("email-send");
    await settled(api);
    expect(api.times("GET", "/emails")).toBeLessThanOrEqual(2);
    for (const end of ["/event", "/proposal-templates", "/pricing"]) expect([end, api.times("GET", end)]).toEqual([end, 1]);
    press(panel, "Send it by email");
    await waitFor(() => { expect(api.status(GALA)).toBe("sent"); });
    await settled(api);
    // Once more for the proposal as it stands once it is sent, and not again for the time of that sending.
    expect(api.times("GET", "/emails")).toBe(2);
  });

  it("goes to the client with the one press that names them, and then says no more that nothing went", async () => {
    land();
    const panel = await panelOf();
    await panel.findByTestId("email-send");
    press(panel, "Send it by email");
    await waitFor(() => { expect(api.status(GALA)).toBe("sent"); });
    expect(api.presses).toHaveLength(1);
    expect(api.presses[0]).toMatchObject({ version: 1, to: "fiona@example.test", expectedStatus: "draft" });
    await waitFor(() => { expect(panel.queryByText(SAVED)).toBeNull(); });
  });

  it("does not say that nothing has gone while the letter is on its way, nor when nobody can tell", async () => {
    const press1 = later();
    api.takesPress = press1.answers;
    land();
    const panel = await panelOf();
    await panel.findByTestId("email-send");
    expect(beside(panel)).toBe(SAVED);
    press(panel, "Send it by email");
    await waitFor(() => { expect(beside(panel)).toBe(""); });
    await press1.settle(new Error("no answer"));
    await settled(api);
    expect(beside(panel)).toBe("");
  });

  it("puts the keyboard on the question, never on the press that sends", async () => {
    land();
    const panel = await panelOf();
    await panel.findByTestId("email-send");
    await waitFor(() => { expect(document.activeElement).toBe(panel.getByTestId("email-question")); });
  });

  it("says each step as it happens", async () => {
    const [templates, prices, save] = [later(), later(), later()];
    api.instead = { templates: templates.answers, prices: prices.answers, save: save.answers };
    land();
    const panel = await panelOf();
    await waitFor(() => { expect(top(panel)).toBe("Looking for the template that fits this event…"); });
    // What is to come by itself is not asked of the person.
    expect(panel.queryByText("Write the first version below, then send it.")).toBeNull();
    await templates.settle(answer({ data: api.templates }));
    await waitFor(() => { expect(top(panel)).toBe("Starting from Assembly Hall wedding…"); });
    await prices.settle(answer({ data: api.rules }));
    await waitFor(() => { expect(top(panel)).toBe("Saving version 1…"); });
    expect(panel.getByTestId("start-top").querySelector("[role='status']")).not.toBeNull();
    expect(panel.getByTestId("start-top").querySelector(".vv-activity-indicator")).not.toBeNull();
    const body = api.asked.find(({ method, url }) => method === "POST" && url.includes("/versions"))?.body;
    await save.settle(api.keepVersion(body));
    expect(await panel.findByText(SAVED)).toBeDefined();
    expect(top(panel)).toBe("");
    // Heard once: not as a press of Save is told of as well.
    expect(panel.queryByText("Version 1 is saved.")).toBeNull();
  });

  it("shows beside the question what the client reads at a glance, with the page itself to look at first", async () => {
    land();
    const panel = await panelOf();
    const glance = within(await panel.findByTestId("send-glance"));
    expect(glance.getAllByRole("term").map((term) => [term.textContent, term.nextElementSibling?.textContent])).toEqual([
      ["Room", "Assembly Hall"], ["Date", "Saturday 14 November 2026"], ["Guests", "120"], ["Comes to", "£10,200"],
    ]);
    const look = glance.getByRole("link", { name: /See what they will read/u });
    expect(look.getAttribute("href")).toBe(`/proposal-preview/${GALA}`);
    expect(look.getAttribute("target")).toBe("_blank");
    expect(panel.getByTestId("email-question").contains(look)).toBe(true);
  });

  it("says of what is not recorded that it is not", async () => {
    api.facts = { ...FACTS, guestCount: null, eventDate: null };
    api.templates = [template({ lines: [] })];
    land();
    const panel = await panelOf();
    const glance = within(await panel.findByTestId("send-glance"));
    expect(glance.getAllByRole("definition").map((one) => one.textContent)).toEqual(["Assembly Hall", "Not recorded", "Not recorded", "No quote in it"]);
  });

  it("offers a link where the client has no address, with the same at a glance", async () => {
    api.sending = { to: null, refusal: { code: "NO_ADDRESS", error: "There is no email address for this client, so the proposal cannot be emailed. Add one to their deal or their enquiry." } };
    const onOpenDeal = vi.fn();
    land({}, onOpenDeal);
    const panel = await panelOf();
    expect((await panel.findByTestId("email-refusal")).textContent).toContain("There is no email address for this client");
    expect(panel.getByRole("button", { name: "Make the link" })).toBeDefined();
    expect(panel.getByTestId("send-glance")).toBeDefined();
    press(panel, "Open the deal to add it");
    expect(onOpenDeal).toHaveBeenCalledExactlyOnceWith(DEAL);
  });

  it("is chosen before one that fits the event less closely", async () => {
    api.templates = [template({ name: "Any room, any occasion", spaceId: null, roomName: null, occasion: null }), template(), template({ name: "Any wedding", spaceId: null, roomName: null })];
    land();
    const panel = await panelOf();
    expect(await panel.findByText(SAVED)).toBeDefined();
  });
});

describe("it starts only a proposal that nobody has begun", () => {
  it("opens the one that the enquiry had already as it is, and says so", async () => {
    land({ made: false });
    const panel = await panelOf();
    await waitFor(() => { expect(top(panel)).toBe("This enquiry already has a proposal. Here it is."); });
    await nothingBegun(panel);
    expect(api.times("GET", "/proposal-templates")).toBe(0);
  });

  it("leaves one with a version alone", async () => {
    api.change(GALA, { currentVersion: 2 });
    land();
    const panel = await panelOf();
    await waitFor(() => { expect(top(panel)).toBe("This enquiry already has a proposal. Here it is."); });
    await settled(api);
    expect(api.times("GET", "/proposal-templates")).toBe(0);
    expect(saves()).toBe(0);
  });

  it("leaves one alone that has words of this person's kept for it", async () => {
    rememberDraft(CATHERINE.id, GALA, { composer: 900, start: 0, draft: { ...EMPTY_DRAFT, message: "Mine" }, begun: null });
    land();
    const panel = await panelOf();
    await waitFor(() => { expect(top(panel)).toBe("This enquiry already has a proposal. Here it is."); });
    await settled(api);
    expect(message(panel).value).toBe("Mine");
    expect(saves()).toBe(0);
    expect(api.times("GET", "/proposal-templates")).toBe(0);
  });

  it("leaves one alone that has a version of theirs that never saved", async () => {
    updateKept(CATHERINE.id, (kept) => ({ ...kept, [GALA]: [{ draft: { ...EMPTY_DRAFT, message: "Mine, not saved" }, composer: 900, why: null }] }));
    land();
    const panel = await panelOf();
    await waitFor(() => { expect(top(panel)).toBe("This enquiry already has a proposal. Here it is."); });
    await nothingBegun(panel);
    expect(api.times("GET", "/proposal-templates")).toBe(0);
  });

  it("starts nothing in a proposal opened from its address, by a reload, Back or a link", async () => {
    land(null);
    const panel = await panelOf();
    await nothingBegun(panel);
    expect(top(panel)).toBe("");
    expect(api.times("GET", "/proposal-templates")).toBe(0);
  });

  it("takes up that it was opened from its enquiry once", async () => {
    const { taken } = land();
    const panel = await panelOf();
    await panel.findByText(SAVED);
    expect(taken).toHaveBeenCalledOnce();
    expect(saves()).toBe(1);
  });

  it("starts itself once on a development build, which runs every effect of a new page twice", async () => {
    land({}, undefined, true);
    const panel = await panelOf();
    expect(await panel.findByText(SAVED)).toBeDefined();
    await settled(api);
    expect(saves()).toBe(1);
    expect(panel.getByTestId("email-question")).toBeDefined();
  });

  it("gives the keyboard to the proposal's name as it opens", async () => {
    land({ made: false });
    await panelOf();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Autumn gala" })); });
  });
});

describe("no one template fits it best", () => {
  it("opens the list on the three that do, says how many, and chooses none", async () => {
    api.templates = [
      template({ name: "Garden Room dinner", spaceId: GARDEN, roomName: "Garden Room", occasion: "dinner" }),
      template({ name: "Wedding, evening" }), template({ name: "Wedding, all day" }), template({ name: "Wedding, small" }),
    ];
    land();
    const panel = await panelOf();
    const offer = await panel.findByTestId("templates-offer");
    expect(offer.textContent).toBe("Three templates fit this event. Choose one.");
    await waitFor(() => { expect(document.activeElement).toBe(offer); });
    const list = within(panel.getByTestId("templates"));
    expect(list.getAllByRole("button", { name: /^Use /u }).map((button) => button.getAttribute("aria-label")).slice(0, 3))
      .toEqual(["Use Wedding, all day", "Use Wedding, evening", "Use Wedding, small"]);
    await nothingBegun(panel);
    // Chosen, it goes in as from the list, and is the person's to save.
    press(panel, "Use Wedding, small");
    await waitFor(() => { expect(message(panel).value).toBe("Thank you for thinking of the Assembly Hall."); });
    await settled(api);
    expect(saves()).toBe(0);
    expect(panel.queryByTestId("templates-offer")).toBeNull();
  });

  it("starts blank where none fits, with the keyboard in the message", async () => {
    api.templates = [template({ name: "Garden Room dinner", spaceId: GARDEN, roomName: "Garden Room", occasion: "dinner" })];
    land();
    const panel = await panelOf();
    await waitFor(() => { expect(inComposer(panel)).toBe("No template fits this event, so the proposal starts blank."); });
    await waitFor(() => { expect(document.activeElement).toBe(message(panel)); });
    await nothingBegun(panel);
    expect(panel.getByText("Write the first version below, then send it.")).toBeDefined();
  });

  it("starts blank where the venue has none", async () => {
    api.templates = [];
    land();
    const panel = await panelOf();
    await waitFor(() => { expect(inComposer(panel)).toBe("The venue has no templates yet, so the proposal starts blank."); });
    await waitFor(() => { expect(document.activeElement).toBe(message(panel)); });
    await nothingBegun(panel);
  });
});

describe("it saves by itself only what needed nobody", () => {
  it("waits at the first gap where a line needs its price", async () => {
    api.templates = [template({ lines: [...template().lines, TYPED] })];
    land();
    const panel = await panelOf();
    expect(await panel.findByText("Enter the price for Piper (line 3).")).toBeDefined();
    expect(inComposer(panel)).toBe("Version 1 is not saved yet: see to this, then press Save version 1.");
    await waitFor(() => { expect(document.activeElement).toBe(panel.getByRole("textbox", { name: /^Line 3 unit price/u })); });
    await settled(api);
    expect(saves()).toBe(0);
    expect(api.times("POST", "/quotes")).toBe(0);
    expect(panel.queryByTestId("email-question")).toBeNull();
    // Seen to, it is saved by the person's own press, and nothing opens over them.
    fireEvent.change(panel.getByRole("textbox", { name: /^Line 3 unit price/u }), { target: { value: "150" } });
    press(panel, "Save version 1");
    await waitFor(() => { expect(saves()).toBe(1); });
    await settled(api);
    expect(inComposer(panel)).toBe("");
    expect(panel.queryByTestId("email-question")).toBeNull();
  });

  it.each<[string, (api: StartedApi) => void, RegExp]>([
    ["a price has gone from the list", (one) => { one.rules = one.rules.filter(({ id }) => id !== DINNER_PRICE); }, /No longer on the price list: Wedding breakfast\./u],
    ["a line's number was raised to the least", (one) => { one.rules = one.rules.map((each) => each.id === DINNER_PRICE ? { ...each, minGuests: 150 } : each); }, /Wedding breakfast is for the minimum of 150 \(line 2\)\./u],
  ])("leaves it to be looked at where %s", async (_name, change, said) => {
    change(api);
    land();
    const panel = await panelOf();
    expect(await panel.findByText(said)).toBeDefined();
    await settled(api);
    expect(message(panel).value).not.toBe("");
    expect(saves()).toBe(0);
    expect(inComposer(panel)).toBe("Version 1 is not saved yet: see to this, then press Save version 1.");
  });

  it("saves what the venue's own list charges on that day, and says it beside the question to send", async () => {
    api.rules = api.rules.map((each) => each.id === HIRE ? { ...each, dayOfWeekModifiers: { saturday: 1.2 } } : each);
    land();
    const panel = await panelOf();
    expect(await panel.findByTestId("email-send")).toBeDefined();
    expect(beside(panel)).toBe("Started from Assembly Hall wedding and saved as version 1. Assembly Hall hire, Saturdays: 20% more, so £2,880. Nothing has gone to the client.");
    expect(api.saved[0]?.quote?.lineItems.map(({ unitAmountMinor }) => unitAmountMinor)).toEqual([288_000, 6_500]);
  });

  it("leaves a day's price to be looked at where something else is to be seen to as well", async () => {
    api.rules = api.rules.map((each) => each.id === HIRE ? { ...each, dayOfWeekModifiers: { saturday: 1.2 } } : { ...each, minGuests: 150 });
    land();
    const panel = await panelOf();
    expect(await panel.findByText(/Assembly Hall hire, Saturdays: 20% more, so £2,880\./u)).toBeDefined();
    await settled(api);
    expect(saves()).toBe(0);
  });

  const YOURS = "Version 1 is not saved yet. ";
  const LOOK = "Look it through, then press Save version 1.";
  it.each<[string, (one: StartedApi) => void, string]>([
    ["the client is booked for another room and day", (one) => { one.beside = { booked: [{ spaceId: GARDEN, roomName: "Garden Room", day: "2026-11-21" }] }; },
      `${YOURS}In the Diary this client is booked for the Garden Room on Saturday 21 November 2026. This version is for the Assembly Hall on Saturday 14 November 2026. ${LOOK}`],
    ["its day has passed", (one) => { one.facts = { ...FACTS, eventDate: "2026-03-07" }; }, `${YOURS}The day it is for, Saturday 7 March 2026, has passed. ${LOOK}`],
  ])("puts the template in and leaves the saving where %s", async (_name, change, words) => {
    change(api);
    land();
    const panel = await panelOf();
    await waitFor(() => { expect(inComposer(panel)).toBe(words); });
    await settled(api);
    expect(message(panel).value).toBe("Thank you for thinking of the Assembly Hall.");
    expect(saves()).toBe(0);
    expect(api.times("POST", "/quotes")).toBe(0);
    expect(panel.queryByTestId("email-question")).toBeNull();
    // It is theirs to save all the same.
    press(panel, "Save version 1");
    await waitFor(() => { expect(saves()).toBe(1); });
  });

  it("says both where the client is booked for another day and a line wants something as well", async () => {
    api.beside = { booked: [{ spaceId: HALL, roomName: "Assembly Hall", day: "2026-11-21" }] };
    api.templates = [template({ lines: [...template().lines, TYPED] })];
    land();
    const panel = await panelOf();
    expect(await panel.findByText("Enter the price for Piper (line 3).")).toBeDefined();
    expect(inComposer(panel)).toBe(`${YOURS}In the Diary this client is booked for the Assembly Hall on Saturday 21 November 2026. This version is for the Assembly Hall on Saturday 14 November 2026. See to what is said here, then press Save version 1.`);
  });

  it("saves for a client who is booked for that very room and day, beside another room of theirs", async () => {
    api.beside = { booked: [{ spaceId: GARDEN, roomName: "Garden Room", day: "2026-11-14" }, { spaceId: HALL, roomName: "Assembly Hall", day: "2026-11-14" }] };
    land();
    const panel = await panelOf();
    expect(await panel.findByText(SAVED)).toBeDefined();
  });

  it("says beside the question that somebody else is written to than the one who asked", async () => {
    api.beside = { askedBy: "Angus Baird" };
    land();
    const panel = await panelOf();
    expect(await panel.findByTestId("email-send")).toBeDefined();
    expect(beside(panel)).toBe("Started from Assembly Hall wedding and saved as version 1. The enquiry is from Angus Baird, and the proposal is addressed to Fiona Baird. Nothing has gone to the client.");
  });

  it.each<[string, (one: StartedApi) => void, string]>([
    ["a gap is left in the message", (one) => { one.templates = [template({ message: "Dear friends, doors open at [TIME]." })]; }, "The message still has something to fill in: [TIME]."],
    ["everything it charges is at nothing on the list", (one) => { one.rules = one.rules.map((each) => ({ ...each, amount: "0.00" })); }, "Its lines are all £0 on the price list."],
    ["there is no date yet, and some dates have a price of their own", (one) => {
      one.facts = { ...FACTS, eventDate: null };
      one.change(GALA, { eventDate: null });
      one.rules = [...one.rules, rule({ id: "00000000-0000-4000-8000-0000000000c9", spaceId: HALL, name: "Summer hire", amount: "3600.00", validFrom: "2027-06-01", validTo: "2027-08-31" })];
    }, "On some dates Summer hire takes the place of Assembly Hall hire, and the event has no date yet."],
  ])("does not save by itself where %s", async (_name, change, words) => {
    change(api);
    land();
    const panel = await panelOf();
    expect(await panel.findByText(new RegExp(words.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "u"))).toBeDefined();
    await settled(api);
    expect(saves()).toBe(0);
  });

  it("saves an event without a date where no price of its lines depends on one", async () => {
    api.facts = { ...FACTS, eventDate: null };
    api.change(GALA, { eventDate: null });
    api.rules = [...api.rules, rule({ id: "00000000-0000-4000-8000-0000000000c9", spaceId: GARDEN, name: "Garden Room, summer", amount: "900.00", validFrom: "2027-06-01", validTo: "2027-08-31" })];
    land();
    const panel = await panelOf();
    expect(await panel.findByText(SAVED)).toBeDefined();
  });

  it("does not save a certainty that the venue cannot show a client", async () => {
    api.rules = api.rules.map((each) => each.id === HIRE ? rule({ ...each, name: "Certified safe hire" }) : each);
    land();
    const panel = await panelOf();
    await waitFor(() => { expect(inComposer(panel)).toBe("Version 1 is not saved yet. Quote line 1 says \"certified safe\", a certainty the venue cannot show a client. Reword it and save again."); });
    await settled(api);
    expect(saves()).toBe(0);
    expect(api.times("POST", "/quotes")).toBe(0);
  });

  it("does not save what could not be checked against the event", async () => {
    api.instead = { next: failing };
    land();
    const panel = await panelOf();
    await waitFor(() => { expect(inComposer(panel)).toBe("Version 1 is not saved yet. Look it through, then press Save version 1."); });
    await settled(api);
    expect(message(panel).value).not.toBe("");
    expect(saves()).toBe(0);
  });
});

describe("an answer that does not come", () => {
  it.each<[StartCall, string]>([
    ["templates", "The templates could not be read, so none was put in. Nothing has been saved."],
    ["event", "The event's details could not be read, so no template was put in. Nothing has been saved."],
    ["prices", "The price list could not be read, so Assembly Hall wedding was not put in. Nothing has been saved."],
  ])("is said of the %s, and another try goes on from there", async (call, words) => {
    api.instead = { [call]: failing };
    land();
    const panel = await panelOf();
    expect(await panel.findByText(words)).toBeDefined();
    await nothingBegun(panel);
    api.instead = {};
    press(panel, "Try again");
    // The button goes with what it answers; the keyboard is still where the next words come.
    expect(document.activeElement).toBe(panel.getByTestId("start-top"));
    expect(await panel.findByText(SAVED)).toBeDefined();
    expect(saves()).toBe(1);
  });

  it("keeps the words where the first version did not save, with the keyboard at Save", async () => {
    api.instead = { save: () => answer({ error: "Not now", code: "VALIDATION" }, 400) };
    land();
    const panel = await panelOf();
    expect(await panel.findByText("Started from Assembly Hall wedding, but version 1 did not save. Nothing has gone to the client.")).toBeDefined();
    expect(panel.getByTestId("composer-error").textContent).toBe("The version did not save. Your changes are still here.");
    expect(message(panel).value).toBe("Thank you for thinking of the Assembly Hall.");
    await waitFor(() => { expect(document.activeElement).toBe(panel.getByTestId("composer-save")); });
    expect(panel.queryByTestId("email-question")).toBeNull();
    api.instead = {};
    press(panel, "Save version 1");
    await waitFor(() => { expect(api.saved).toHaveLength(1); });
    await settled(api);
    expect(top(panel)).toBe("");
  });

  it("says that nobody can tell where the save's answer was lost and the version cannot be looked for", async () => {
    api.instead = { save: () => {
      api.unreadable = true;
      return Promise.reject(new TypeError("Failed to fetch"));
    } };
    land();
    const panel = await panelOf();
    expect(await panel.findByText("Started from Assembly Hall wedding, but we could not confirm whether version 1 saved. Nothing has gone to the client.")).toBeDefined();
    expect(panel.getByTestId("composer-error").textContent).toMatch(/^We could not confirm whether the version saved/u);
    expect(message(panel).value).toBe("Thank you for thinking of the Assembly Hall.");
  });

  it("finds the version whose answer was lost, and goes on to the question", async () => {
    api.instead = { save: () => {
      const body = api.asked.at(-1)?.body;
      api.instead = {};
      api.keepVersion(body);
      return Promise.reject(new TypeError("Failed to fetch"));
    } };
    land();
    const panel = await panelOf();
    expect(await panel.findByTestId("email-question")).toBeDefined();
    expect(beside(panel)).toBe(SAVED);
    expect(api.saved).toHaveLength(1);
  });
});

describe("it is never quicker than the person", () => {
  it("puts nothing in once they have begun to write", async () => {
    const templates = later();
    api.instead = { templates: templates.answers };
    land();
    const panel = await panelOf();
    await waitFor(() => { expect(top(panel)).not.toBe(""); });
    fireEvent.change(message(panel), { target: { value: "Dear Fiona" } });
    await waitFor(() => { expect(inComposer(panel)).toBe("You began to write, so no template was put in. Start from a template, above, does it."); });
    await templates.settle(answer({ data: api.templates }));
    await settled(api);
    expect(message(panel).value).toBe("Dear Fiona");
    expect(saves()).toBe(0);
    expect(top(panel)).toBe("");
  });

  it("puts nothing in under a keyboard that is in a field, though nothing is typed yet", async () => {
    const prices = later();
    api.instead = { prices: prices.answers };
    land();
    const panel = await panelOf();
    await waitFor(() => { expect(top(panel)).toBe("Starting from Assembly Hall wedding…"); });
    act(() => { message(panel).focus(); });
    await prices.settle(answer({ data: api.rules }));
    await nothingBegun(panel);
    expect(document.activeElement).toBe(message(panel));
    expect(inComposer(panel)).toBe("You began to write, so no template was put in. Start from a template, above, does it.");
  });

  it("leaves the choice to them once they open the templates themselves", async () => {
    const prices = later();
    api.instead = { prices: prices.answers };
    land();
    const panel = await panelOf();
    await waitFor(() => { expect(top(panel)).toBe("Starting from Assembly Hall wedding…"); });
    press(panel, "Start from a template");
    await prices.settle(answer({ data: api.rules }));
    await nothingBegun(panel);
    expect(panel.getByTestId("templates")).toBeDefined();
    expect(top(panel)).toBe("");
  });

  it("goes no further once they open another proposal, and says so when they are back", async () => {
    const templates = later();
    api.instead = { templates: templates.answers };
    land();
    const panel = await panelOf();
    await waitFor(() => { expect(top(panel)).toBe("Looking for the template that fits this event…"); });
    fireEvent.click(screen.getByTestId(`proposal-row-${DINNER}`));
    await panelOf("Winter dinner");
    await templates.settle(answer({ data: api.templates }));
    await settled(api);
    expect(saves()).toBe(0);
    api.instead = {};
    fireEvent.click(screen.getByTestId(`proposal-row-${GALA}`));
    const back = await panelOf();
    expect(top(back)).toBe("You went elsewhere before a template was put in, so nothing has been written yet. Start from a template, below, does it.");
    await nothingBegun(back);
  });

  it("opens no question over somebody who left while it was saving, and says on their return what was saved", async () => {
    const save = later();
    api.instead = { save: save.answers };
    land();
    const panel = await panelOf();
    await waitFor(() => { expect(top(panel)).toBe("Saving version 1…"); });
    const body = api.asked.find(({ method, url }) => method === "POST" && url.includes("/versions"))?.body;
    fireEvent.click(screen.getByTestId(`proposal-row-${DINNER}`));
    const other = await panelOf("Winter dinner");
    await save.settle(api.keepVersion(body));
    await settled(api);
    expect(other.queryByTestId("email-question")).toBeNull();
    fireEvent.click(screen.getByTestId(`proposal-row-${GALA}`));
    const back = await panelOf();
    expect(await back.findByText(SAVED)).toBeDefined();
    await settled(api);
    expect(back.queryByTestId("email-question")).toBeNull();
    expect(back.getByRole("button", { name: "Send to the client…" })).toBeDefined();
  });

  it("opens no question under a keyboard that is in a field", async () => {
    const save = later();
    api.instead = { save: save.answers };
    land();
    const panel = await panelOf();
    await waitFor(() => { expect(top(panel)).toBe("Saving version 1…"); });
    const body = api.asked.find(({ method, url }) => method === "POST" && url.includes("/versions"))?.body;
    press(panel, "Rename…");
    await waitFor(() => { expect(document.activeElement).toBe(panel.getByTestId("rename-input")); });
    await save.settle(api.keepVersion(body));
    expect(await panel.findByText(SAVED)).toBeDefined();
    await settled(api);
    expect(panel.queryByTestId("email-question")).toBeNull();
    expect(document.activeElement).toBe(panel.getByTestId("rename-input"));
  });

  it("opens the question once: put away, it stays away", async () => {
    land();
    const panel = await panelOf();
    await panel.findByTestId("email-send");
    press(panel, "Not yet");
    await settled(api);
    expect(panel.queryByTestId("email-question")).toBeNull();
    expect(beside(panel)).toBe(SAVED);
    fireEvent.click(screen.getByTestId(`proposal-row-${DINNER}`));
    await panelOf("Winter dinner");
    fireEvent.click(screen.getByTestId(`proposal-row-${GALA}`));
    const back = await panelOf();
    await settled(api);
    expect(back.queryByTestId("email-question")).toBeNull();
    // Said already, it is not said again.
    expect(beside(back)).toBe("");
  });
});
