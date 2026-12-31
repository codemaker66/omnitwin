import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CalendarBookingEntry, CalendarRoom, HoldRule } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { holdRuleToldKey, type HoldRuleReading } from "../../lib/hold-rule.js";
import { BookingDrawer, type BookingDrawerProps } from "../BookingDrawer.js";

// ---------------------------------------------------------------------------
// A new hold's form with the venue's rule in it (T-1157): filled in as it opens
// or as the rule arrives, changed by nobody but the person, saved as it shows,
// and with its button in reach. Without a rule it is the form it always was.
// ---------------------------------------------------------------------------

const { createMock, convertMock, viewingMock } = vi.hoisted(() => ({ createMock: vi.fn(), convertMock: vi.fn(), viewingMock: vi.fn() }));
vi.mock("../../../../api/diary.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/diary.js")>(),
  createBooking: createMock,
  convertEnquiry: convertMock,
  bookViewing: viewingMock,
}));

const VENUE = "00000000-0000-4000-8000-000000000001";
const OWNER = "00000000-0000-4000-8000-0000000000aa";
const HALL = "00000000-0000-4000-8000-0000000000a1";
const ROOMS: readonly CalendarRoom[] = [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }];
const CREATE: BookingDrawerProps["mode"] = { kind: "create", spaceId: HALL, dayStartMs: Date.parse("2027-06-18T23:00:00.000Z"), ownerUserId: OWNER };
const CONVERT: BookingDrawerProps["mode"] = {
  kind: "convert", ownerUserId: OWNER,
  enquiry: { id: "00000000-0000-4000-8000-0000000000e9", spaceId: HALL, roomChosen: true, name: "Elaine Fraser", eventType: "wedding", preferredDate: "2027-06-19" },
};
const RULE: HoldRule = { decideDays: 14, decideTime: "12:00", nextStep: "Ring to ask how they are getting on", nextStepDaysBefore: 2, fridayBefore: true };
const SET: HoldRuleReading = { kind: "set", rule: RULE, timeZone: "Europe/London" };
const NEEDS = "A provisional hold needs a decision date, a next action and the day it is due.";
const FILLED_IN = "Filled in from the venue's rule for holds. A change here is for this hold only.";

function drawer(over: Partial<BookingDrawerProps> = {}) {
  const props: BookingDrawerProps = {
    mode: CONVERT, rooms: ROOMS, venueId: VENUE, role: "staff", nowMs: Date.parse("2027-01-01T10:00:00.000Z"),
    onClose: vi.fn<() => void>(), onSaved: vi.fn<(message: string) => void>(), holdRule: SET, ...over,
  };
  const view = render(<BookingDrawer {...props} />);
  return { again: (next: Partial<BookingDrawerProps>) => { view.rerender(<BookingDrawer {...props} {...next} />); } };
}

const DECISION = "Decision date";
const STEP = "Next action";
const DUE = "Next action due";
/** By how its label begins: what is wrong with a field is said within the label. */
const box = (name: string): HTMLInputElement => screen.getByLabelText<HTMLInputElement>(new RegExp(`^${name}(?! due)`, "u"));
const details = (): readonly string[] => [DECISION, STEP, DUE].map((name) => box(name).value);
const type = (name: string, value: string): void => { fireEvent.change(box(name), { target: { value } }); };
const press = (name: string): void => { fireEvent.click(screen.getByRole("button", { name })); };
const BY_THE_RULE = ["2027-01-15T12:00", RULE.nextStep, "2027-01-13T12:00"];
const SENT = { decisionAt: "2027-01-15T12:00:00.000Z", nextAction: RULE.nextStep, nextActionDueAt: "2027-01-13T12:00:00.000Z" };

beforeEach(() => {
  for (const mock of [createMock, convertMock]) mock.mockResolvedValue({ id: "x", title: "Fraser" });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  window.localStorage.clear();
});

describe("BookingDrawer, a new hold by the venue's rule", () => {
  it("opens one from an enquiry filled in, says where that comes from, and keeps it with one press", async () => {
    drawer();
    expect(details()).toEqual(BY_THE_RULE);
    expect(screen.getByRole("status").textContent).toBe(FILLED_IN);
    // Read out with the first of them, and what will be kept with the button.
    expect(document.getElementById(box(DECISION).getAttribute("aria-describedby") ?? "")?.textContent).toBe(FILLED_IN);
    const button = screen.getByRole("button", { name: "Hold the date" });
    expect(document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Decide by Fri 15 Jan, 12:00. Next action by Wed 13 Jan.");
    press("Hold the date");
    await waitFor(() => { expect(convertMock).toHaveBeenCalledTimes(1); });
    expect(convertMock.mock.calls[0]?.[0]).toMatchObject(SENT);
  });

  it("does the same for one written straight into the Diary", async () => {
    drawer({ mode: CREATE });
    expect(details()).toEqual(BY_THE_RULE);
    type("Title", "MacLeod wedding");
    press("Add to the diary");
    await waitFor(() => { expect(createMock).toHaveBeenCalledTimes(1); });
    expect(createMock.mock.calls[0]?.[0]).toMatchObject({ kind: "hold", ...SENT });
  });

  it("follows the booking's start with the dates nobody touched, and leaves the others", async () => {
    drawer();
    type("Starts", "2027-01-12T18:00");
    expect(details()).toEqual(["2027-01-11T12:00", RULE.nextStep, "2027-01-08T12:00"]);
    expect(screen.getByRole("status").textContent).toMatch(/sooner than it says: this booking is close\.$/u);
    type(DECISION, "2027-01-10T09:00");
    type("Starts", "2027-06-19T18:00");
    type("Ends", "2027-06-19T23:00");
    expect(details()).toEqual(["2027-01-10T09:00", RULE.nextStep, "2027-01-08T12:00"]);
    expect(screen.getByRole("status").textContent).toBe("From the venue's rule for holds: next action and next action due.");
    press("Hold the date");
    await waitFor(() => { expect(convertMock).toHaveBeenCalledTimes(1); });
    expect(convertMock.mock.calls[0]?.[0]).toMatchObject({ decisionAt: "2027-01-10T09:00:00.000Z", nextActionDueAt: "2027-01-08T12:00:00.000Z" });
  });

  it("leaves the dates to the person where the booking is too close, and sends nothing without them", () => {
    drawer({ mode: { ...CONVERT, enquiry: { ...CONVERT.enquiry, preferredDate: "2027-01-01" } } });
    expect(details()).toEqual(["", RULE.nextStep, ""]);
    expect(screen.getByRole("status").textContent).toBe("This booking is too close for the venue's rule to give a date. The dates are yours to choose.");
    press("Hold the date");
    expect(convertMock).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(box(DECISION));
  });

  it("opens at once while the rule is being read, then fills in what is untouched and moves nobody", () => {
    const { again } = drawer({ holdRule: { kind: "reading" } });
    expect(details()).toEqual(["", "", ""]);
    const line = screen.getByRole("status");
    expect(line.textContent?.trim()).toBe("Reading the venue's rule for holds…");
    expect(line.querySelector("[data-activity-indicator]")).not.toBeNull();
    type(STEP, "Send the menus");
    box(STEP).focus();
    again({ holdRule: SET });
    expect(details()).toEqual(["2027-01-15T12:00", "Send the menus", "2027-01-13T12:00"]);
    expect(document.activeElement).toBe(box(STEP));
    // The same line, so that it is read out as it changes and takes no other room.
    expect(screen.getByRole("status")).toBe(line);
    expect(line.textContent).toBe("From the venue's rule for holds: decision date and next action due.");
  });

  it("does not write over a date that was half typed when the rule came", () => {
    const { again } = drawer({ holdRule: { kind: "reading" } });
    fireEvent.keyDown(box(DUE), { key: "Tab" });
    fireEvent.keyDown(box(DECISION), { key: "2" });
    again({ holdRule: SET });
    expect(details()).toEqual(["", RULE.nextStep, ""]);
    // The key that only passed through the other one took nothing from the rule.
    type(DECISION, "2027-01-21T16:30");
    expect(details()).toEqual(["2027-01-21T16:30", RULE.nextStep, "2027-01-19T12:00"]);
  });

  it("no longer calls a detail missing once the rule, come late, has filled it in", () => {
    const { again } = drawer({ holdRule: { kind: "reading" } });
    press("Hold the date");
    expect(convertMock).not.toHaveBeenCalled();
    expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
    expect(box(DECISION).getAttribute("aria-invalid")).toBe("true");
    again({ holdRule: SET });
    expect(box(DECISION).getAttribute("aria-invalid")).toBe("false");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says plainly that the details are the person's own where the rule could not be read", () => {
    drawer({ holdRule: { kind: "unread" } });
    expect(details()).toEqual(["", "", ""]);
    expect(screen.getByRole("status").textContent).toBe("The venue's rule for holds could not be read. These details are yours to fill in.");
  });

  it("asks a viewing for none of it, and has the rule's dates again when it is a hold again", async () => {
    drawer({ mode: CREATE });
    type("Title", "MacLeod wedding");
    fireEvent.change(screen.getByLabelText("Commitment"), { target: { value: "viewing" } });
    expect(screen.queryByLabelText(DECISION)).toBeNull();
    expect(screen.queryByText(/^Decide by/u)).toBeNull();
    press("Add to the diary");
    await waitFor(() => { expect(createMock).toHaveBeenCalledTimes(1); });
    expect(createMock.mock.calls[0]?.[0]).toMatchObject({ kind: "viewing" });
    expect(createMock.mock.calls[0]?.[0]).not.toHaveProperty("decisionAt", expect.any(String));
    cleanup();
    drawer({ mode: CREATE });
    type(DECISION, "2027-01-21T16:30");
    fireEvent.change(screen.getByLabelText("Commitment"), { target: { value: "viewing" } });
    // A date typed before is not said beside a viewing's button.
    expect(screen.queryByText(/^Decide by/u)).toBeNull();
    fireEvent.change(screen.getByLabelText("Commitment"), { target: { value: "hold" } });
    expect(details()).toEqual(["2027-01-21T16:30", RULE.nextStep, "2027-01-19T12:00"]);
  });

  it("holds the form as it was sent while nobody knows what became of it, whatever the rule says by then", async () => {
    convertMock.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    const { again } = drawer();
    press("Hold the date");
    expect(await screen.findByRole("button", { name: "Ask again" })).toBeDefined();
    again({ holdRule: { ...SET, rule: { ...RULE, decideDays: 3, nextStepDaysBefore: 1, nextStep: "Write to them" } } });
    expect(details()).toEqual(BY_THE_RULE);
    // Nor is anything else said of where they came from.
    again({ holdRule: { kind: "unread" } });
    expect(details()).toEqual(BY_THE_RULE);
    expect(screen.getByText(FILLED_IN)).toBeDefined();
    await act(async () => { press("Ask again"); await Promise.resolve(); });
    expect(convertMock.mock.calls[1]?.[0]).toEqual(convertMock.mock.calls[0]?.[0]);
  });

  it("raises no keyboard over its button on a phone: the form takes focus, and no field in it", () => {
    const pointer = (kind: "coarse" | "fine"): void => {
      vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === `(pointer: ${kind})`, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    };
    pointer("coarse");
    drawer();
    expect(document.activeElement).toBe(screen.getByRole("dialog", { name: "Hold a date for this enquiry" }));
    cleanup();
    // One written straight into the Diary has its title still to be typed.
    drawer({ mode: CREATE });
    expect(document.activeElement).toBe(box("Title"));
    cleanup();
    pointer("fine");
    drawer();
    expect(document.activeElement).toBe(box("Title"));
    vi.unstubAllGlobals();
  });

  it("moves the dates nobody touched on with the day, for as long as the form is open", () => {
    const { again } = drawer({ nowMs: Date.parse("2027-01-03T23:55:00.000Z") });
    expect(details()).toEqual(BY_THE_RULE);
    again({ nowMs: Date.parse("2027-01-04T00:05:00.000Z") });
    expect(details()).toEqual(["2027-01-18T12:00", RULE.nextStep, "2027-01-15T12:00"]);
    type(DECISION, "2027-01-20T09:00");
    again({ nowMs: Date.parse("2027-01-05T00:05:00.000Z") });
    expect(details()).toEqual(["2027-01-20T09:00", RULE.nextStep, "2027-01-18T12:00"]);
  });

  it("keeps what became of a press beside the buttons, at the foot that is always in view", async () => {
    convertMock.mockRejectedValueOnce(new ApiError(409, "This enquiry is closed.", "ENQUIRY_CLOSED"));
    drawer();
    press("Hold the date");
    const said = await screen.findByRole("alert");
    const foot = screen.getByRole("button", { name: "Hold the date" }).closest(".diary-drawer-foot");
    expect(foot?.contains(said)).toBe(true);
    expect(foot?.closest(".diary-drawer")?.classList.contains("is-new")).toBe(true);
  });
});

describe("BookingDrawer, a new hold without a rule", () => {
  it("is the form it always was, for a venue with none and for an API older than the rule", () => {
    for (const holdRule of [null, { kind: "none" }] as const) {
      drawer({ holdRule });
      expect(details()).toEqual(["", "", ""]);
      expect(screen.getByText(NEEDS)).toBeDefined();
      expect(screen.queryByText(/venue's rule|Venue settings|^Decide by/u)).toBeNull();
      cleanup();
    }
  });

  it("tells whoever may set one that there can be one, once, with the way to it", () => {
    const { again } = drawer({ holdRule: { kind: "reading" }, holdRuleSetter: OWNER });
    expect(screen.queryByRole("link")).toBeNull();
    again({ holdRule: { kind: "none" }, holdRuleSetter: OWNER });
    const link = screen.getByRole("link", { name: "set it in Venue settings (opens in a new tab)" });
    expect([link.getAttribute("href"), link.getAttribute("target")]).toEqual(["/dashboard?view=settings#holds", "_blank"]);
    // It stays for as long as this form is open.
    again({ holdRule: { kind: "none" }, holdRuleSetter: OWNER, nowMs: Date.parse("2027-01-01T10:01:00.000Z") });
    expect(screen.getByRole("link")).toBeDefined();
    expect(window.localStorage.getItem(holdRuleToldKey(OWNER))).not.toBeNull();
    cleanup();
    drawer({ holdRule: { kind: "none" }, holdRuleSetter: OWNER });
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText(NEEDS)).toBeDefined();
  });

  it("does not push the note away from somebody who is writing it when the answer comes: they are told with the next hold", () => {
    const { again } = drawer({ holdRule: { kind: "reading" }, holdRuleSetter: OWNER });
    screen.getByLabelText("Notes").focus();
    again({ holdRule: { kind: "none" }, holdRuleSetter: OWNER });
    expect(screen.queryByRole("link")).toBeNull();
    expect(window.localStorage.getItem(holdRuleToldKey(OWNER))).toBeNull();
    cleanup();
    drawer({ holdRule: { kind: "none" }, holdRuleSetter: OWNER });
    expect(screen.getByRole("link")).toBeDefined();
  });

  it("does not use that once up on somebody who has a rule", () => {
    drawer({ holdRuleSetter: OWNER });
    expect(screen.queryByRole("link")).toBeNull();
    expect(window.localStorage.getItem(holdRuleToldKey(OWNER))).toBeNull();
  });
});

describe("BookingDrawer, a booking that is there already", () => {
  it("has its buttons where they always were, after its fields, and nothing of the rule's", () => {
    const hold: CalendarBookingEntry = {
      entryType: "booking", id: "00000000-0000-4000-8000-0000000000b1", spaceId: HALL, eventId: null, kind: "hold", status: "active", state: "hold",
      title: "MacLeod wedding", eventType: "wedding", startsAt: "2027-06-19T17:00:00.000Z", endsAt: "2027-06-19T23:00:00.000Z", rank: 1, jointFlag: false,
      decisionAt: "2027-01-20T12:00:00.000Z", ownerUserId: OWNER, ownerName: "Catherine Tait", nextAction: "Send the menus", nextActionDueAt: "2027-01-12T12:00:00.000Z",
      seriesId: null, notes: null,
    };
    drawer({ mode: { kind: "edit", booking: hold } });
    const save = screen.getByRole("button", { name: "Save changes" });
    expect(save.closest(".diary-drawer-foot")).toBeNull();
    expect(save.closest(".diary-drawer")?.classList.contains("is-new")).toBe(false);
    expect(details()).toEqual(["2027-01-20T12:00", "Send the menus", "2027-01-12T12:00"]);
    expect(screen.queryByText(/venue's rule for holds/u)).toBeNull();
  });
});
