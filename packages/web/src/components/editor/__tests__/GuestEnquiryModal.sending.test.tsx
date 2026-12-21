import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { GUEST_ENQUIRY_LIMITS, GuestEnquirySchema, TRADES_HALL_PUBLIC_PROFILE, type PlanViewLink } from "@omnitwin/types";
import type { VenueDetail } from "../../../api/spaces.js";

// What a guest sends to the venue and what they are told of it: the count is
// the one they typed, the sent screen is what was sent, the next person in the
// tab is shown nothing of an enquiry that has arrived, a refusal is said in the
// form's own words, an arrival is not contradicted by a later refusal, the
// keyboard stays where it is while the enquiry is on its way, and a Send with no
// answer is never repeated without saying that the first may have arrived.

const mocks = vi.hoisted(() => ({ getVenue: vi.fn(), submit: vi.fn(), createLink: vi.fn(), listLinks: vi.fn(), stopLink: vi.fn(), flush: vi.fn() }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.getVenue }));
vi.mock("../../../api/configurations.js", () => ({ submitGuestEnquiry: mocks.submit, patchConfigMetadata: vi.fn() }));
vi.mock("../../../api/plan-view.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/plan-view.js")>()),
  createPlanViewLink: mocks.createLink,
  listPlanViewLinks: mocks.listLinks,
  stopPlanViewLink: mocks.stopLink,
}));
vi.mock("../EditorBridge.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../EditorBridge.js")>()),
  flushAutoSave: mocks.flush,
}));

const { GuestEnquiryModal } = await import("../GuestEnquiryModal.js");
const theClient = await vi.importActual<typeof import("../../../api/configurations.js")>("../../../api/configurations.js");
import { ApiError } from "../../../api/client.js";
import { pressEnterIn } from "../../../test/implicit-submit.js";
import { resetTradesHallVenueReads } from "../../../hooks/use-trades-hall-venue.js";
import { resetEventKindQuestionForTesting, useEventKindQuestion, type EventKindAnswer } from "../../../lib/event-kind-record.js";
import { CATALOGUE_ITEMS } from "../../../lib/catalogue.js";
import type { PlacedItem } from "../../../lib/placement.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { usePlacementStore } from "../../../stores/placement-store.js";

const rooms: VenueDetail = {
  id: "venue-sending", name: "Sending Rooms", slug: "sending-rooms", address: "1 Example Street",
  logoUrl: null, brandColour: null, spaces: [],
};
const PLAN = "cfg-sending";
const SEND = "Send to Events Team";
const MAY_HAVE_ARRIVED = /We have not heard back, so your layout may or may not have arrived\./u;
const UNANSWERED = "We have not heard back, so your layout may or may not have arrived. Nothing you typed is lost. "
  + "Check your connection and send it again, and the team may then get it twice. Or ring the venue.";

// ---------------------------------------------------------------------------
// The enquiry route's own answers (packages/api src/routes/public-enquiries.ts,
// and its hourly limit in src/index.ts, whose body the error normaliser passes
// on as { error, code }), made into errors by the app's own client, as the form
// meets them in a browser.
// ---------------------------------------------------------------------------

const API = resolve(import.meta.dirname, "../../../../../api/src");
/** What the route says, read from its source, so a change there shows here. */
const ROUTE_SAYS = {
  configuration: '{ error: "Configuration not found", code: "NOT_FOUND" }',
  venue: '{ error: "Venue not found", code: "NOT_FOUND" }',
  validation: '{ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues }',
} as const;
/** A body the route refuses for its event date, as the schema it parses with reads it. */
function validationBody(fields: Record<string, unknown>): unknown {
  const parsed = GuestEnquirySchema.safeParse({ configurationId: "8f14e45f-ceea-4e67-a1f2-5c3b8a9d0e11", email: "guest@example.test", ...fields });
  if (parsed.success) throw new Error("the route would take this");
  return JSON.parse(JSON.stringify({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues })) as unknown;
}
const BODIES = {
  limit: { error: "Too many requests — please slow down.", code: "RATE_LIMITED" },
  configuration: { error: "Configuration not found", code: "NOT_FOUND" },
  venue: { error: "Venue not found", code: "NOT_FOUND" },
  eventDate: validationBody({ eventDate: "2027-02-30" }),
  nameAndDate: validationBody({ name: "n".repeat(GUEST_ENQUIRY_LIMITS.nameLength + 1), eventDate: "2027-02-30" }),
  noField: validationBody({ venueSlug: "trades-hall-glasgow" }),
  // Fastify's own answer to a body it cannot read, through the normaliser: a 400 that names no field.
  unreadable: { error: "Body is not valid JSON but content-type is set to 'application/json'", code: "VALIDATION_ERROR" },
} as const;

/** The error the app's own client makes of one of the route's answers. */
async function answered(status: number, body: unknown): Promise<unknown> {
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }))));
  try {
    await theClient.submitGuestEnquiry({ configurationId: PLAN, email: "guest@example.test" });
  } catch (error) {
    return error;
  } finally {
    vi.unstubAllGlobals();
  }
  throw new Error("the client took a refusal for an answer");
}
const LIMITED = await answered(429, BODIES.limit);
const LIMIT_WORDS = "Enquiries from one internet connection are limited each hour, and this connection has reached the limit. "
  + "Nothing you typed is lost. You can send it again when the limit clears, at most an hour from now, or ring the venue.";
const LIMITED_NOW = `Your layout was not sent. ${LIMIT_WORDS}`;
const REFUSED_BEFORE = `The layout you sent before did not reach the venue. ${LIMIT_WORDS}`;

/** One Send, answered when the case says so. */
interface HeldSend {
  readonly arrive: () => Promise<void>;
  readonly fail: (reason: unknown) => Promise<void>;
}
let heldSends: HeldSend[] = [];

function tables(count: number): PlacedItem[] {
  const round = CATALOGUE_ITEMS.find((item) => item.category === "table" && item.tableShape === "round");
  if (round === undefined) throw new Error("No round table in the catalogue");
  return Array.from({ length: count }, (_unused, index) => ({
    id: `round-${String(index)}`, catalogueItemId: round.id, x: 0, y: 0, z: 0, rotationY: 0,
    clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, groupId: null,
  }));
}
const roundName = (): string => CATALOGUE_ITEMS.find((item) => item.category === "table" && item.tableShape === "round")?.name ?? "";

beforeEach(() => {
  sessionStorage.clear();
  resetEventKindQuestionForTesting();
  resetTradesHallVenueReads();
  heldSends = [];
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.getVenue.mockResolvedValue(rooms);
  mocks.listLinks.mockResolvedValue([]);
  mocks.flush.mockResolvedValue(true);
  mocks.submit.mockImplementation(() => new Promise((resolve, reject) => {
    heldSends.push({
      arrive: () => act(async () => { resolve({ enquiryId: "e", message: "" }); await Promise.resolve(); }),
      fail: (reason) => act(async () => { reject(reason as Error); await Promise.resolve(); }),
    });
  }));
  usePlacementStore.setState({ placedItems: tables(12) });
  useEditorStore.setState({ configId: PLAN, venueId: rooms.id, isPublicPreview: true });
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  usePlacementStore.setState({ placedItems: [] });
  useEditorStore.getState().reset();
  resetEventKindQuestionForTesting();
});

interface Opened { readonly onClose: ReturnType<typeof vi.fn>; readonly onSubmitted: ReturnType<typeof vi.fn>; readonly putAway: () => void }

async function open(configId = PLAN): Promise<Opened> {
  const onClose = vi.fn();
  const onSubmitted = vi.fn();
  const { unmount } = render(<GuestEnquiryModal configId={configId} onClose={onClose} onSubmitted={onSubmitted} />);
  await screen.findByText("Your details are shared only with the Sending Rooms events team.");
  return { onClose, onSubmitted, putAway: unmount };
}
async function openTradesHall(): Promise<void> {
  mocks.getVenue.mockResolvedValue({ ...rooms, id: "venue-trades-hall", name: "Trades Hall", slug: TRADES_HALL_PUBLIC_PROFILE.dbSlug });
  useEditorStore.setState({ venueId: "venue-trades-hall" });
  render(<GuestEnquiryModal configId={PLAN} onClose={vi.fn()} />);
  await screen.findByText("Your details are shared only with the Trades Hall of Glasgow events team.");
}
const email = (): HTMLInputElement => screen.getByLabelText<HTMLInputElement>(/^Email/u);
const guests = (): HTMLInputElement => screen.getByLabelText<HTMLInputElement>("Guest count");
const eventType = (): HTMLSelectElement => screen.getByLabelText<HTMLSelectElement>("Event type");
/** Send, whatever it is called at the moment. */
function sendButton(): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>("[role=dialog] button[type=submit]");
  if (button === null) throw new Error("There is no Send");
  return button;
}
const type = (field: HTMLElement, value: string): void => { fireEvent.change(field, { target: { value } }); };
/** Send pressed as a browser presses it with a pointer: the button takes the focus, then the click. */
function pressSend(name = SEND): void {
  const button = screen.getByRole("button", { name });
  act(() => { button.focus(); });
  fireEvent.click(button);
}
function nthSend(index: number): HeldSend {
  const send = heldSends[index];
  if (send === undefined) throw new Error(`There has been no Send number ${String(index + 1)}`);
  return send;
}
const posted = (): Record<string, unknown> => mocks.submit.mock.calls.at(-1)?.[0] as Record<string, unknown>;
/** What this tab keeps of the plan's Sends. */
const record = (configId = PLAN): string | null => sessionStorage.getItem(`venviewer.enquiry-sends.${configId}`);
/** Everything this tab keeps, key by key. */
const keptInTheTab = (): string => Array.from({ length: sessionStorage.length }, (_unused, index) => sessionStorage.key(index) ?? "")
  .map((key) => `${key}=${sessionStorage.getItem(key) ?? ""}`).join("\n");
/** How many of the plan's Sends this tab keeps as unanswered. */
function unansweredInRecord(): number {
  const kept: unknown = JSON.parse(record() ?? "{}");
  return typeof kept === "object" && kept !== null && "unanswered" in kept && typeof kept.unanswered === "number" ? kept.unanswered : 0;
}
/** The words a screen reader gives for an element's description. */
function describedAs(element: Element): string {
  return (element.getAttribute("aria-describedby") ?? "").split(" ").filter((id) => id !== "")
    .map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
}
/** Time passes for the form's own clock only. The form has stopped waiting by 40 s. */
function holdTheClock(): void { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); }
function pass(ms: number): void { act(() => { vi.advanceTimersByTime(ms); }); }
const LONG_ENOUGH = 40_000;
/** The API's own limit on a request that says nothing (its socket's idle time), read from its source. */
const API_SOCKET_LIMIT_MS = Number((/const SOCKET_IDLE_TIMEOUT_MS = ([\d_]+);/u.exec(readFileSync(resolve(API, "index.ts"), "utf8"))?.[1] ?? "").replaceAll("_", ""));

describe("the guest count reaches the venue as it was typed", () => {
  it.each(["1e2", "100.5", "about 100", "12 guests", "1,200", "-5", "1 000"])("holds %s beside the field, and sends nothing", async (typed) => {
    await open();
    type(email(), "guest@example.test");
    type(guests(), typed);
    pressSend();
    expect(mocks.submit).not.toHaveBeenCalled();
    const said = screen.getByText("Enter a whole number, such as 120.");
    expect(said.previousElementSibling, "beside the field").toBe(guests());
    expect(guests().value, "what was typed is kept").toBe(typed);
    expect(guests().getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement, "focus after Send").toBe(guests());
    expect(describedAs(guests()), "focus on the field reads it").toBe("Enter a whole number, such as 120.");
    expect(screen.queryByRole("alert"), "and so it is not an alert as well").toBeNull();
  });

  it("says it as an alert when Send was pressed from the field itself, where focus does not move", async () => {
    await open();
    type(email(), "guest@example.test");
    type(guests(), "about 120");
    pressEnterIn(guests());
    expect(screen.getByRole("alert").textContent).toBe("Enter a whole number, such as 120.");
    expect(document.activeElement).toBe(guests());
  });

  // On a laptop's short window the field sits at the foot of what scrolls,
  // with its sentence below it, out of sight.
  it("brings the sentence under the field into view", async () => {
    await open();
    type(email(), "guest@example.test");
    type(guests(), "about 120");
    const scrolled = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
    try {
      pressSend();
      expect(scrolled.mock.contexts).toContain(screen.getByText("Enter a whole number, such as 120."));
    } finally {
      scrolled.mockRestore();
    }
  });

  it.each([["120", 120], ["0012", 12], [" 80 ", 80], ["0", 0], [String(GUEST_ENQUIRY_LIMITS.guestCount), GUEST_ENQUIRY_LIMITS.guestCount]])("sends %s as %i", async (typed, count) => {
    await open();
    type(email(), "guest@example.test");
    type(guests(), typed);
    pressSend();
    expect(posted()["guestCount"]).toBe(count);
  });

  it("sends no count where none was typed", async () => {
    await open();
    type(email(), "guest@example.test");
    pressSend();
    expect(posted()["guestCount"]).toBeUndefined();
  });

  it("says when a count is over what the venue's enquiries take, and follows the guest's correction until it can be sent", async () => {
    await open();
    type(email(), "guest@example.test");
    type(guests(), String(GUEST_ENQUIRY_LIMITS.guestCount + 1));
    pressSend();
    expect(describedAs(guests())).toBe("Enter a number up to 10,000.");
    type(guests(), "1e2");
    expect(screen.queryByRole("alert"), "no alert at each key").toBeNull();
    expect(screen.getByText("Enter a whole number, such as 120.")).toBeTruthy();
    type(guests(), "100");
    expect(screen.queryByText(/^Enter a /u)).toBeNull();
    expect(guests().getAttribute("aria-invalid")).toBe("false");
    pressSend();
    expect(posted()["guestCount"]).toBe(100);
  });
});

describe("the sent screen says what was sent", () => {
  it("names the address that was sent, whatever the field holds by then", async () => {
    await open();
    type(email(), " guest@example.test ");
    pressSend();
    type(email(), "someone.else@example.test");
    await nthSend(0).arrive();
    expect(posted()["email"]).toBe("guest@example.test");
    expect(screen.getByText("guest@example.test")).toBeTruthy();
    expect(screen.getAllByRole("status").some((region) => region.textContent === "Layout sent. Sending Rooms will reply to guest@example.test.")).toBe(true);
    expect(document.body.textContent).not.toContain("someone.else@example.test");
  });

  it("describes the layout that was sent, not what stands in the room by the time the answer comes", async () => {
    await open();
    expect(screen.getByText(`12x ${roundName()}`)).toBeTruthy();
    type(email(), "guest@example.test");
    pressSend();
    act(() => { usePlacementStore.setState({ placedItems: tables(3) }); });
    await nthSend(0).arrive();
    expect(screen.getByText(`12x ${roundName()}`)).toBeTruthy();
    expect(screen.queryByText(`3x ${roundName()}`)).toBeNull();
  });

  // The enquiry keeps no copy of the layout: the venue's team opens the plan
  // itself, as last saved (EnquiryPanel's "Open their layout"), and a guest's
  // plan can be changed until the venue takes it into review. So a change made
  // afterwards reaches them without a word, and sending again would make a
  // second enquiry. The thank-you says so, and how to tell them of a change.
  it("says that the team opens the layout as last saved, and how to tell them of a change", async () => {
    await open();
    type(email(), "guest@example.test");
    pressSend();
    await nthSend(0).arrive();
    expect(screen.getByTestId("enquiry-changes").textContent)
      .toBe("The team opens your layout as last saved, so changes you make later reach them too, until it is with them for review. If you change something, mention it when they reply.");
    expect(document.body.textContent).not.toMatch(/send it again/iu);
  });

  it("gives the venue's number there too, where the venue publishes one", async () => {
    await openTradesHall();
    type(email(), "guest@example.test");
    pressSend();
    await nthSend(0).arrive();
    expect(screen.getByTestId("enquiry-changes").textContent)
      .toBe("The team opens your layout as last saved, so changes you make later reach them too, until it is with them for review. If you change something, mention it when they reply, or ring the venue on +44 141 552 2418.");
    expect(within(screen.getByTestId("enquiry-changes")).getByRole("link", { name: "+44 141 552 2418" }).getAttribute("href")).toBe("tel:+441415522418");
  });

  // A status put into the page already holding its words is not reliably read
  // out: the thank-you's is there, empty, from the moment the form opens.
  it("has the thank-you's status in the page, empty, before the answer comes, and gives it the words when it does", async () => {
    await open();
    const region = screen.getByTestId("enquiry-sent-status");
    expect([region.getAttribute("role"), region.getAttribute("aria-live"), region.textContent]).toEqual(["status", "polite", ""]);
    type(email(), "guest@example.test");
    pressSend();
    expect(screen.getByTestId("enquiry-sent-status")).toBe(region);
    await nthSend(0).arrive();
    expect(screen.getByRole("heading", { name: "Layout sent" })).toBeTruthy();
    expect(screen.getByTestId("enquiry-sent-status"), "the same region, not a new one").toBe(region);
    expect(region.textContent).toBe("Layout sent. Sending Rooms will reply to guest@example.test.");
  });
});

// While the enquiry is on its way nothing is switched off (T-950): a switched-off
// control that has the keyboard drops it to the page, and a focus trap that counts
// the inputs of a switched-off fieldset swallows Tab. Everything is held instead.
// happy-dom does not drop focus from a control as it is switched off, as a browser
// does: what tells this from the code before here is aria-disabled present and
// disabled absent. The browser's own focus is read by the lab's journey.
describe("the keyboard stays where it is while the enquiry is on its way", () => {
  it("holds Send without switching it off: busy, taking no press, keeping its name and the keyboard", async () => {
    await open();
    type(email(), "guest@example.test");
    pressSend();
    const send = sendButton();
    expect(send.disabled, "not switched off").toBe(false);
    expect([send.getAttribute("aria-disabled"), send.getAttribute("aria-busy")]).toEqual(["true", "true"]);
    expect(screen.getByRole("button", { name: SEND }), "it keeps the name it was pressed by").toBe(send);
    expect(send.textContent).toBe("Sending your layout…");
    expect(document.activeElement).toBe(send);
    expect(screen.getAllByRole("status").filter((region) => region.textContent === "Sending your layout…"), "the work is said once, beside it").toHaveLength(1);
    // A second press, a submit, and Enter in a held field send nothing more.
    fireEvent.click(send);
    fireEvent.submit(screen.getByTestId("guest-enquiry-form"));
    pressEnterIn(email());
    expect(mocks.submit).toHaveBeenCalledTimes(1);
    expect(document.activeElement, "Enter leaves the keyboard in the field").toBe(email());
  });

  it("holds every field read-only, switching none of them off, and frees them when the Send is refused", async () => {
    await open();
    type(email(), "guest@example.test");
    const fields = (): HTMLElement[] => [email(), screen.getByLabelText("Your name"), screen.getByLabelText(/^Phone/u), screen.getByLabelText("Event date"), guests(), screen.getByLabelText("Anything else?")];
    expect(fields().map((field) => field.hasAttribute("readonly"))).toEqual(Array(6).fill(false));
    pressSend();
    expect(document.querySelectorAll("[role=dialog] [disabled]"), "nothing switched off").toHaveLength(0);
    expect(fields().map((field) => field.hasAttribute("readonly"))).toEqual(Array(6).fill(true));
    expect(eventType().getAttribute("aria-disabled")).toBe("true");
    expect(email().value).toBe("guest@example.test");
    await nthSend(0).fail(LIMITED);
    expect(fields().map((field) => field.hasAttribute("readonly"))).toEqual(Array(6).fill(false));
    expect(eventType().hasAttribute("aria-disabled")).toBe(false);
    expect(email().value).toBe("guest@example.test");
  });

  it("holds the event type's list: a choice or a key while it is held changes nothing", async () => {
    await open();
    type(email(), "guest@example.test");
    type(eventType(), "wedding");
    pressSend();
    expect(eventType().getAttribute("aria-disabled"), "it says it takes no choice").toBe("true");
    type(eventType(), "ceremony");
    expect(eventType().value).toBe("wedding");
    act(() => { eventType().focus(); });
    expect(fireEvent.keyDown(eventType(), { key: "ArrowDown" }), "the key does nothing").toBe(false);
    expect(fireEvent.keyDown(eventType(), { key: "Tab" }), "Tab still moves on").toBe(true);
  });

  it("holds Close without switching it off, and says for how long", async () => {
    const { onClose } = await open();
    expect(screen.getByText("No account needed.")).toBeTruthy();
    type(email(), "guest@example.test");
    pressSend();
    const close = screen.getByRole<HTMLButtonElement>("button", { name: "Close", description: "Please wait, 35 seconds at most." });
    expect([close.disabled, close.getAttribute("aria-disabled")]).toEqual([false, "true"]);
    act(() => { close.focus(); });
    fireEvent.click(close);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(close);
  });

  it("lets Tab move round the form from Send while it is held", async () => {
    await open();
    type(email(), "guest@example.test");
    pressSend();
    await act(async () => { await new Promise((wake) => { requestAnimationFrame(() => { wake(null); }); }); });
    expect(document.activeElement).toBe(sendButton());
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement, "from the last control to the first, which is Close").toBe(screen.getByRole("button", { name: "Close" }));
  });

  // The press is let go in the same moment the answer comes, a moment before the
  // page shows it: a press in between meets what was last drawn, which is busy.
  it("lets no second press through in the moment between the answer and the page showing it", async () => {
    let refuse: (reason: unknown) => void = () => undefined;
    mocks.submit.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
    await open();
    type(email(), "guest@example.test");
    pressSend();
    const send = sendButton();
    expect(send.getAttribute("aria-busy")).toBe("true");
    // The refusal comes, the press is let go, and a press follows before the page has been drawn again.
    await act(async () => {
      refuse(LIMITED);
      await new Promise((wake) => { setTimeout(wake, 0); });
      fireEvent.click(send);
    });
    expect(mocks.submit).toHaveBeenCalledTimes(1);
  });
});

describe("the next person in the tab is shown nothing of an enquiry that has arrived", () => {
  it("removes the details an earlier build kept for every plan in the tab, and shows none of them", async () => {
    sessionStorage.setItem("venviewer.enquiry-contact", JSON.stringify({ email: "earlier.person@example.test", name: "Earlier Person", phone: "0141 496 0001" }));
    await open();
    expect(sessionStorage.getItem("venviewer.enquiry-contact")).toBeNull();
    expect(email().value).toBe("");
  });

  // On a shared screen the next person at this plan can be someone else. What
  // planner-qol E-08 asked for, that closing the form never loses what was
  // typed, holds until an answer says an enquiry from the plan has arrived;
  // from then nothing typed for it is kept (late answers: "a Send with no
  // answer", below).
  it("opens the next plan's form empty, and the same plan's too once its enquiry has gone", async () => {
    await open();
    type(email(), "first.person@example.test");
    type(screen.getByLabelText("Your name"), "First Person");
    type(screen.getByLabelText(/^Phone/u), "0141 496 0000");
    pressSend();
    await nthSend(0).arrive();
    cleanup();

    await open("cfg-next");
    expect([email().value, screen.getByLabelText<HTMLInputElement>("Your name").value, screen.getByLabelText<HTMLInputElement>(/^Phone/u).value]).toEqual(["", "", ""]);
    cleanup();

    await open();
    expect([email().value, screen.getByLabelText<HTMLInputElement>("Your name").value, screen.getByLabelText<HTMLInputElement>(/^Phone/u).value]).toEqual(["", "", ""]);
  });

  it("keeps nothing of a sent enquiry's sender in the tab", async () => {
    await open();
    type(email(), "first.person@example.test");
    type(screen.getByLabelText("Your name"), "First Person");
    type(screen.getByLabelText(/^Phone/u), "0141 496 0000");
    pressSend();
    await nthSend(0).arrive();
    const kept = Array.from({ length: sessionStorage.length }, (_unused, index) => sessionStorage.key(index) ?? "")
      .map((key) => `${key}=${sessionStorage.getItem(key) ?? ""}`).join("\n");
    expect(kept).not.toMatch(/first\.person|First Person|0141 496 0000/u);
  });

  it("keeps an unsent draft when the form is put away, as before", async () => {
    const { putAway } = await open();
    type(email(), "first.person@example.test");
    type(screen.getByLabelText("Your name"), "First Person");
    putAway();
    await open();
    expect([email().value, screen.getByLabelText<HTMLInputElement>("Your name").value]).toEqual(["first.person@example.test", "First Person"]);
  });
});

describe("the event type given already", () => {
  const answeredAs = (answer: EventKindAnswer | undefined, configId = PLAN): void => { act(() => { useEventKindQuestion.setState({ configId, known: true, answer }); }); };

  it.each([["wedding", "wedding"], ["corporate", "corporate"], ["other", ""], [null, ""], [undefined, ""]] as const)("opens with the planner's answer %s as \"%s\"", async (answer, shown) => {
    answeredAs(answer);
    await open();
    expect(eventType().value).toBe(shown);
    type(email(), "guest@example.test");
    pressSend();
    expect(posted()["eventType"]).toBe(shown === "" ? undefined : shown);
  });

  it("takes no other layout's answer", async () => {
    answeredAs("wedding", "cfg-another");
    await open();
    expect(eventType().value).toBe("");
  });

  it("gives way to what is chosen in the form, and keeps that choice", async () => {
    answeredAs("wedding");
    await open();
    type(eventType(), "ceremony");
    cleanup();
    answeredAs("corporate");
    await open();
    expect(eventType().value).toBe("ceremony");
    type(eventType(), "");
    cleanup();
    await open();
    expect(eventType().value, "left blank on purpose").toBe("");
  });

  it("follows a changed answer while nothing has been chosen in the form", async () => {
    answeredAs("wedding");
    const { putAway } = await open();
    putAway();
    answeredAs("corporate");
    await open();
    expect(eventType().value).toBe("corporate");
  });

  // The API reads how long a form was open to tell a script from a person
  // (useEnquiryTrap). Only what the guest typed before excuses a form from it.
  it("still times a form that the planner's answer alone filled in", async () => {
    answeredAs("wedding");
    await open();
    type(email(), "guest@example.test");
    pressSend();
    expect(typeof posted()["openMs"]).toBe("number");
  });
});

describe("the form can be put away by a control that is always there", () => {
  it("has a Close in the header, and starts in the email field all the same", async () => {
    const { onClose } = await open();
    expect(document.activeElement).toBe(email());
    const close = screen.getByRole("button", { name: "Close" });
    expect(screen.getByTestId("guest-enquiry-form").contains(close), "outside what scrolls").toBe(false);
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // On a phone the fields scroll. Send, and the words on who it emails, stay
  // in reach, and what the last Send came to is brought into view above them.
  it("keeps Send, and who it tells, outside what scrolls, with what the last Send came to just above them", async () => {
    await open();
    type(email(), "guest@example.test");
    holdTheClock();
    pressSend();
    pass(LONG_ENOUGH);
    const scrolls = (node: HTMLElement): boolean => {
      for (let up = node.parentElement; up !== null && up.getAttribute("role") !== "dialog"; up = up.parentElement) {
        if (up.style.overflowY === "auto") return true;
      }
      return false;
    };
    const send = screen.getByRole("button", { name: "Send it again" });
    const told = screen.getByText(/They get an email when you send\./u);
    const came = screen.getByRole("alert");
    expect([scrolls(send), scrolls(told), scrolls(came)]).toEqual([false, false, true]);
    expect(came.compareDocumentPosition(told) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(told.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("who is told is said before Send", () => {
  it("says that the team and the sender each get an email, above the button", async () => {
    await open();
    const words = screen.getByText(/They get an email when you send\./u);
    expect(words.textContent).toBe("Your details are shared only with the Sending Rooms events team. They get an email when you send. You get one too, to say it arrived, at most once a day.");
    expect(words.compareDocumentPosition(screen.getByRole("button", { name: SEND })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("a refusal is said in the form's own words, never the API's", () => {
  it("names the route's answers as its source gives them", () => {
    const route = readFileSync(resolve(API, "routes/public-enquiries.ts"), "utf8").replace(/\r\n/gu, "\n");
    const server = readFileSync(resolve(API, "index.ts"), "utf8").replace(/\r\n/gu, "\n");
    expect(route).toContain(ROUTE_SAYS.configuration);
    expect(route).toContain(ROUTE_SAYS.venue);
    expect(route).toContain(ROUTE_SAYS.validation);
    expect(route).toContain('config: { rateLimit: { max: 10, timeWindow: "1 hour" } }');
    expect(server).toContain(`error: "${BODIES.limit.error}",\n      code: "RATE_LIMITED",`);
  });

  it.each([
    ["the hourly limit", 429, BODIES.limit, LIMITED_NOW],
    ["a date the route cannot take", 400, BODIES.eventDate, "Your layout was not sent. The venue's system could not take the event date. Check it and send again."],
    ["a name and a date the route cannot take", 400, BODIES.nameAndDate, "Your layout was not sent. The venue's system could not take the name and the event date. Check them and send again."],
    ["a plan the route takes no enquiries for", 404, BODIES.configuration, "Your layout was not sent. The venue is not taking enquiries for this plan. Ring the venue."],
    ["a venue the route takes no enquiries for", 404, BODIES.venue, "Your layout was not sent. The venue is not taking enquiries for this plan. Ring the venue."],
    ["a refusal that names none of the form's fields", 400, BODIES.noField, "Your layout was not sent. The venue's system did not accept it. Ring the venue."],
    ["a body the route could not read", 400, BODIES.unreadable, "Your layout was not sent. The venue's system did not accept it. Ring the venue."],
  ])("says %s in words a person can act on", async (_case, status, body, words) => {
    const refusal = await answered(status, body);
    await open();
    type(email(), "guest@example.test");
    pressSend();
    await nthSend(0).fail(refusal);
    const said = screen.getByRole("alert");
    expect(said.textContent).toBe(words);
    expect(said.textContent).not.toMatch(/Validation failed|not found|Too many requests/u);
    expect(document.activeElement, "the keyboard is where it was").toBe(sendButton());
    expect(screen.getByRole("button", { name: SEND }), "nothing has gone, so Send is a first Send").toBeTruthy();
    expect(unansweredInRecord()).toBe(0);
  });

  it("gives the venue's number with a refusal, where the venue publishes one", async () => {
    await openTradesHall();
    type(email(), "guest@example.test");
    pressSend();
    await nthSend(0).fail(LIMITED);
    expect(screen.getByRole("alert").textContent).toBe(LIMITED_NOW.replace("or ring the venue.", "or ring the venue on +44 141 552 2418."));
    expect(screen.getByRole("link", { name: "+44 141 552 2418" }).getAttribute("href")).toBe("tel:+441415522418");
  });
});

describe("a Send with no answer", () => {
  async function sendAndWait(): Promise<Opened> {
    const opened = await open();
    type(email(), "guest@example.test");
    type(guests(), "120");
    holdTheClock();
    pressSend();
    return opened;
  }

  it("is waited for 35 seconds, past the API's own limit, then said to be unanswered, with the keyboard where it was and the form free again", async () => {
    const { onClose, onSubmitted } = await sendAndWait();
    const send = sendButton();
    pass(34_900);
    expect(send.textContent).toBe("Sending your layout…");
    expect(screen.queryByText(MAY_HAVE_ARRIVED)).toBeNull();
    pass(200);
    const said = screen.getByRole("alert");
    expect(said.textContent).toBe(UNANSWERED);
    expect(document.activeElement, "the keyboard stays on the button that was pressed").toBe(send);
    expect(screen.queryByRole("group", { name: UNANSWERED }), "said once, as an alert").toBeNull();
    expect(screen.getByRole("button", { name: "Send it again" })).toBe(send);
    expect(send.getAttribute("aria-describedby"), "heard again at Send").toBe("enquiry-unanswered-words");
    expect(screen.queryByRole("heading", { name: "Layout sent" })).toBeNull();
    expect(onSubmitted).not.toHaveBeenCalled();
    expect(email().value).toBe("guest@example.test");
    expect(guests().value).toBe("120");
    expect(email().hasAttribute("readonly")).toBe(false);
    expect(document.querySelector('[aria-busy="true"], [aria-disabled="true"]')).toBeNull();
    expect(screen.queryByRole("button", { name: SEND }), "the button does not read as a first Send").toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mocks.submit, "nothing is sent again by itself").toHaveBeenCalledTimes(1);
  });

  // The API answers a person's request, or drops its connection, within its
  // socket's limit; in a busy minute an enquiry can be stored and answered near
  // that end. Offered to send it again before then, a person would send it twice.
  it("is still waited for at the API's own limit, and an answer then shows it sent, never offered again", async () => {
    expect(API_SOCKET_LIMIT_MS, "the API's limit, read from its source").toBeGreaterThan(0);
    const { onSubmitted } = await sendAndWait();
    pass(API_SOCKET_LIMIT_MS + 1000);
    expect(screen.queryByText(MAY_HAVE_ARRIVED), "not yet said to be unanswered").toBeNull();
    expect(sendButton().getAttribute("aria-busy")).toBe("true");
    await nthSend(0).arrive();
    expect(screen.getByRole("heading", { name: "Layout sent" })).toBeTruthy();
    expect(onSubmitted).toHaveBeenCalledTimes(1);
    expect(unansweredInRecord()).toBe(0);
    expect(mocks.submit).toHaveBeenCalledTimes(1);
  });

  it("takes the focus to what it came to when focus had left the form", async () => {
    await sendAndWait();
    // A click on the page behind the form puts the focus on the dialog's backdrop.
    act(() => { screen.getByRole("dialog").focus(); });
    pass(LONG_ENOUGH);
    const said = screen.getByRole("group", { name: UNANSWERED });
    expect(document.activeElement).toBe(said);
    expect(screen.queryByRole("alert"), "focus reads it, so it is not an alert as well").toBeNull();
  });

  it("is not said to be unanswered when the answer came in time", async () => {
    await sendAndWait();
    pass(14_000);
    await nthSend(0).arrive();
    pass(LONG_ENOUGH);
    expect(screen.getByRole("heading", { name: "Layout sent" })).toBeTruthy();
    expect(screen.queryByText(MAY_HAVE_ARRIVED)).toBeNull();
  });

  // On a shared screen the next person at this plan can be someone else. Once
  // the answer says the enquiry arrived, nothing typed for the plan is kept, not
  // even what was changed after Send: the sent screen names what went.
  it("shows the sent screen when the answer comes late, with what was sent, and keeps nothing typed for the plan, though it was changed since", async () => {
    const { onSubmitted } = await sendAndWait();
    pass(LONG_ENOUGH);
    type(email(), "corrected@example.test");
    type(screen.getByLabelText("Your name"), "Corrected Name");
    type(guests(), "130");
    await nthSend(0).arrive();
    const heading = screen.getByRole("heading", { name: "Layout sent" });
    expect(document.activeElement).toBe(heading);
    expect(screen.getByText("guest@example.test")).toBeTruthy();
    expect(onSubmitted).toHaveBeenCalledTimes(1);
    expect(keptInTheTab(), "neither what was sent nor what was changed since").not.toMatch(/guest@example|corrected|Corrected Name|"130"|"120"/u);
    vi.useRealTimers();
    cleanup();

    await open();
    expect([email().value, screen.getByLabelText<HTMLInputElement>("Your name").value, guests().value]).toEqual(["", "", ""]);
    expect(screen.queryByText(MAY_HAVE_ARRIVED), "it is known to have arrived").toBeNull();
    expect(screen.getByRole("button", { name: SEND })).toBeTruthy();
  });

  it("keeps nothing typed for the plan once it has arrived while the form was put away, though it was changed after Send", async () => {
    const { putAway } = await sendAndWait();
    pass(LONG_ENOUGH);
    type(email(), "corrected@example.test");
    type(screen.getByLabelText("Your name"), "Corrected Name");
    putAway();
    await nthSend(0).arrive();
    vi.useRealTimers();
    expect(keptInTheTab()).not.toMatch(/guest@example|corrected|Corrected Name/u);

    await open();
    expect(screen.getByTestId("enquiry-before").textContent).toMatch(/^The enquiry you sent before has arrived/u);
    expect([email().value, screen.getByLabelText<HTMLInputElement>("Your name").value, guests().value]).toEqual(["", "", ""]);
  });

  it("keeps nothing typed for the plan when the answer reaches a form opened again and typed in since", async () => {
    const { putAway } = await sendAndWait();
    pass(LONG_ENOUGH);
    vi.useRealTimers();
    putAway();
    await open();
    type(email(), "next.person@example.test");
    type(screen.getByLabelText(/^Phone/u), "0141 496 0009");
    await nthSend(0).arrive();
    expect(screen.getByRole("heading", { name: "Layout sent" })).toBeTruthy();
    expect(keptInTheTab()).not.toMatch(/guest@example|next\.person|496 0009/u);
    cleanup();

    await open();
    expect([email().value, screen.getByLabelText<HTMLInputElement>(/^Phone/u).value]).toEqual(["", ""]);
  });

  it("forgets the sent draft, and keeps nothing of it, when the answer comes late and nothing was changed", async () => {
    await sendAndWait();
    pass(LONG_ENOUGH);
    await nthSend(0).arrive();
    vi.useRealTimers();
    cleanup();
    await open();
    expect([email().value, guests().value]).toEqual(["", ""]);
  });

  it("is said again when the form is put away and opened again, above the fields, before another can be sent", async () => {
    const { putAway } = await sendAndWait();
    pass(LONG_ENOUGH);
    vi.useRealTimers();
    putAway();

    const { onSubmitted } = await open();
    const said = screen.getByText(MAY_HAVE_ARRIVED);
    expect(said.compareDocumentPosition(email()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(describedAs(screen.getByRole("dialog")), "heard as the form opens").toBe(UNANSWERED);
    expect(describedAs(screen.getByRole("button", { name: "Send it again" })), "and at Send").toBe(UNANSWERED);
    expect(guests().value).toBe("120");
    // The first Send's answer reaches the form that is open now.
    await nthSend(0).arrive();
    expect(screen.getByRole("heading", { name: "Layout sent" })).toBeTruthy();
    expect(screen.getByText("guest@example.test")).toBeTruthy();
    expect(onSubmitted).not.toHaveBeenCalled();
    expect(mocks.submit).toHaveBeenCalledTimes(1);
  });

  it("is said when the page went before the answer came", async () => {
    const { putAway } = await sendAndWait();
    vi.useRealTimers();
    putAway();
    await open();
    expect(screen.getByText(MAY_HAVE_ARRIVED)).toBeTruthy();
    cleanup();
    await open("cfg-next");
    expect(screen.queryByText(MAY_HAVE_ARRIVED), "only of the plan it was sent from").toBeNull();
    expect([email().value, guests().value], "nor does its draft fill another plan's form").toEqual(["", ""]);
  });

  it("says that it did arrive when the answer came while the form was put away", async () => {
    const { putAway, onSubmitted } = await sendAndWait();
    pass(LONG_ENOUGH);
    putAway();
    await nthSend(0).arrive();
    expect(onSubmitted, "its opener is told all the same").toHaveBeenCalledTimes(1);
    vi.useRealTimers();

    const kept = Array.from({ length: sessionStorage.length }, (_unused, index) => sessionStorage.key(index) ?? "")
      .map((key) => `${key}=${sessionStorage.getItem(key) ?? ""}`).join("\n");
    expect(kept, "the tab keeps that it arrived, never the address it went with").not.toContain("guest@example.test");
    await open();
    expect(screen.getByTestId("enquiry-before").textContent)
      .toBe("The enquiry you sent before has arrived, and Sending Rooms will reply to the address you gave. Sending now sends another.");
    expect(describedAs(screen.getByRole("dialog"))).toBe(screen.getByTestId("enquiry-before").textContent);
    expect(describedAs(screen.getByRole("button", { name: "Send it again" }))).toBe(screen.getByTestId("enquiry-before").textContent);
    expect(screen.queryByText(MAY_HAVE_ARRIVED)).toBeNull();
    expect(screen.queryByRole("heading", { name: "Layout sent" }), "nothing has been sent by this form").toBeNull();
    cleanup();
    await open();
    expect(screen.getByTestId("enquiry-before"), "said until another is sent").toBeTruthy();
    type(email(), "guest@example.test");
    pressSend("Send it again");
    await nthSend(1).arrive();
    cleanup();
    await open();
    expect(screen.queryByTestId("enquiry-before")).toBeNull();
  });

  it.each([
    ["the connection dropped", new ApiError(0, "Network error — check your connection", "NETWORK_ERROR")],
    ["a gateway gave up", new ApiError(502, "Request failed (HTTP 502).", "UNKNOWN")],
    ["the answer could not be read", new ApiError(0, "Server returned an unexpected response shape for POST /public/enquiries", "RESPONSE_VALIDATION_ERROR")],
    ["the answer was not one at all", new SyntaxError("Unexpected token '<'")],
    // The API stored it and answered, and the connection dropped part way through the answer.
    ["the answer was cut off part way", new TypeError("network error")],
    ["something nobody foresaw went wrong", new Error("Something unexpected")],
  ])("may have arrived when %s, and says so at once, with the keyboard on Send", async (_case, reason) => {
    const { onSubmitted } = await sendAndWait();
    const send = sendButton();
    expect([send.disabled, send.getAttribute("aria-disabled")], "held, not switched off, so the keyboard stays on it").toEqual([false, "true"]);
    await nthSend(0).fail(reason);
    expect(screen.getByRole("alert").textContent).toMatch(MAY_HAVE_ARRIVED);
    expect(document.activeElement, "focus was left where it was, so the alert says it").toBe(send);
    expect(unansweredInRecord(), "kept for the next opening").toBe(1);
    expect(screen.getByRole("alert").textContent).not.toContain(reason.message);
    expect(screen.getByRole("button", { name: "Send it again" })).toBe(send);
    expect(onSubmitted).not.toHaveBeenCalled();
    pass(LONG_ENOUGH);
    expect(screen.getAllByRole("alert"), "said once").toHaveLength(1);
  });

  it("did not arrive when the API refused it, and says only why", async () => {
    const { putAway } = await sendAndWait();
    await nthSend(0).fail(LIMITED);
    const said = screen.getByRole("alert");
    expect(said.textContent).toBe(LIMITED_NOW);
    expect(said.compareDocumentPosition(screen.getByRole("button", { name: SEND })) & Node.DOCUMENT_POSITION_FOLLOWING, "beside the button that was pressed").toBeTruthy();
    pass(LONG_ENOUGH);
    expect(screen.queryByText(MAY_HAVE_ARRIVED)).toBeNull();
    vi.useRealTimers();
    putAway();
    await open();
    expect(screen.queryByText(MAY_HAVE_ARRIVED)).toBeNull();
    expect(screen.getByRole("button", { name: SEND })).toBeTruthy();
  });

  it("says both when a second Send is refused and the first is still unanswered", async () => {
    await sendAndWait();
    pass(LONG_ENOUGH);
    pressSend("Send it again");
    expect(screen.queryByRole("alert")).toBeNull();
    await nthSend(1).fail(LIMITED);
    const said = screen.getByRole("alert");
    expect(within(said).getByText(LIMITED_NOW)).toBeTruthy();
    expect(within(said).getByText(MAY_HAVE_ARRIVED)).toBeTruthy();
  });

  it("is no longer said to be unanswered when its refusal comes late", async () => {
    await sendAndWait();
    pass(LONG_ENOUGH);
    await nthSend(0).fail(await answered(400, BODIES.eventDate));
    expect(screen.getByRole("alert").textContent).toBe("Your layout was not sent. The venue's system could not take the event date. Check it and send again.");
    expect(screen.getByRole("button", { name: SEND })).toBeTruthy();
  });

  it("is said not to have arrived when its refusal comes after the form was put away and opened again", async () => {
    const { putAway } = await sendAndWait();
    pass(LONG_ENOUGH);
    vi.useRealTimers();
    putAway();
    await open();
    expect(screen.getByText(MAY_HAVE_ARRIVED)).toBeTruthy();
    act(() => { email().focus(); });
    await nthSend(0).fail(LIMITED);
    expect(screen.getByRole("alert").textContent, "said in the form open now").toBe(REFUSED_BEFORE);
    expect(screen.queryByText(MAY_HAVE_ARRIVED)).toBeNull();
    expect(document.activeElement, "the place the person is at is kept").toBe(email());
    expect(screen.getByRole("button", { name: SEND }), "nothing has gone, so the button is a first Send").toBeTruthy();
    expect(describedAs(screen.getByRole("button", { name: SEND }))).toBe(REFUSED_BEFORE);
    expect(record(), "said, so not kept").toBeNull();
    cleanup();
    await open();
    expect(screen.queryByTestId("enquiry-before")).toBeNull();
    expect(screen.getByRole("button", { name: SEND })).toBeTruthy();
  });

  it("is said not to have arrived on the next opening when its refusal came while the form was put away", async () => {
    const { putAway } = await sendAndWait();
    pass(LONG_ENOUGH);
    vi.useRealTimers();
    putAway();
    await nthSend(0).fail(LIMITED);
    await open();
    expect(screen.getByTestId("enquiry-before").textContent).toBe(REFUSED_BEFORE);
    expect(describedAs(screen.getByRole("dialog"))).toBe(REFUSED_BEFORE);
    expect(screen.queryByText(MAY_HAVE_ARRIVED)).toBeNull();
    expect(screen.getByRole("button", { name: SEND })).toBeTruthy();
    cleanup();
    await open();
    expect(screen.getByTestId("enquiry-before").textContent, "said until another is sent").toBe(REFUSED_BEFORE);
    type(email(), "guest@example.test");
    pressSend();
    await nthSend(1).arrive();
    cleanup();
    await open();
    expect(screen.queryByTestId("enquiry-before")).toBeNull();
  });

  it("says a field refused while the form was put away by its name on the next opening", async () => {
    const { putAway } = await sendAndWait();
    pass(LONG_ENOUGH);
    vi.useRealTimers();
    putAway();
    await nthSend(0).fail(await answered(400, BODIES.eventDate));
    await open();
    expect(screen.getByTestId("enquiry-before").textContent)
      .toBe("The layout you sent before did not reach the venue. The venue's system could not take the event date. Check it and send again.");
  });

  it("says both on opening when one Send was refused while put away and another is still unanswered", async () => {
    await sendAndWait();
    pass(LONG_ENOUGH);
    pressSend("Send it again");
    pass(LONG_ENOUGH);
    vi.useRealTimers();
    cleanup();
    await nthSend(0).fail(LIMITED);
    await open();
    expect(describedAs(screen.getByRole("dialog"))).toBe(`${REFUSED_BEFORE} ${UNANSWERED}`);
    expect(describedAs(screen.getByRole("button", { name: "Send it again" }))).toBe(`${REFUSED_BEFORE} ${UNANSWERED}`);
  });

  // Two Sends of one layout: the first arrives, and the second, made before it
  // arrived, is then refused. The venue has the enquiry, so the form goes on
  // saying that, as it does when the refusal comes first.
  async function twoSendsThenPutAway(): Promise<void> {
    await sendAndWait();
    pass(LONG_ENOUGH);
    pressSend("Send it again");
    pass(LONG_ENOUGH);
    vi.useRealTimers();
    cleanup();
  }
  const ARRIVED_BEFORE = "The enquiry you sent before has arrived, and Sending Rooms will reply to the address you gave. Sending now sends another.";

  it("says on opening only that it arrived, when a Send made before the arrival is refused after it", async () => {
    await twoSendsThenPutAway();
    await nthSend(0).arrive();
    await nthSend(1).fail(LIMITED);
    await open();
    expect(screen.getByTestId("enquiry-before").textContent).toBe(ARRIVED_BEFORE);
    expect(screen.queryByText(/did not reach the venue/u)).toBeNull();
    expect(describedAs(screen.getByRole("button", { name: "Send it again" }))).toBe(ARRIVED_BEFORE);
  });

  it("goes on saying that it arrived in a form opened since, when a Send made before the arrival is refused", async () => {
    await twoSendsThenPutAway();
    await nthSend(0).arrive();
    await open();
    act(() => { email().focus(); });
    await nthSend(1).fail(LIMITED);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/did not reach the venue/u)).toBeNull();
    expect(screen.getByTestId("enquiry-before").textContent).toBe(ARRIVED_BEFORE);
    expect(screen.getByRole("button", { name: "Send it again" })).toBeTruthy();
    expect(document.activeElement).toBe(email());
  });

  it("does not let a refusal of a Send made before the arrival speak over, or uncount, a Send made since", async () => {
    await twoSendsThenPutAway();
    await nthSend(0).arrive();
    await open();
    type(email(), "guest@example.test");
    holdTheClock();
    pressSend("Send it again");
    pass(LONG_ENOUGH);
    expect(screen.getByRole("alert").textContent).toBe(UNANSWERED);
    await nthSend(1).fail(LIMITED);
    expect(screen.queryByText(/did not reach the venue/u)).toBeNull();
    expect(screen.getByRole("alert").textContent, "the Send made since may still have arrived").toBe(UNANSWERED);
    expect(unansweredInRecord(), "and is still kept as unanswered").toBe(1);
  });

  it("draws an earlier refusal as it draws a refusal beside Send", async () => {
    const { putAway } = await sendAndWait();
    pass(LONG_ENOUGH);
    vi.useRealTimers();
    putAway();
    await nthSend(0).fail(LIMITED);
    await open();
    const earlier = screen.getByText(REFUSED_BEFORE);
    const drawn = [earlier.style.color, earlier.style.background, earlier.style.border];
    type(email(), "guest@example.test");
    pressSend();
    await nthSend(1).fail(LIMITED);
    const beside = screen.getByText(LIMITED_NOW);
    expect(drawn).toEqual([beside.style.color, beside.style.background, beside.style.border]);
  });

  it("leaves the place alone when its connection fails long after the form stopped waiting", async () => {
    await sendAndWait();
    pass(LONG_ENOUGH);
    const said = screen.getByRole("alert");
    act(() => { email().focus(); });
    await nthSend(0).fail(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    expect(screen.getByRole("alert"), "not said a second time").toBe(said);
    expect(document.activeElement).toBe(email());
  });

  it("shows the first answer while the second Send is on its way, then the second's, and can be put away between them", async () => {
    const { onClose } = await sendAndWait();
    pass(LONG_ENOUGH);
    type(email(), "corrected@example.test");
    pressSend("Send it again");
    expect(mocks.submit).toHaveBeenCalledTimes(2);
    await nthSend(0).arrive();
    expect(screen.getByText("guest@example.test")).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    await nthSend(1).arrive();
    expect(screen.getByText("corrected@example.test")).toBeTruthy();
    expect(screen.queryByText("guest@example.test")).toBeNull();
  });

  it("still shows its answer where the browser keeps nothing", async () => {
    const refuse = (): never => { throw new Error("storage is off"); };
    const spies = [vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse), vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse), vi.spyOn(Storage.prototype, "removeItem").mockImplementation(refuse)];
    try {
      await sendAndWait();
      pass(LONG_ENOUGH);
      expect(screen.getByRole("alert").textContent).toMatch(MAY_HAVE_ARRIVED);
      await nthSend(0).arrive();
      expect(screen.getByRole("heading", { name: "Layout sent" })).toBeTruthy();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe("an address is drawn as it was typed", () => {
  // The typeface draws a digit, an x and a digit as a times sign, which on a
  // line that says where the reply goes would name another address. A form
  // opened again no longer names the address at all.
  it("in the email field and on the sent screen", async () => {
    const exact = (element: Element): boolean => element.closest(".omni-enq-exact") !== null;
    await open();
    type(email(), "guest.2x4@example.test");
    expect(exact(email())).toBe(true);
    pressSend();
    await nthSend(0).arrive();
    expect(exact(screen.getByText("guest.2x4@example.test"))).toBe(true);
  });
});

describe("the venue's number, for a Send with no answer", () => {
  it("is given, to ring, where the venue publishes one", async () => {
    await openTradesHall();
    type(email(), "guest@example.test");
    holdTheClock();
    pressSend();
    pass(LONG_ENOUGH);
    expect(screen.getByRole("alert").textContent).toBe(UNANSWERED.replace("Or ring the venue.", "Or ring the venue on +44 141 552 2418."));
    expect(screen.getByRole("link", { name: "+44 141 552 2418" }).getAttribute("href")).toBe("tel:+441415522418");
  });

  it("is left out where the venue publishes none", async () => {
    await open();
    type(email(), "guest@example.test");
    holdTheClock();
    pressSend();
    pass(LONG_ENOUGH);
    expect(screen.getByRole("alert").textContent).toBe(UNANSWERED);
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("the sent screen's links", () => {
  const link = (n: number): PlanViewLink => ({
    id: `1111111${String(n)}-1111-4111-8111-111111111111`, prefix: `tokenpr${String(n)}`,
    createdAt: `2026-12-0${String(n)}T12:00:00.000Z`, expiresAt: `2027-01-0${String(n)}T12:00:00.000Z`,
  });

  it("lists the plan's links with a Stop beside each, which is where the limit of five sends people", async () => {
    mocks.listLinks.mockResolvedValue([1, 2, 3, 4, 5].map(link));
    mocks.createLink.mockRejectedValue(new ApiError(409, "This plan already has 5 working view-only links.", "VIEW_LINK_LIMIT"));
    mocks.stopLink.mockResolvedValue(undefined);
    await open();
    expect(mocks.listLinks, "not read until the enquiry has gone").not.toHaveBeenCalled();
    type(email(), "guest@example.test");
    pressSend();
    await nthSend(0).arrive();
    fireEvent.click(screen.getByRole("button", { name: "Copy a view-only link" }));
    expect((await screen.findByRole("alert")).textContent).toBe("This plan already has five working links. Stop one below to make another.");
    const stops = screen.getAllByRole("button", { name: /^Stop the link made/u });
    expect(stops).toHaveLength(5);
    const [first] = stops;
    if (first === undefined) throw new Error("no Stop");
    await act(async () => { fireEvent.click(first); await Promise.resolve(); });
    expect(mocks.stopLink).toHaveBeenCalledWith(PLAN, link(1).id);
    expect(screen.getAllByRole("button", { name: /^Stop the link made/u })).toHaveLength(4);
  });

  it("keeps Back to layout outside what scrolls", async () => {
    const { onClose } = await open();
    type(email(), "guest@example.test");
    pressSend();
    await nthSend(0).arrive();
    const back = screen.getByRole("button", { name: "Back to layout" });
    for (let up = back.parentElement; up !== null && up.getAttribute("role") !== "dialog"; up = up.parentElement) {
      expect(up.style.overflowY, "nothing above it scrolls").not.toBe("auto");
    }
    fireEvent.click(back);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
