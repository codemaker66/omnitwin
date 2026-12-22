import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { GUEST_ENQUIRY_LIMITS, TRADES_HALL_PUBLIC_PROFILE, type PlanViewLink } from "@omnitwin/types";
import type { VenueDetail } from "../../../api/spaces.js";

// What a guest sends to the venue and what they are told of it: the count is
// the one they typed, the sent screen is what was sent, the next person in the
// tab is shown nobody's details, and a Send with no answer is never repeated
// without saying that the first may have arrived.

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
import { ApiError } from "../../../api/client.js";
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
const LIMITED = new ApiError(429, "Too many enquiries. Try again in an hour.", "RATE_LIMITED");
const REFUSED_BEFORE = "The layout you sent before did not reach the venue: Too many enquiries. Try again in an hour.";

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
const email = (): HTMLInputElement => screen.getByLabelText<HTMLInputElement>(/^Email/u);
const guests = (): HTMLInputElement => screen.getByLabelText<HTMLInputElement>("Guest count");
const eventType = (): HTMLSelectElement => screen.getByLabelText<HTMLSelectElement>("Event type");
const type = (field: HTMLElement, value: string): void => { fireEvent.change(field, { target: { value } }); };
function pressSend(name = SEND): void { fireEvent.click(screen.getByRole("button", { name })); }
function nthSend(index: number): HeldSend {
  const send = heldSends[index];
  if (send === undefined) throw new Error(`There has been no Send number ${String(index + 1)}`);
  return send;
}
const posted = (): Record<string, unknown> => mocks.submit.mock.calls.at(-1)?.[0] as Record<string, unknown>;
/** What this tab keeps of the plan's Sends. */
const record = (configId = PLAN): string | null => sessionStorage.getItem(`venviewer.enquiry-sends.${configId}`);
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
/** Time passes for the form's own clock only. The form has stopped waiting by 20 s. */
function holdTheClock(): void { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); }
function pass(ms: number): void { act(() => { vi.advanceTimersByTime(ms); }); }
const LONG_ENOUGH = 20_000;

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
    guests().focus();
    pressSend();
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
    cleanup();
    sessionStorage.removeItem(`venviewer.enquiry-draft.${PLAN}`);
    await open();
    expect(email().value, "the next send of this plan starts from the address that was sent").toBe("guest@example.test");
  });

  it("holds every field while the enquiry is on its way, and frees them when it fails", async () => {
    await open();
    type(email(), "guest@example.test");
    const held = (): boolean[] => [email(), screen.getByLabelText("Your name"), screen.getByLabelText(/^Phone/u), screen.getByLabelText("Event date"), guests(), eventType(), screen.getByLabelText("Anything else?")]
      .map((field) => field.closest("fieldset")?.disabled === true);
    expect(held()).toEqual(Array(7).fill(false));
    pressSend();
    expect(held()).toEqual(Array(7).fill(true));
    await nthSend(0).fail(new ApiError(429, "Too many enquiries. Try again in an hour.", "RATE_LIMITED"));
    expect(held()).toEqual(Array(7).fill(false));
    expect(email().value).toBe("guest@example.test");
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

  it("says how to change an enquiry that has gone", async () => {
    await open();
    type(email(), "guest@example.test");
    pressSend();
    await nthSend(0).arrive();
    expect(screen.getByText("To change anything, send it again and say what is different.")).toBeTruthy();
  });
});

describe("the next person in the tab is shown nobody's details", () => {
  it("removes the details an earlier build kept for every plan in the tab, and shows none of them", async () => {
    sessionStorage.setItem("venviewer.enquiry-contact", JSON.stringify({ email: "earlier.person@example.test", name: "Earlier Person", phone: "0141 496 0001" }));
    await open();
    expect(sessionStorage.getItem("venviewer.enquiry-contact")).toBeNull();
    expect(email().value).toBe("");
  });

  it("opens the next plan's form empty, and the same plan's with the details given last time", async () => {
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
    expect([email().value, screen.getByLabelText<HTMLInputElement>("Your name").value, screen.getByLabelText<HTMLInputElement>(/^Phone/u).value])
      .toEqual(["first.person@example.test", "First Person", "0141 496 0000"]);
  });
});

describe("the event type given already", () => {
  const answered = (answer: EventKindAnswer | undefined, configId = PLAN): void => { act(() => { useEventKindQuestion.setState({ configId, known: true, answer }); }); };

  it.each([["wedding", "wedding"], ["corporate", "corporate"], ["other", ""], [null, ""], [undefined, ""]] as const)("opens with the planner's answer %s as \"%s\"", async (answer, shown) => {
    answered(answer);
    await open();
    expect(eventType().value).toBe(shown);
    type(email(), "guest@example.test");
    pressSend();
    expect(posted()["eventType"]).toBe(shown === "" ? undefined : shown);
  });

  it("takes no other layout's answer", async () => {
    answered("wedding", "cfg-another");
    await open();
    expect(eventType().value).toBe("");
  });

  it("gives way to what is chosen in the form, and keeps that choice", async () => {
    answered("wedding");
    await open();
    type(eventType(), "ceremony");
    cleanup();
    answered("corporate");
    await open();
    expect(eventType().value).toBe("ceremony");
    type(eventType(), "");
    cleanup();
    await open();
    expect(eventType().value, "left blank on purpose").toBe("");
  });

  it("follows a changed answer while nothing has been chosen in the form", async () => {
    answered("wedding");
    const { putAway } = await open();
    putAway();
    answered("corporate");
    await open();
    expect(eventType().value).toBe("corporate");
  });

  // The API reads how long a form was open to tell a script from a person
  // (useEnquiryTrap). Only what the guest typed before excuses a form from it.
  it("still times a form that the planner's answer alone filled in", async () => {
    answered("wedding");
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

  it("holds Close while the enquiry is on its way, and says for how long", async () => {
    const { onClose } = await open();
    expect(screen.getByText("No account needed.")).toBeTruthy();
    type(email(), "guest@example.test");
    pressSend();
    const close = screen.getByRole<HTMLButtonElement>("button", { name: "Close", description: "Please wait, 15 seconds at most." });
    expect(close.disabled).toBe(true);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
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

describe("a Send with no answer", () => {
  async function sendAndWait(): Promise<Opened> {
    const opened = await open();
    type(email(), "guest@example.test");
    type(guests(), "120");
    holdTheClock();
    pressSend();
    return opened;
  }

  it("is waited for 15 seconds, then said to be unanswered, with the form free again", async () => {
    const { onClose, onSubmitted } = await sendAndWait();
    // A browser takes the focus from a control as it is held; happy-dom leaves it there.
    email().blur();
    pass(14_900);
    expect(screen.getByRole("button", { name: "Sending your layout…" })).toBeTruthy();
    expect(screen.queryByText(MAY_HAVE_ARRIVED)).toBeNull();
    pass(200);
    const said = screen.getByRole("group", { name: UNANSWERED });
    expect(said.textContent).toBe(UNANSWERED);
    expect(document.activeElement, "the place held by Send is not lost").toBe(said);
    expect(screen.queryByRole("alert"), "focus reads it, so it is not an alert as well").toBeNull();
    expect(screen.getByRole("button", { name: "Send it again" }).getAttribute("aria-describedby"), "heard again at Send").toBe("enquiry-unanswered-words");
    expect(screen.queryByRole("heading", { name: "Layout sent" })).toBeNull();
    expect(onSubmitted).not.toHaveBeenCalled();
    expect(email().value).toBe("guest@example.test");
    expect(guests().value).toBe("120");
    expect(email().closest("fieldset")?.disabled).toBe(false);
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    expect(screen.queryByRole("button", { name: SEND }), "the button does not read as a first Send").toBeNull();
    expect(screen.getByRole("button", { name: "Send it again" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mocks.submit, "nothing is sent again by itself").toHaveBeenCalledTimes(1);
  });

  it("is not said to be unanswered when the answer came in time", async () => {
    await sendAndWait();
    pass(14_000);
    await nthSend(0).arrive();
    pass(LONG_ENOUGH);
    expect(screen.getByRole("heading", { name: "Layout sent" })).toBeTruthy();
    expect(screen.queryByText(MAY_HAVE_ARRIVED)).toBeNull();
  });

  it("shows the sent screen when the answer comes late, with what was sent, and keeps what was changed since", async () => {
    const { onSubmitted } = await sendAndWait();
    pass(LONG_ENOUGH);
    type(email(), "corrected@example.test");
    type(guests(), "130");
    await nthSend(0).arrive();
    const heading = screen.getByRole("heading", { name: "Layout sent" });
    expect(document.activeElement).toBe(heading);
    expect(screen.getByText("guest@example.test")).toBeTruthy();
    expect(onSubmitted).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
    cleanup();

    await open();
    expect([email().value, guests().value], "never sent, so not lost").toEqual(["corrected@example.test", "130"]);
    expect(screen.queryByText(MAY_HAVE_ARRIVED), "it is known to have arrived").toBeNull();
    expect(screen.getByRole("button", { name: SEND })).toBeTruthy();
  });

  it("forgets the sent draft when the answer comes late and nothing was changed", async () => {
    await sendAndWait();
    pass(LONG_ENOUGH);
    await nthSend(0).arrive();
    vi.useRealTimers();
    cleanup();
    await open();
    expect([email().value, guests().value]).toEqual(["guest@example.test", ""]);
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
  });

  it("says that it did arrive when the answer came while the form was put away", async () => {
    const { putAway, onSubmitted } = await sendAndWait();
    pass(LONG_ENOUGH);
    putAway();
    await nthSend(0).arrive();
    expect(onSubmitted, "its opener is told all the same").toHaveBeenCalledTimes(1);
    vi.useRealTimers();

    await open();
    expect(screen.getByTestId("enquiry-before").textContent)
      .toBe("The enquiry you sent before has arrived, and Sending Rooms will reply to guest@example.test. Sending now sends another.");
    expect(describedAs(screen.getByRole("dialog"))).toBe(screen.getByTestId("enquiry-before").textContent);
    expect(describedAs(screen.getByRole("button", { name: "Send it again" }))).toBe(screen.getByTestId("enquiry-before").textContent);
    expect(screen.queryByText(MAY_HAVE_ARRIVED)).toBeNull();
    expect(screen.queryByRole("heading", { name: "Layout sent" }), "nothing has been sent by this form").toBeNull();
    cleanup();
    await open();
    expect(screen.getByTestId("enquiry-before"), "said until another is sent").toBeTruthy();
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
  ])("may have arrived when %s, and says so at once", async (_case, reason) => {
    const { onSubmitted } = await sendAndWait();
    await nthSend(0).fail(reason);
    expect(screen.getByRole("alert").textContent).toMatch(MAY_HAVE_ARRIVED);
    expect(document.activeElement, "focus was left where it was, so the alert says it").toBe(email());
    expect(unansweredInRecord(), "kept for the next opening").toBe(1);
    expect(screen.getByRole("alert").textContent).not.toContain(reason.message);
    expect(screen.getByRole("button", { name: "Send it again" })).toBeTruthy();
    expect(onSubmitted).not.toHaveBeenCalled();
    pass(LONG_ENOUGH);
    expect(screen.getAllByRole("alert"), "said once").toHaveLength(1);
  });

  it("did not arrive when the API refused it, and says only why", async () => {
    const { putAway } = await sendAndWait();
    await nthSend(0).fail(LIMITED);
    const said = screen.getByRole("alert");
    expect(said.textContent).toBe("Too many enquiries. Try again in an hour.");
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
    await nthSend(1).fail(new ApiError(429, "Too many enquiries. Try again in an hour.", "RATE_LIMITED"));
    const said = screen.getByRole("alert");
    expect(within(said).getByText("Too many enquiries. Try again in an hour.")).toBeTruthy();
    expect(within(said).getByText(MAY_HAVE_ARRIVED)).toBeTruthy();
  });

  it("is no longer said to be unanswered when its refusal comes late", async () => {
    await sendAndWait();
    pass(LONG_ENOUGH);
    await nthSend(0).fail(new ApiError(400, "Validation failed", "VALIDATION_ERROR"));
    expect(screen.getByRole("alert").textContent).toBe("Validation failed");
    expect(screen.getByRole("button", { name: SEND })).toBeTruthy();
  });

  it("is said not to have arrived when its refusal comes after the form was put away and opened again", async () => {
    const { putAway } = await sendAndWait();
    pass(LONG_ENOUGH);
    vi.useRealTimers();
    putAway();
    await open();
    expect(screen.getByText(MAY_HAVE_ARRIVED)).toBeTruthy();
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
    pressSend();
    await nthSend(1).arrive();
    cleanup();
    await open();
    expect(screen.queryByTestId("enquiry-before")).toBeNull();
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

  it("draws an earlier refusal as it draws a refusal beside Send", async () => {
    const { putAway } = await sendAndWait();
    pass(LONG_ENOUGH);
    vi.useRealTimers();
    putAway();
    await nthSend(0).fail(LIMITED);
    await open();
    const earlier = screen.getByText(REFUSED_BEFORE);
    const drawn = [earlier.style.color, earlier.style.background, earlier.style.border];
    pressSend();
    await nthSend(1).fail(LIMITED);
    const beside = screen.getByText("Too many enquiries. Try again in an hour.");
    expect(drawn).toEqual([beside.style.color, beside.style.background, beside.style.border]);
  });

  it("leaves the place alone when its connection fails long after the form stopped waiting", async () => {
    await sendAndWait();
    pass(LONG_ENOUGH);
    const said = screen.getByRole("alert");
    email().focus();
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
  // line that says where the reply goes would name another address.
  it("in the email field, in what a form opened again says of it, and on the sent screen", async () => {
    const exact = (element: Element): boolean => element.closest(".omni-enq-exact") !== null;
    const { putAway } = await open();
    type(email(), "guest.2x4@example.test");
    holdTheClock();
    pressSend();
    pass(LONG_ENOUGH);
    vi.useRealTimers();
    putAway();
    await nthSend(0).arrive();
    await open();
    expect([exact(email()), exact(screen.getByText(/will reply to guest\.2x4@example\.test\./u))]).toEqual([true, true]);
    pressSend("Send it again");
    await nthSend(1).arrive();
    expect(exact(screen.getByText("guest.2x4@example.test"))).toBe(true);
  });
});

describe("the venue's number, for a Send with no answer", () => {
  it("is given, to ring, where the venue publishes one", async () => {
    mocks.getVenue.mockResolvedValue({ ...rooms, id: "venue-trades-hall", name: "Trades Hall", slug: TRADES_HALL_PUBLIC_PROFILE.dbSlug });
    useEditorStore.setState({ venueId: "venue-trades-hall" });
    render(<GuestEnquiryModal configId={PLAN} onClose={vi.fn()} />);
    await screen.findByText("Your details are shared only with the Trades Hall of Glasgow events team.");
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
