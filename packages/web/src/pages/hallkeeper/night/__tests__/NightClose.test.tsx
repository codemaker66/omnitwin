import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import type { Night, WriteNightItem } from "@omnitwin/types";
import { memoryBackend, withBackend, type CacheBackend } from "../../../../lib/idb-cache.js";
import type { NightRow } from "../../../../lib/night-kept.js";
import { createNightOutbox, newNightPhoto, type NightOutbox, type NightSender } from "../../../../lib/night-outbox.js";
import { NIGHT_PHOTO_WAIT_MS, NOT_READY_IN_TIME, TOO_LARGE_A_PHOTOGRAPH, type NightPhotoMade } from "../../../../lib/night-photo.js";
import { DEVICE_WORDS, HOLD_WORDS } from "../../../../lib/night-words.js";
import { forgetUnsentWords } from "../../../../lib/unsent-words.js";
import { ELAINE, GRAHAM, signIn, type FloorPerson } from "../../../../test/floor-people.js";
import {
  checksApi, checksOf, dinner, DINNER, drinks, GRAND_HALL, HALL_CLOCK, lockupCheck, observationsApi, SATURDAY, supplierIn, suppliersApi, TWENTY_TO_ONE,
} from "../../../../test/night-board.js";
import { NO_LINE, nightVenue, refusal, type NightVenue } from "../../../../test/night-venue.js";
import type { BuildingChecksApi } from "../../lib/use-building-checks.js";
import type { SlotObservationsApi } from "../../lib/use-slot-observations.js";
import type { SupplierArrivalsApi } from "../../lib/use-supplier-arrivals.js";
import { NightClose, type NightBoard } from "../NightClose.js";
import { ANOTHER_LEFT_OUT } from "../night-drafts.js";
import { NOT_UNDER_ANOTHER_NAME } from "../NightThings.js";
import { useKeptNights } from "../use-kept-nights.js";
import { useNights } from "../use-nights.js";
import { NOT_TAKEN, PRESS_SETTLES_MS } from "../use-presses.js";

// ---------------------------------------------------------------------------
// The night's panel at 00:40 on a Saturday, as somebody presses their way
// through it. The outbox is the real one, over a device in the page's memory
// and a venue that keeps the night's promises (test/night-venue.ts); what the
// board records in its own ways is watched here and proved in its own suites.
// ---------------------------------------------------------------------------

const page = vi.hoisted((): {
  outbox: NightOutbox | null;
  read: (day: string) => Promise<Night>;
  picture: () => Promise<NightPhotoMade>;
} => ({
  outbox: null,
  read: () => Promise.reject(new Error("No night in this case.")),
  picture: () => Promise.reject(new Error("No picture in this case.")),
}));
vi.mock("../../../../lib/night-outbox.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../lib/night-outbox.js")>(),
  nightOutbox: () => page.outbox,
}));
vi.mock("../../../../api/night-close.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/night-close.js")>(),
  getNight: (_venueId: string, day: string) => page.read(day),
}));
vi.mock("../../../../lib/night-photo.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../lib/night-photo.js")>(),
  makeNightPhoto: () => page.picture(),
}));
// A night that the board has gone past reads its rooms by itself.
vi.mock("../../../../api/observations.js", () => ({
  listVenueObservations: () => Promise.resolve([]),
  recordVenueObservation: () => Promise.reject(new Error("not in this test")),
}));
vi.mock("../../../../lib/requests-live.js", () => ({ subscribeRequestsLive: () => () => undefined, listensForFloorRequests: () => true }));

const HALL = ELAINE.venueId;
const CHAIR = "00000000-0000-4000-8000-000000000101";
const BAND = "00000000-0000-4000-8000-0000000000f1";
const DONE = "2027-06-05T22:45:00.000Z";

let venue: NightVenue;
/** What the venue knows of the night beside what is written on it. */
let facts: Partial<Night>;

const laid = (night: Night): Night => ({ ...night, ...facts });

function outboxOver(durable: boolean, device: CacheBackend = memoryBackend()): NightOutbox {
  const { sender } = venue;
  const laidSender: NightSender = {
    ...sender,
    read: (...ask) => sender.read(...ask).then(laid),
    writeItem: (...ask) => sender.writeItem(...ask).then(laid),
    removeItem: (...ask) => sender.removeItem(...ask).then(laid),
    lastGuest: (...ask) => sender.lastGuest(...ask).then(laid),
    close: (...ask) => sender.close(...ask).then(laid),
    reopen: (...ask) => sender.reopen(...ask).then(laid),
  };
  return createNightOutbox({ store: withBackend<NightRow>(device, durable), sender: laidSender, alone: (work) => work(), answerWithinMs: 25, photoStallsMs: 25 });
}

/** What was sent about the night, in the order it arrived. */
const arrived = (about: string): readonly string[] => venue.arrived.filter((one) => one.startsWith(about));

const IDLE: NightBoard = { observations: observationsApi(), checks: null, suppliers: null, roomNames: new Map() };

interface OnBoard { readonly person?: FloorPerson; readonly last?: boolean; readonly office?: boolean; readonly board?: Partial<NightBoard> }

/** Where a press leads on the site. */
const Address = (): ReactElement => <output data-testid="address">{useLocation().pathname}</output>;

/** The panel as the board holds it. */
function Board({ person = ELAINE, last = false, office = false, board = {} }: OnBoard): ReactElement {
  const nights = useNights(HALL, [SATURDAY], true);
  useKeptNights(HALL, nights, true, true);
  return (
    <MemoryRouter>
      <NightClose
        venueId={HALL} day={SATURDAY} last={last} nights={nights} person={person} office={office} clock={HALL_CLOCK} nowMs={TWENTY_TO_ONE} board={{ ...IDLE, ...board }}
      />
      <Address />
    </MemoryRouter>
  );
}

/** Opens the night and waits until it has been read. */
async function open(props: OnBoard = {}): Promise<ReturnType<typeof render>> {
  const shown = render(<Board {...props} />);
  await waitFor(() => { expect(screen.queryByText("Reading the night…")).toBeNull(); });
  return shown;
}

/** For half a second a second tap of the same finger is no press on what has come under it. */
const handSettles = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, PRESS_SETTLES_MS); });

/** The same by the test's own hand: the clock that tells a second tap from a press stands still until it is moved. */
function handClock(): (ms: number) => void {
  let now = 1_000_000;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  onTestFinished(() => { clock.mockRestore(); });
  return (ms) => { now += ms; };
}

/** Whatever a press would have set going has begun by now. */
const nothingMore = (): Promise<void> => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });

/** The account, sentence by sentence. */
const sentences = (): readonly (string | null)[] => [...document.querySelectorAll(".night-account .night-words")].map((line) => line.textContent);
const button = (name: string | RegExp): HTMLElement => screen.getByRole("button", { name });

/** A press as a person makes one: the keyboard comes to the button first. */
function press(name: string | RegExp): void {
  const pressed = button(name);
  act(() => { pressed.focus(); });
  fireEvent.click(pressed);
}

/** What a phone's camera hands to the open form. */
const photographs = (count = 1, from = "Take a photograph"): void => {
  const files = Array.from({ length: count }, (_, index) => new File(["large"], `chair-${String(index + 1)}.jpg`, { type: "image/jpeg" }));
  fireEvent.change(screen.getByLabelText(from), { target: { files } });
};

/** The next photograph takes its time to be made small, and is what is said here once it is. */
function slowPhotograph(): (made: NightPhotoMade) => Promise<void> {
  let done: (made: NightPhotoMade) => void = () => undefined;
  page.picture = () => new Promise((resolve) => { done = resolve; });
  return (made) => act(async () => {
    done(made);
    await Promise.resolve();
  });
}
const SMALL: NightPhotoMade = { ok: true, photo: new Blob(["small"], { type: "image/jpeg" }) };
const TOO_LARGE: NightPhotoMade = { ok: false, words: TOO_LARGE_A_PHOTOGRAPH };

const type = (label: string, value: string): void => { fireEvent.change(screen.getByLabelText(label), { target: { value } }); };

/** Something happens on the night from elsewhere, and the board reads it again. */
async function meanwhile(who: FloorPerson, does: (sender: NightSender) => Promise<unknown>): Promise<void> {
  venue.signedIn = who;
  await does(venue.sender);
  venue.signedIn = ELAINE;
  act(() => { window.dispatchEvent(new Event("online")); });
}

/** What was pressed has been sent once, and nothing answered: only then is a line that comes back a second try. */
async function triedInVain(): Promise<void> {
  expect(await screen.findByText(HOLD_WORDS["no-answer"])).toBeTruthy();
}

function chair(words: string, revision: number | null): WriteNightItem {
  return { kind: "damage", words, quantity: null, bookingId: DINNER, spaceId: GRAND_HALL, photoIds: [], writtenAt: "2027-06-05T22:00:00.000Z", revision };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: TWENTY_TO_ONE });
  signIn(ELAINE);
  venue = nightVenue(ELAINE);
  facts = { rooms: [dinner({ doneAt: DONE }), drinks({ doneAt: "2027-06-05T19:05:00.000Z", cleanedAt: "2027-06-05T19:30:00.000Z" })] };
  page.outbox = outboxOver(true);
  page.read = (day) => (venue.line === "down" ? Promise.reject(NO_LINE) : Promise.resolve(laid(venue.night(day))));
  page.picture = () => Promise.resolve({ ok: true, photo: new Blob(["small"], { type: "image/jpeg" }) });
  // Nothing is drawn here: a picture only needs an address of its own.
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:picture");
  vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined);
});

afterEach(() => {
  cleanup();
  forgetUnsentWords();
  signIn(null);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("the night in sentences", () => {
  it("has under each sentence that lacks something the one press that completes it, and nothing under the others", async () => {
    const lockup = [lockupCheck("shutter", "Bar shutter", { mark: { doneAt: DONE, doneByUserId: null, doneByName: "Graham" } }), lockupCheck("alarm", "Alarm"), lockupCheck("windows", "Windows shut")];
    await open({ board: { checks: checksApi(checksOf(lockup)), suppliers: suppliersApi([supplierIn(BAND, "The Ceilidh Band")]) } });
    expect(sentences()).toEqual([
      "When the last guest left is not recorded.",
      "The Saloon is done and cleaned.",
      "The Grand Hall is done. Nobody has said that it is cleaned.",
      "The Ceilidh Band is still marked in.",
      "1 of 3 lock-up checks is ticked.",
    ]);
    expect(button("Grand Hall: cleaned").textContent).toBe("Cleaned");
    expect(screen.queryByRole("button", { name: /^Saloon:/u })).toBeNull();
    expect(button("The Ceilidh Band: gone").textContent).toBe("Gone");
    // The ticked one is not listed again.
    expect(within(screen.getByRole("list", { name: "Lock-up checks" })).getAllByRole("listitem").map((check) => check.textContent)).toEqual(["Alarm", "Windows shut"]);
  });

  it("reads as a finished paragraph once nothing is missing, with only the close left", async () => {
    facts = { rooms: [dinner({ doneAt: DONE, cleanedAt: "2027-06-05T23:10:00.000Z" })], lastGuest: { leftAt: "2027-06-05T22:40:00.000Z", saidByName: "Graham" }, lockup: { ticked: 6, of: 6 } };
    const { rerender } = await open();
    expect(sentences()).toEqual(["The last guest left at 23:40.", "The Grand Hall is done and cleaned.", "The lock-up is ticked, 6 of 6."]);
    expect(screen.getAllByRole("button").map((one) => one.textContent)).toEqual(["Change", "Something used", "Something damaged", "About the building", "Close the night"]);
    expect(screen.getByText("The office reads this in the morning.")).toBeTruthy();
    // In the morning itself it is what the office reads next.
    rerender(<Board last />);
    expect(screen.getByText("The office reads this next.")).toBeTruthy();
  });
});

describe("what completes a sentence", () => {
  it("takes Done and then Cleaned, one press each, however often either is tapped", async () => {
    facts = { rooms: [dinner()] };
    const record = vi.fn<SlotObservationsApi["record"]>((_bookingId, kind) => {
      facts = { rooms: [dinner(kind === "done" ? { doneAt: DONE } : { doneAt: DONE, cleanedAt: DONE })] };
      return Promise.resolve("sent");
    });
    await open({ board: { observations: observationsApi([], record) } });
    press("Grand Hall: done");
    fireEvent.click(button("Grand Hall: done"));
    expect(await screen.findByRole("button", { name: "Grand Hall: cleaned" })).toBeTruthy();
    expect(record.mock.calls).toEqual([[DINNER, "done"]]);
    // The keyboard is at the sentence that the press completed.
    expect(document.activeElement?.getAttribute("data-focus")).toBe(`room:${GRAND_HALL}`);
    await handSettles();
    press("Grand Hall: cleaned");
    await waitFor(() => { expect(sentences()).toContain("The Grand Hall is done and cleaned."); });
    expect(record.mock.calls).toEqual([[DINNER, "done"], [DINNER, "cleaned"]]);
    expect(document.activeElement?.getAttribute("data-focus")).toBe("rooms:done");
  });

  it("says of a room's press that it only waits here, and that it is recorded once the venue has it", async () => {
    facts = { rooms: [dinner()] };
    await open({ board: { observations: observationsApi([], () => Promise.resolve("queued")) } });
    press("Grand Hall: done");
    expect(await screen.findByText("Grand Hall: done here, not sent yet.")).toBeTruthy();
    expect(screen.queryByText("Grand Hall: done.")).toBeNull();
    facts = { rooms: [dinner({ doneAt: DONE })] };
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(await screen.findByText("Grand Hall: done.")).toBeTruthy();
    expect(screen.queryByText("Grand Hall: done here, not sent yet.")).toBeNull();
  });

  it("says at the press why a room was not recorded", async () => {
    await open({ board: { observations: observationsApi([], () => Promise.reject(new Error("This booking has moved."))) } });
    press("Grand Hall: cleaned");
    expect(await screen.findByText("Couldn’t record cleaned: This booking has moved.")).toBeTruthy();
  });

  it("offers a likely time for the last guest, says where it comes from, and saves nothing until it is pressed", async () => {
    await open();
    const field = screen.getByLabelText<HTMLInputElement>("When the last guest left");
    expect(field.value).toBe("23:45");
    expect(screen.getByText("Suggested: 23:45, from when the Grand Hall was done.")).toBeTruthy();
    expect(arrived("guest")).toEqual([]);
    press("Save");
    fireEvent.click(button("Save"));
    expect(await screen.findByText("The last guest left at 23:45.")).toBeTruthy();
    await waitFor(() => { expect(arrived("guest")).toEqual(["guest 22:45"]); });
    // Saved, it is a sentence with a way to change it.
    press("Change when the last guest left");
    expect(document.activeElement).toBe(screen.getByLabelText("When the last guest left"));
    type("When the last guest left", "23:50");
    expect(screen.getByText("Not saved yet.")).toBeTruthy();
    press("Save");
    expect(await screen.findByText("The last guest left at 23:50.")).toBeTruthy();
    await waitFor(() => { expect(arrived("guest")).toEqual(["guest 22:45", "guest 22:50"]); });
  });

  it("does not take a time that has not come yet, and says so", async () => {
    await open();
    type("When the last guest left", "02:00");
    press("Save");
    expect(await screen.findByText("02:00 has not come yet.")).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("When the last guest left").value).toBe("02:00");
    expect(arrived("guest")).toEqual([]);
  });

  it("asks for no time before anything has begun, and has no empty box for it", async () => {
    facts = { rooms: [dinner({ startsAt: "2027-06-06T01:00:00.000Z", endsAt: "2027-06-06T02:00:00.000Z" })] };
    await open();
    expect(screen.queryByLabelText("When the last guest left")).toBeNull();
    press("Write when the last guest left");
    expect(document.activeElement).toBe(screen.getByLabelText("When the last guest left"));
  });

  it("ticks a check once, and keeps it in its place until the last is ticked", async () => {
    const alarm = lockupCheck("alarm", "Alarm");
    const windows = lockupCheck("windows", "Windows shut");
    const tick = vi.fn<BuildingChecksApi["tick"]>(() => Promise.resolve("saved"));
    const { rerender } = await open({ board: { checks: checksApi(checksOf([alarm, windows]), tick) } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Alarm" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Alarm" }));
    expect(await screen.findByText("Alarm: ticked.")).toBeTruthy();
    expect(tick.mock.calls).toEqual([[alarm, true]]);
    const ticked = lockupCheck("alarm", "Alarm", { mark: { doneAt: DONE, doneByUserId: ELAINE.id, doneByName: "Elaine" } });
    rerender(<Board board={{ checks: checksApi(checksOf([ticked, windows]), tick) }} />);
    expect(sentences()).toContain("1 of 2 lock-up checks is ticked.");
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Alarm" }).checked).toBe(true);
  });

  it("marks a supplier gone, and says in the board's own words why one could not be", async () => {
    const band = supplierIn(BAND, "The Ceilidh Band");
    const step = vi.fn<SupplierArrivalsApi["step"]>(() => Promise.resolve("failed"));
    const failures = new Map([[BAND, "Couldn’t mark The Ceilidh Band gone: no clear answer came back."]]);
    await open({ board: { suppliers: suppliersApi([band], step, { failures }) } });
    press("The Ceilidh Band: gone");
    fireEvent.click(button("The Ceilidh Band: gone"));
    expect(await screen.findByText("Couldn’t mark The Ceilidh Band gone: no clear answer came back.")).toBeTruthy();
    expect(step.mock.calls).toEqual([[band, "left"]]);
  });

  it("takes no second tap of one finger on the button that has come under it: Cleaned after Done, and the next supplier", async () => {
    const pass = handClock();
    facts = { rooms: [dinner()] };
    const record = vi.fn<SlotObservationsApi["record"]>((_bookingId, kind) => {
      facts = { rooms: [dinner(kind === "done" ? { doneAt: DONE } : { doneAt: DONE, cleanedAt: DONE })] };
      return Promise.resolve("sent");
    });
    const band = supplierIn(BAND, "The Ceilidh Band");
    const piper = supplierIn(CHAIR, "The Piper");
    const step = vi.fn<SupplierArrivalsApi["step"]>(() => Promise.resolve("saved"));
    await open({ board: { observations: observationsApi([], record), suppliers: suppliersApi([band, piper], step) } });
    press("Grand Hall: done");
    fireEvent.click(await screen.findByRole("button", { name: "Grand Hall: cleaned" }));
    await nothingMore();
    expect(record.mock.calls).toEqual([[DINNER, "done"]]);
    pass(PRESS_SETTLES_MS);
    press("Grand Hall: cleaned");
    await waitFor(() => { expect(record.mock.calls).toEqual([[DINNER, "done"], [DINNER, "cleaned"]]); });
    press("The Ceilidh Band: gone");
    expect(await screen.findByText("The Ceilidh Band: marked gone.")).toBeTruthy();
    fireEvent.click(button("The Piper: gone"));
    await nothingMore();
    expect(step.mock.calls).toEqual([[band, "left"]]);
    pass(PRESS_SETTLES_MS);
    press("The Piper: gone");
    await waitFor(() => { expect(step.mock.calls).toEqual([[band, "left"], [piper, "left"]]); });
  });

  it("keeps a time for the last guest that was typed again while the first was on its way", async () => {
    await open();
    type("When the last guest left", "23:50");
    press("Save");
    type("When the last guest left", "23:55");
    expect(await screen.findByText("The last guest left at 23:50.")).toBeTruthy();
    await waitFor(() => { expect(button("Save").getAttribute("aria-busy")).toBe("false"); });
    expect(screen.getByLabelText<HTMLInputElement>("When the last guest left").value).toBe("23:55");
    expect(screen.getByText("Not saved yet.")).toBeTruthy();
    press("Save");
    expect(await screen.findByText("The last guest left at 23:55.")).toBeTruthy();
    await waitFor(() => { expect(arrived("guest")).toEqual(["guest 22:50", "guest 22:55"]); });
    expect(venue.night(SATURDAY).lastGuest?.leftAt).toBe("2027-06-05T22:55:00.000Z");
  });

  it("does not write over a time that a colleague recorded while this one was being typed", async () => {
    await open();
    type("When the last guest left", "23:50");
    await meanwhile(GRAHAM, (sender) => sender.lastGuest(HALL, SATURDAY, { leftAt: "2027-06-05T22:55:00.000Z", was: null, writtenAt: DONE }));
    expect(await screen.findByText("The last guest left at 23:55.")).toBeTruthy();
    press("Save");
    expect(await screen.findByRole("group", { name: "Not taken by the venue: The last guest left at 23:50." })).toBeTruthy();
    expect(venue.night(SATURDAY).lastGuest).toEqual({ leftAt: "2027-06-05T22:55:00.000Z", saidByName: "Graham" });
  });

  it("asks for that night's own checks, and for none that has left the list", async () => {
    facts = { ...facts, lockup: { ticked: 0, of: 1 } };
    const gas = lockupCheck("gas", "Gas off", { retired: true });
    const windows = lockupCheck("windows", "Windows shut");
    const { rerender } = await open({ board: { checks: checksApi(checksOf([gas, windows])) } });
    expect(within(screen.getByRole("list", { name: "Lock-up checks" })).getAllByRole("listitem").map((check) => check.textContent)).toEqual(["Windows shut"]);
    // The board has gone on to the next day, and has that day's list.
    rerender(<Board board={{ checks: checksApi(checksOf([windows], "2027-06-06")) }} />);
    expect(screen.queryByRole("list", { name: "Lock-up checks" })).toBeNull();
  });

  it("takes no tick of a check that the board is ticking already", async () => {
    const alarm = lockupCheck("alarm", "Alarm");
    const tick = vi.fn<BuildingChecksApi["tick"]>(() => Promise.resolve("saved"));
    await open({ board: { checks: checksApi(checksOf([alarm]), tick, { busy: new Set(["alarm"]) }) } });
    const box = screen.getByRole("checkbox", { name: "Alarm" });
    expect(box.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(box);
    await nothingMore();
    expect(tick).not.toHaveBeenCalled();
  });
});

describe("something used, damaged or to be told", () => {
  it("opens the form with the keyboard in it, and adds one thing however often Add is tapped", async () => {
    await open();
    press("Something used");
    expect(document.activeElement).toBe(screen.getByLabelText("What was used"));
    type("What was used", "candles");
    fireEvent.click(button("One more"));
    fireEvent.click(button("One more"));
    fireEvent.click(button("One more"));
    fireEvent.click(button("One fewer"));
    expect(screen.getByLabelText<HTMLInputElement>(/^How many/u).value).toBe("2");
    const add = button("Add");
    act(() => { add.focus(); });
    fireEvent.click(add);
    fireEvent.click(add);
    expect(await screen.findByText("Used: 2 × candles, in the Grand Hall, Hammermen dinner.")).toBeTruthy();
    expect(arrived("thing")).toEqual(["thing candles"]);
    expect(screen.queryByLabelText("What was used")).toBeNull();
    expect(document.activeElement).toBe(button("Something used"));
    expect(await screen.findByText("Added to the night.")).toBeTruthy();
  });

  it("says what it still wants instead of adding nothing", async () => {
    await open();
    press("Something damaged");
    press("Add");
    expect(screen.getByText("Write what was damaged first.")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText("What was damaged"));
    expect(arrived("thing")).toEqual([]);
  });

  it("asks which booking only where the night had more than one, with the likeliest chosen and none of them possible", async () => {
    await open();
    press("Something used");
    const which = screen.getByLabelText<HTMLSelectElement>("Which booking");
    expect([...which.options].map((option) => option.textContent)).toEqual(["Hammermen dinner, Grand Hall", "Drinks, Saloon", "None of them"]);
    expect(which.value).toBe(DINNER);
    fireEvent.change(which, { target: { value: "" } });
    type("What was used", "candles");
    press("Add");
    expect(await screen.findByText("Used: candles.")).toBeTruthy();
    cleanup();
    facts = { rooms: [dinner({ doneAt: DONE })] };
    await open();
    press("Something used");
    expect(screen.queryByLabelText("Which booking")).toBeNull();
  });

  it("takes photographs of what is damaged, six at most and said, each to be taken off again", async () => {
    await open();
    press("Something damaged");
    const pictures = Array.from({ length: 7 }, (_, index) => new File(["large"], `${String(index)}.jpg`, { type: "image/jpeg" }));
    const camera = screen.getByLabelText<HTMLInputElement>("Take a photograph");
    expect([camera.accept, camera.getAttribute("capture"), camera.multiple]).toEqual(["image/jpeg,image/png,image/webp", "environment", true]);
    fireEvent.change(camera, { target: { files: pictures } });
    expect(await screen.findByText("One thing can have 6 photographs at most, so 1 was left out.")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Photographs" })).getAllByRole("listitem")).toHaveLength(6);
    expect(screen.getByText("That is 6, the most one thing can have.")).toBeTruthy();
    press("Take off photograph 1");
    expect(within(screen.getByRole("list", { name: "Photographs" })).getAllByRole("listitem")).toHaveLength(5);
    type("What was damaged", "a gilt chair");
    press("Add");
    expect(await screen.findByText("Damaged: a gilt chair, in the Grand Hall, Hammermen dinner, 5 photographs.")).toBeTruthy();
    expect(venue.photos.size).toBe(5);
  });

  it("keeps a thing whose photograph could not be stored, and lets it go without", async () => {
    await open();
    press("Something damaged");
    fireEvent.change(screen.getByLabelText("Take a photograph"), { target: { files: [new File(["large"], "chair.jpg", { type: "image/jpeg" })] } });
    expect(await screen.findByRole("button", { name: "Take off photograph 1" })).toBeTruthy();
    type("What was damaged", "a gilt chair");
    venue.nextPhoto(refusal(503, "NIGHT_PHOTO_NOT_STORED"));
    press("Add");
    expect(await screen.findByText(HOLD_WORDS.photograph)).toBeTruthy();
    expect(sentences()).toContain("Damaged: a gilt chair, in the Grand Hall, Hammermen dinner, 1 photograph, waiting to send.");
    expect(arrived("thing")).toEqual([]);
    press("Send it without photographs");
    expect(await screen.findByText("Damaged: a gilt chair, in the Grand Hall, Hammermen dinner.")).toBeTruthy();
    expect(screen.queryByText(HOLD_WORDS.photograph)).toBeNull();
  });

  it("asks before it takes a thing away, in its place, with the answer that keeps it first", async () => {
    await venue.sender.writeItem(HALL, SATURDAY, CHAIR, chair("a gilt chair", null));
    await open();
    press(/^Take away: Damaged: a gilt chair/u);
    expect(screen.getByText("Take this away?")).toBeTruthy();
    expect(document.activeElement).toBe(button("Keep it"));
    press("Keep it");
    expect(document.activeElement).toBe(button(/^Take away: Damaged: a gilt chair/u));
    press(/^Take away: Damaged: a gilt chair/u);
    press("Take it away");
    fireEvent.click(button("Take it away"));
    await waitFor(() => { expect(sentences().some((line) => line?.startsWith("Damaged:") === true)).toBe(false); });
    expect(arrived("remove")).toEqual(["remove"]);
  });

  it("lets nobody of the floor change a colleague's words, and the office everybody's", async () => {
    venue.signedIn = GRAHAM;
    await venue.sender.writeItem(HALL, SATURDAY, CHAIR, chair("a gilt chair", null));
    venue.signedIn = ELAINE;
    await open();
    expect(sentences()).toContain("Damaged: a gilt chair, in the Grand Hall, Hammermen dinner.");
    expect(screen.queryByRole("button", { name: /^Change: Damaged/u })).toBeNull();
    cleanup();
    await open({ office: true });
    expect(button(/^Change: Damaged: a gilt chair/u)).toBeTruthy();
  });

  it("lets nobody of the floor change even their own words once the office has decided on them", async () => {
    await venue.sender.writeItem(HALL, SATURDAY, CHAIR, chair("a gilt chair", null));
    facts = { ...facts, items: venue.night(SATURDAY).items.map((item) => ({ ...item, decided: true })) };
    await open();
    expect(sentences()).toContain("Damaged: a gilt chair, in the Grand Hall, Hammermen dinner.");
    expect([/^Change: Damaged/u, /^Take away: Damaged/u].map((name) => screen.queryByRole("button", { name }))).toEqual([null, null]);
    cleanup();
    await open({ office: true });
    expect(button(/^Change: Damaged: a gilt chair/u)).toBeTruthy();
  });

  it("offers no change of a thing that is taken away here and not sent yet", async () => {
    await venue.sender.writeItem(HALL, SATURDAY, CHAIR, chair("a gilt chair", null));
    await open();
    venue.line = "down";
    press(/^Take away: Damaged: a gilt chair/u);
    press("Take it away");
    await waitFor(() => { expect(sentences()).toContain("Damaged: a gilt chair, in the Grand Hall, Hammermen dinner, taken away, waiting to send."); });
    expect(screen.queryByRole("button", { name: /^(?:Change|Take away): Damaged/u })).toBeNull();
  });

  it("takes away what is changed here and not sent as this device has it, and not as the venue had it before", async () => {
    await venue.sender.writeItem(HALL, SATURDAY, CHAIR, chair("a gilt chair", null));
    await open();
    venue.line = "down";
    press(/^Change: Damaged: a gilt chair/u);
    type("What was damaged", "two gilt chairs");
    press("Save the change");
    await waitFor(() => { expect(sentences()).toContain("Damaged: two gilt chairs, in the Grand Hall, Hammermen dinner, waiting to send."); });
    await triedInVain();
    const { outbox } = page;
    if (outbox === null) throw new Error("No outbox in this case.");
    const takeAway = vi.spyOn(outbox, "takeAway");
    press(/^Take away: Damaged: two gilt chairs/u);
    press("Take it away");
    await waitFor(() => { expect(takeAway.mock.calls).toEqual([[{ venueId: HALL, day: SATURDAY }, { itemId: CHAIR, from: null, words: "two gilt chairs" }]]); });
  });

  it("keeps the words typed about a thing that a colleague has taken away, and says so at every press", async () => {
    await venue.sender.writeItem(HALL, SATURDAY, CHAIR, chair("a gilt chair", null));
    await open();
    press(/^Change: Damaged: a gilt chair/u);
    type("What was damaged", "a gilt chair, one leg");
    await meanwhile(GRAHAM, (sender) => sender.removeItem(HALL, SATURDAY, CHAIR, { revision: 1, removedAt: DONE }));
    expect(await screen.findByText("This is not on the night any more, or not yours to change now. What you typed is still here.")).toBeTruthy();
    expect(screen.getByLabelText<HTMLTextAreaElement>("What was damaged").value).toBe("a gilt chair, one leg");
    press("Save the change");
    const said = await screen.findByRole("group", { name: /^Not taken by the venue: Damaged: a gilt chair, one leg/u });
    expect(said.textContent).toContain("Graham took this away since you opened it.");
    fireEvent.click(within(said).getByRole("button", { name: /^Write it as a new one/u }));
    await waitFor(() => { expect(venue.night(SATURDAY).items.map((item) => item.words)).toEqual(["a gilt chair, one leg"]); });
  });
});

describe("what is typed and not added", () => {
  it("stays through another form, and is said beside the close until it is added", async () => {
    await open();
    press("Something damaged");
    type("What was damaged", "broken glass");
    press("Something used");
    expect(button("Something damaged not added yet")).toBeTruthy();
    expect(screen.getByText("You have not added: “broken glass”.")).toBeTruthy();
    press("Add it: “broken glass”.");
    expect(await screen.findByText("Damaged: broken glass, in the Grand Hall, Hammermen dinner.")).toBeTruthy();
    expect(screen.queryByText("You have not added: “broken glass”.")).toBeNull();
  });

  it("is still there when somebody left half way and comes back, and takes the keyboard from nobody", async () => {
    const { unmount } = await open();
    press("Something damaged");
    type("What was damaged", "half a sen");
    unmount();
    await open();
    expect(screen.getByLabelText<HTMLTextAreaElement>("What was damaged").value).toBe("half a sen");
    expect(document.activeElement).toBe(document.body);
  });

  it("is said when the night is closed with it, and stays to be added", async () => {
    await open();
    press("Something damaged");
    type("What was damaged", "broken glass");
    press("Close the night");
    expect(await screen.findByText("Closed at 00:40 by Elaine.")).toBeTruthy();
    expect(screen.getByText("You have not added: “broken glass”.")).toBeTruthy();
    expect(screen.getByLabelText<HTMLTextAreaElement>("What was damaged").value).toBe("broken glass");
  });

  it("is said too where it is the time of the last guest", async () => {
    await open();
    type("When the last guest left", "23:50");
    expect(screen.queryByText(/^You have not saved when/u)).toBeNull();
    press("Close the night");
    expect(await screen.findByText("Closed at 00:40 by Elaine.")).toBeTruthy();
    expect(screen.getByText("You have not saved when the last guest left: 23:50.")).toBeTruthy();
    expect(arrived("guest")).toEqual([]);
  });

  it("is opened to be finished where it is sent from beside the close and still lacks its words", async () => {
    await open();
    press("Something damaged");
    photographs();
    expect(await screen.findByRole("button", { name: "Take off photograph 1" })).toBeTruthy();
    press("Something damaged");
    expect(screen.queryByLabelText("What was damaged")).toBeNull();
    press(/^Add it: a photograph/u);
    expect(document.activeElement).toBe(screen.getByLabelText("What was damaged"));
    expect(button("Take off photograph 1")).toBeTruthy();
    await nothingMore();
    expect(arrived("thing")).toEqual([]);
  });
});

describe("a photograph that is still being made small", () => {
  const WITH_IT = "Damaged: a gilt chair, in the Grand Hall, Hammermen dinner, 1 photograph.";
  const WITHOUT_IT = "Damaged: a gilt chair, in the Grand Hall, Hammermen dinner.";
  const NOT_YET = "It has not gone yet, because a photograph could not be kept with it. Press again to send it without that one.";

  it.each([
    { from: "its form", add: "Add", away: false },
    { from: "beside the close, its form put away", add: "Add it: “a gilt chair”.", away: true },
  ])("is waited for by its thing, sent from $from", async ({ add, away }) => {
    const made = slowPhotograph();
    await open();
    press("Something damaged");
    photographs();
    type("What was damaged", "a gilt chair");
    if (away) press("Something used");
    press(add);
    fireEvent.click(button(add));
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
    expect(button(add).getAttribute("aria-busy")).toBe("true");
    expect(screen.getByText("Making the photograph small enough to send…")).toBeTruthy();
    expect(venue.arrived.filter((one) => one !== "read")).toEqual([]);
    await made(SMALL);
    expect(await screen.findByText(WITH_IT)).toBeTruthy();
    expect(arrived("thing")).toEqual(["thing a gilt chair"]);
    expect(venue.photos.size).toBe(1);
  });

  it("leaves its thing as it stood when Add was pressed, whatever is typed before it is made, also in a panel opened again", async () => {
    const GOES = "Adding it as it stands here, once its photograph is ready…";
    const made = slowPhotograph();
    const { unmount } = await open();
    press("Something damaged");
    photographs();
    await made(SMALL);
    photographs(1, "Take another");
    type("What was damaged", "a gilt chair");
    expect(screen.queryByText(GOES)).toBeNull();
    press("Add");
    /** She begins on the next thing: the form holds still, and is marked so. */
    const holdsStill = (): void => {
      const field = screen.getByLabelText<HTMLTextAreaElement>("What was damaged");
      type("What was damaged", "a wine gl");
      fireEvent.change(screen.getByLabelText("Which booking"), { target: { value: "" } });
      const keyboard = document.activeElement;
      fireEvent.click(button("Take off photograph 1"));
      // Nothing was taken off, so the keyboard stays where it was too.
      expect(document.activeElement).toBe(keyboard);
      expect([field.value, field.getAttribute("aria-disabled")]).toEqual(["a gilt chair", "true"]);
      expect(fireEvent.click(screen.getByLabelText("Take another"))).toBe(false);
    };
    holdsStill();
    expect(screen.getByText(GOES).closest('[role="status"]')).toBeTruthy();
    unmount();
    await open();
    holdsStill();
    expect(screen.getByText(GOES)).toBeTruthy();
    await made(SMALL);
    expect(await screen.findByText("Damaged: a gilt chair, in the Grand Hall, Hammermen dinner, 2 photographs.")).toBeTruthy();
    expect(arrived("thing")).toEqual(["thing a gilt chair"]);
    // The next one begins empty, and is a thing of its own.
    press("Something damaged");
    type("What was damaged", "a wine glass");
    press("Add");
    await waitFor(() => { expect(venue.night(SATURDAY).items.map((item) => [item.words, item.photos.length])).toEqual([["a gilt chair", 2], ["a wine glass", 0]]); });
  });

  it("gives its form back to be typed in where it could not be kept, or where it is not waited for any longer", async () => {
    await venue.sender.writeItem(HALL, SATURDAY, CHAIR, chair("a gilt chair", null));
    const made = slowPhotograph();
    await open();
    press(/^Change: Damaged: a gilt chair/u);
    photographs(2);
    type("What was damaged", "a gilt chair, one leg");
    press("Save the change");
    expect(screen.getByText("Saving the change as it stands here, once its photographs are ready…")).toBeTruthy();
    await made(TOO_LARGE);
    await made(TOO_LARGE);
    expect(await screen.findByText("It has not gone yet, because 2 photographs could not be kept with it. Press again to send it without those.")).toBeTruthy();
    expect(screen.queryByText(/as it stands here/u)).toBeNull();
    type("What was damaged", "a gilt chair, two legs");
    photographs();
    press("Save the change");
    press("Leave it as it was");
    expect(await screen.findByText("Left as it was.")).toBeTruthy();
    await made(SMALL);
    expect(venue.night(SATURDAY).items.map((item) => item.words)).toEqual(["a gilt chair"]);
  });

  it("is with its form when the night is opened again, and is said before that", async () => {
    const made = slowPhotograph();
    const { unmount } = await open();
    press("Something damaged");
    photographs();
    press("Something used");
    expect(screen.getByText("You have not added: a photograph, with no words yet")).toBeTruthy();
    unmount();
    await made(SMALL);
    await open();
    press("Something damaged not added yet");
    expect(button("Take off photograph 1")).toBeTruthy();
  });

  it("is told of where it could not be kept, before its thing goes without it", async () => {
    const made = slowPhotograph();
    await open();
    press("Something damaged");
    photographs();
    type("What was damaged", "a gilt chair");
    press("Something used");
    press("Add it: “a gilt chair”.");
    await made(TOO_LARGE);
    expect(await screen.findByText(`${TOO_LARGE_A_PHOTOGRAPH} ${NOT_YET}`)).toBeTruthy();
    expect(arrived("thing")).toEqual([]);
    press("Add it: “a gilt chair”.");
    expect(await screen.findByText(WITHOUT_IT)).toBeTruthy();
  });

  it("is told of in the open form too, and its thing waits for a second press", async () => {
    const made = slowPhotograph();
    await open();
    press("Something damaged");
    photographs();
    type("What was damaged", "a gilt chair");
    press("Add");
    await made(TOO_LARGE);
    expect(await screen.findByText(NOT_YET)).toBeTruthy();
    expect(screen.getByText(TOO_LARGE_A_PHOTOGRAPH)).toBeTruthy();
    expect(arrived("thing")).toEqual([]);
    press("Add");
    expect(await screen.findByText(WITHOUT_IT)).toBeTruthy();
  });

  it("is given up after half a minute where it never comes, and its thing can go without it then", async () => {
    page.picture = () => new Promise(() => undefined);
    await open();
    press("Something damaged");
    type("What was damaged", "a gilt chair");
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: TWENTY_TO_ONE });
    photographs();
    press("Add");
    await act(async () => { await vi.advanceTimersByTimeAsync(NIGHT_PHOTO_WAIT_MS - 1); });
    expect(button("Add").getAttribute("aria-busy")).toBe("true");
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    // The page's own clock runs again.
    vi.useFakeTimers({ toFake: ["Date"], now: TWENTY_TO_ONE });
    expect(await screen.findByText(NOT_YET)).toBeTruthy();
    expect(screen.getByText(NOT_READY_IN_TIME)).toBeTruthy();
    expect(arrived("thing")).toEqual([]);
    press("Add");
    expect(await screen.findByText(WITHOUT_IT)).toBeTruthy();
  });

  it.each([
    { when: "before either was given up", after: 0, said: "It has not gone yet, because 2 photographs could not be kept with it. Press again to send it without those." },
    { when: "between the two", after: NIGHT_PHOTO_WAIT_MS, said: NOT_YET },
  ])("is told of beside another that never comes either, Add pressed $when", async ({ after, said }) => {
    page.picture = () => new Promise(() => undefined);
    await open();
    press("Something damaged");
    type("What was damaged", "a gilt chair");
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: TWENTY_TO_ONE });
    photographs(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(after); });
    press("Add");
    await act(async () => { await vi.advanceTimersByTimeAsync(2 * NIGHT_PHOTO_WAIT_MS - after); });
    // The page's own clock runs again.
    vi.useFakeTimers({ toFake: ["Date"], now: TWENTY_TO_ONE });
    expect(await screen.findByText(said)).toBeTruthy();
    expect(screen.getByText(`${NOT_READY_IN_TIME} ${ANOTHER_LEFT_OUT}`)).toBeTruthy();
    expect(arrived("thing")).toEqual([]);
    press("Add");
    expect(await screen.findByText(WITHOUT_IT)).toBeTruthy();
  });

  it("takes its thing under nobody else's name where another person has signed in by the time it is made", async () => {
    const made = slowPhotograph();
    await open();
    press("Something damaged");
    photographs();
    type("What was damaged", "a gilt chair");
    press("Add");
    signIn(GRAHAM);
    await made(SMALL);
    expect(await screen.findByText(NOT_UNDER_ANOTHER_NAME)).toBeTruthy();
    expect(page.outbox?.state().rows).toEqual([]);
    expect(arrived("thing")).toEqual([]);
    signIn(ELAINE);
    press("Add");
    expect(await screen.findByText(WITH_IT)).toBeTruthy();
  });

  it("goes to no other thing where its own was left out", async () => {
    const made = slowPhotograph();
    await open();
    press("Something damaged");
    photographs();
    press("Leave it out");
    await waitFor(() => { expect(screen.queryByLabelText("What was damaged")).toBeNull(); });
    press("Something damaged");
    await made(SMALL);
    expect(screen.getByLabelText("What was damaged")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Take off photograph 1" })).toBeNull();
  });
});

describe("the close", () => {
  it("says what is missing, holds nobody back for it, and closes in one press at the moment of the press", async () => {
    await open();
    expect(screen.getByText("Two things are not said yet: the Grand Hall is not cleaned, and when the last guest left. You can close without them.")).toBeTruthy();
    press("Close the night");
    fireEvent.click(button("Close the night"));
    expect((await screen.findByText("Closed at 00:40 by Elaine.")).getAttribute("data-focus")).toBe("stamp");
    expect(document.activeElement?.getAttribute("data-focus")).toBe("stamp");
    expect(arrived("close")).toEqual(["close"]);
    expect(venue.night(SATURDAY).close?.closedAt).toBe(new Date(TWENTY_TO_ONE).toISOString());
    expect(await screen.findByText("The night is closed.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Something more" })).toBeTruthy();
  });

  it("never stands open again between its answer and the night that has it, however slowly the device lets go", async () => {
    page.outbox = outboxOver(true, { ...memoryBackend(), delete: () => new Promise(() => undefined) });
    await open();
    const stamped: boolean[] = [];
    const watch = new MutationObserver(() => { stamped.push(document.querySelector(".night-stamp") !== null); });
    watch.observe(document.body, { childList: true, subtree: true });
    press("Close the night");
    expect(await screen.findByText("Closed at 00:40 by Elaine.")).toBeTruthy();
    watch.disconnect();
    expect(stamped).toContain(true);
    expect(stamped.slice(stamped.indexOf(true))).not.toContain(false);
    expect(document.activeElement?.getAttribute("data-focus")).toBe("stamp");
  });

  it("is not pressed by the second tap of the finger that added or left out what stood above it", async () => {
    await open();
    press("About the building");
    type("What the office should know", "The rear door sticks");
    press("Add");
    expect(await screen.findByText("The building: The rear door sticks.")).toBeTruthy();
    // The form is gone, and the close has come up to where Add was.
    press("Close the night");
    press("About the building");
    type("What the office should know", "The lamp flickers");
    press("Something used");
    press("Leave it out: “The lamp flickers”.");
    expect(await screen.findByText("Left out.")).toBeTruthy();
    press("Close the night");
    await handSettles();
    expect(arrived("close")).toEqual([]);
    expect(venue.night(SATURDAY).close).toBeNull();
    press("Close the night");
    expect(await screen.findByText("Closed at 00:40 by Elaine.")).toBeTruthy();
    expect(arrived("close")).toEqual(["close"]);
  });

  it("says what opening it again does before it is pressed, and opens it", async () => {
    await open();
    press("Close the night");
    expect(await screen.findByText("Closed at 00:40 by Elaine.")).toBeTruthy();
    expect(screen.getByText("Opened again, the night counts as not closed until somebody closes it. Everything written stays.")).toBeTruthy();
    // The second tap of the finger that closed the night is no press on the button that has come there.
    press("Open it again, the night");
    await handSettles();
    expect(arrived("reopen")).toEqual([]);
    expect(venue.night(SATURDAY).close).not.toBeNull();
    vi.setSystemTime(TWENTY_TO_ONE + 60_000);
    press("Open it again, the night");
    fireEvent.click(button("Open it again, the night"));
    await waitFor(() => { expect(document.activeElement).toBe(button("Close the night")); });
    await waitFor(() => { expect(arrived("reopen")).toEqual(["reopen"]); });
    expect(venue.night(SATURDAY).close).toBeNull();
  });

  it("is not pressed by the second tap of the finger that opened the night again", async () => {
    const pass = handClock();
    await open();
    press("Close the night");
    expect(await screen.findByText("Closed at 00:40 by Elaine.")).toBeTruthy();
    pass(PRESS_SETTLES_MS);
    vi.setSystemTime(TWENTY_TO_ONE + 60_000);
    press("Open it again, the night");
    await waitFor(() => { expect(venue.night(SATURDAY).close).toBeNull(); });
    fireEvent.click(await screen.findByRole("button", { name: "Close the night" }));
    await nothingMore();
    expect(arrived("close")).toEqual(["close"]);
    expect(venue.night(SATURDAY).close).toBeNull();
    pass(PRESS_SETTLES_MS);
    vi.setSystemTime(TWENTY_TO_ONE + 120_000);
    press("Close the night");
    await waitFor(() => { expect(arrived("close")).toEqual(["close", "close"]); });
    expect(venue.night(SATURDAY).close?.closedByName).toBe("Elaine");
  });

  it("stands again at once where the night is opened again without a connection", async () => {
    await open();
    press("Close the night");
    expect(await screen.findByText("Closed at 00:40 by Elaine.")).toBeTruthy();
    await handSettles();
    venue.line = "down";
    press("Open it again, the night");
    expect(await screen.findByText("Opened again here, not sent yet.")).toBeTruthy();
    expect(button("Close the night")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open it again, the night" })).toBeNull();
    expect(venue.night(SATURDAY).close).not.toBeNull();
  });

  it("lets whoever closed it, and the office, open it again, and tells the others who can", async () => {
    await meanwhile(GRAHAM, (sender) => sender.close(HALL, SATURDAY, { key: CHAIR, closedAt: "2027-06-05T23:30:00.000Z" }));
    await open();
    expect(screen.getByText("Closed at 00:30 by Graham.")).toBeTruthy();
    expect(screen.getByText("Graham, or the office, can open it again.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open it again, the night" })).toBeNull();
    cleanup();
    await open({ office: true });
    expect(button("Open it again, the night")).toBeTruthy();
  });

  it("leaves nothing to press but adding once the office has looked through the night", async () => {
    await venue.sender.writeItem(HALL, SATURDAY, CHAIR, chair("a gilt chair", null));
    await venue.sender.close(HALL, SATURDAY, { key: BAND, closedAt: "2027-06-05T23:30:00.000Z" });
    facts = { ...facts, standing: "reviewed", review: { at: "2027-06-06T08:10:00.000Z", byName: "Catherine", note: null, decisionTakenOff: false } };
    await open({ last: true });
    expect(screen.getByText("The office has looked through it.")).toBeTruthy();
    expect(sentences()).toContain("Damaged: a gilt chair, in the Grand Hall, Hammermen dinner.");
    expect(screen.getAllByRole("button").map((one) => one.textContent)).toEqual(["Something used", "Something damaged", "About the building"]);
  });
});

describe("the night while the connection fails", () => {
  it("says that it is reading, and lets the night be closed all the same", () => {
    page.read = () => new Promise(() => undefined);
    render(<Board />);
    expect(screen.getByText("Reading the night…")).toBeTruthy();
    expect(button("Close the night")).toBeTruthy();
  });

  it("keeps what is pressed on a night that could not be read, and has the night when it is tried again", async () => {
    venue.line = "down";
    await open();
    expect(screen.getByText("This night could not be read. What you press here is kept, and goes with the night all the same.")).toBeTruthy();
    expect(sentences()).toEqual([]);
    press("Close the night");
    expect(await screen.findByText("Closed at 00:40, waiting to send.")).toBeTruthy();
    await triedInVain();
    venue.line = "up";
    press("Try again");
    await waitFor(() => { expect(sentences()).toContain("The Grand Hall is done. Nobody has said that it is cleaned."); });
    expect(screen.getByText("Closed at 00:40, waiting to send.")).toBeTruthy();
  });

  it("keeps an earlier reading on screen when a later one fails, and says from when it is", async () => {
    await open();
    venue.line = "down";
    vi.setSystemTime(TWENTY_TO_ONE + 5 * 60_000);
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(await screen.findByText("As read at 00:40. It could not be read since.")).toBeTruthy();
    expect(sentences()).toContain("The Grand Hall is done. Nobody has said that it is cleaned.");
  });

  it("says of each thing that it waits, sends them in order when the line is back, and the close last", async () => {
    await open();
    venue.line = "down";
    press("About the building");
    type("What the office should know", "The Saloon lamp flickers");
    press("Add");
    expect(await screen.findByText("The building: The Saloon lamp flickers, waiting to send.")).toBeTruthy();
    await triedInVain();
    await handSettles();
    press("Close the night");
    expect(await screen.findByText("Closed at 00:40, waiting to send.")).toBeTruthy();
    venue.line = "up";
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(await screen.findByText("Closed at 00:40 by Elaine.")).toBeTruthy();
    expect(sentences()).toContain("The building: The Saloon lamp flickers.");
    expect(venue.arrived.filter((one) => one !== "read")).toEqual(["thing The Saloon lamp flickers", "close"]);
    expect(screen.queryByText(HOLD_WORDS["no-answer"])).toBeNull();
  });

  it("says of each press that it is only here, and what it came to once the venue has it", async () => {
    await open();
    /** Pressed with no connection it is here; it is the venue's once the line is back. */
    const saysBoth = async (name: string, here: string, there: string): Promise<void> => {
      venue.line = "down";
      press(name);
      expect(await screen.findByText(here)).toBeTruthy();
      await triedInVain();
      expect(screen.queryByText(there)).toBeNull();
      venue.line = "up";
      act(() => { window.dispatchEvent(new Event("online")); });
      expect(await screen.findByText(there)).toBeTruthy();
      expect(screen.queryByText(here)).toBeNull();
      await handSettles();
    };
    press("Something used");
    type("What was used", "candles");
    await saysBoth("Add", "Written here, not sent yet.", "Added to the night.");
    press(/^Change: Used: candles/u);
    type("What was used", "table candles");
    await saysBoth("Save the change", "Changed here, not sent yet.", "Changed.");
    await saysBoth("Save", "When the last guest left: kept here, not sent yet.", "When the last guest left: saved.");
    await saysBoth("Close the night", "Closed here, not sent yet.", "The night is closed.");
    vi.setSystemTime(TWENTY_TO_ONE + 60_000);
    await saysBoth("Open it again, the night", "Opened again here, not sent yet.", "The night is open again.");
    press(/^Take away: Used: table candles/u);
    await saysBoth("Take it away", "Taken away here, not sent yet.", "Taken away.");
    expect(venue.arrived.filter((one) => one !== "read")).toEqual(["thing candles", "thing table candles", "guest 22:45", "close", "reopen", "remove"]);
  });

  it("never says that the night is closed where the venue does not take the close", async () => {
    await open();
    venue.next(refusal(409, "NIGHT_OVER"));
    press("Close the night");
    expect(await screen.findByRole("group", { name: "Not taken by the venue: The night closed at 00:40." })).toBeTruthy();
    await waitFor(() => { expect(screen.queryByText("Closed here, not sent yet.")).toBeNull(); });
    expect(screen.queryByText("The night is closed.")).toBeNull();
    // Whoever listens hears that too, and where to find why.
    expect(screen.getByText(NOT_TAKEN).getAttribute("role")).toBe("status");
  });

  it("says what stands in the way in a place that was there before, so that it is read aloud", async () => {
    await open();
    const places = screen.getAllByRole("status");
    venue.line = "down";
    press("Close the night");
    const held = await screen.findByText(HOLD_WORDS["no-answer"]);
    act(() => { window.dispatchEvent(new Event("online")); });
    const unread = await screen.findByText("As read at 00:40. It could not be read since.");
    expect([held, unread].map((words) => places.filter((place) => place.contains(words)).length)).toEqual([1, 1]);
  });

  it("says that a press was taken back which the venue never had, also where the night was never read", async () => {
    page.outbox = createNightOutbox({ store: withBackend<NightRow>(memoryBackend()), sender: venue.sender, alone: () => Promise.resolve(), answerWithinMs: 25, photoStallsMs: 25 });
    venue.line = "down";
    await open();
    press("Close the night");
    expect(await screen.findByText("Closed here, not sent yet.")).toBeTruthy();
    await handSettles();
    press("Open it again, the night");
    expect(await screen.findByText("The night is open again.")).toBeTruthy();
    expect(screen.queryByText("Opened again here, not sent yet.")).toBeNull();
  });

  describe("for a night before this one", () => {
    const FRIDAY = "2027-06-04";
    const LINE = "what you pressed for the night of Fri 4 Jun waits on this device";
    /** A chair, with its photograph or without, and then the close were pressed on Friday and could not go. */
    const fridayWaits = async (photos = [newNightPhoto(new Blob(["one"], { type: "image/jpeg" }))]): Promise<HTMLElement> => {
      await page.outbox?.write({ venueId: HALL, day: FRIDAY }, {
        kind: "damage", words: "a gilt chair", quantity: null, bookingId: null, spaceId: null, itemId: CHAIR, from: null, photos,
      });
      await page.outbox?.close({ venueId: HALL, day: FRIDAY });
      await page.outbox?.send();
      await open();
      return screen.findByRole("group", { name: LINE });
    };
    const WAITS = "What you pressed for the night of Fri 4 Jun waits on this device: 1 thing and the close.";

    it("says that a photograph holds it up and whose, and lets it go without: the close goes after it", async () => {
      venue.nextPhoto(...Array.from({ length: 9 }, () => refusal(503, "NIGHT_PHOTO_NOT_STORED")));
      const line = await fridayWaits();
      expect(await within(line).findByText(`${WAITS} ${HOLD_WORDS.photograph} The photograph is with “a gilt chair”.`)).toBeTruthy();
      expect(line.textContent).not.toContain("connection");
      // What holds Friday up holds nothing up tonight.
      expect(screen.queryByText(HOLD_WORDS.photograph)).toBeNull();
      const without = within(line).getByRole("button", { name: /^Send it without photographs/u });
      fireEvent.click(without);
      fireEvent.click(without);
      expect(await screen.findByText("It goes without its photographs.")).toBeTruthy();
      await waitFor(() => { expect(venue.night(FRIDAY).close?.closedByName).toBe("Elaine"); });
      expect(venue.night(FRIDAY).items.map((item) => [item.words, item.photos.length])).toEqual([["a gilt chair", 0]]);
      expect(arrived("thing")).toEqual(["thing a gilt chair"]);
      await waitFor(() => { expect(screen.queryByRole("group", { name: LINE })).toBeNull(); });
    });

    it("asks for a new sign-in where that is what it waits for", async () => {
      venue.next(...Array.from({ length: 9 }, () => refusal(401, "UNAUTHORIZED")));
      const line = await fridayWaits();
      expect(await within(line).findByText(`${WAITS} ${HOLD_WORDS["signed-out"]}`)).toBeTruthy();
      expect(within(line).getAllByRole("button").map((one) => one.textContent)).toEqual(["Sign in again"]);
      fireEvent.click(within(line).getByRole("button", { name: /^Sign in again/u }));
      await waitFor(() => { expect(screen.getByTestId("address").textContent).toMatch(/^\/login/u); });
    });

    it("tells of a colleague's work for that night only that it waits: what holds hers up is not theirs", async () => {
      signIn(GRAHAM);
      venue.signedIn = GRAHAM;
      venue.line = "down";
      await page.outbox?.write({ venueId: HALL, day: FRIDAY }, {
        kind: "damage", words: "a dripping tap", quantity: null, bookingId: null, spaceId: null, itemId: BAND, from: null, photos: [],
      });
      await page.outbox?.send();
      signIn(ELAINE);
      venue.signedIn = ELAINE;
      venue.line = "up";
      venue.next(...Array.from({ length: 9 }, () => refusal(401, "UNAUTHORIZED")));
      const line = await fridayWaits();
      expect(await within(line).findByText(`${WAITS} ${HOLD_WORDS["signed-out"]}`)).toBeTruthy();
      const theirs = screen.getByRole("group", { name: "what Graham pressed for the night of Fri 4 Jun waits on this device" });
      expect(theirs.textContent).not.toContain(HOLD_WORDS["signed-out"]);
      expect(within(theirs).queryByRole("button")).toBeNull();
    });

    it("says the connection where it is that, and offers nothing for it", async () => {
      venue.line = "down";
      const line = await fridayWaits([]);
      expect(within(line).getByText(`${WAITS} They are sent when the connection allows.`)).toBeTruthy();
      expect(within(line).queryByRole("button")).toBeNull();
    });
  });

  it("asks for a new sign-in where that has run out, and keeps what was pressed", async () => {
    await open();
    venue.next(refusal(401, "UNAUTHORIZED"));
    press("About the building");
    type("What the office should know", "The Saloon lamp flickers");
    press("Add");
    expect(await screen.findByText(HOLD_WORDS["signed-out"])).toBeTruthy();
    expect(screen.getByRole("link", { name: "Sign in again" }).getAttribute("href")).toMatch(/^\/login/u);
    expect(sentences()).toContain("The building: The Saloon lamp flickers, waiting to send.");
  });

  it("says so where the device keeps nothing once the page is closed", async () => {
    page.outbox = outboxOver(false);
    await open();
    expect(await screen.findByText(DEVICE_WORDS["keeps-nothing"] ?? "")).toBeTruthy();
  });
});

describe("the night with other people on it", () => {
  it("tells whoever comes next what waits under another name, and sends none of it", async () => {
    const { unmount } = await open();
    venue.line = "down";
    press("Close the night");
    expect(await screen.findByText("Closed at 00:40, waiting to send.")).toBeTruthy();
    await triedInVain();
    unmount();
    signIn(GRAHAM);
    venue.signedIn = GRAHAM;
    venue.line = "up";
    await open({ person: GRAHAM });
    expect(await screen.findByText("Elaine saved the close for the night of Sat 5 Jun on this device at 00:40. It is sent when Elaine signs in here.")).toBeTruthy();
    expect(button("Close the night")).toBeTruthy();
    expect(arrived("close")).toEqual([]);
  });

  it("leaves a form and its keyboard where they are while a colleague's thing arrives", async () => {
    await open();
    press("Something damaged");
    const field = screen.getByLabelText<HTMLTextAreaElement>("What was damaged");
    type("What was damaged", "half a sen");
    await meanwhile(GRAHAM, (sender) => sender.writeItem(HALL, SATURDAY, CHAIR, chair("a gilt chair", null)));
    await waitFor(() => { expect(sentences()).toContain("Damaged: a gilt chair, in the Grand Hall, Hammermen dinner."); });
    expect(screen.getByLabelText("What was damaged")).toBe(field);
    expect(field.value).toBe("half a sen");
    expect(document.activeElement).toBe(field);
  });

  it("takes what is being typed after a colleague has closed the night, and says that it came after", async () => {
    await open();
    press("Something damaged");
    const field = screen.getByLabelText<HTMLTextAreaElement>("What was damaged");
    type("What was damaged", "half a sentence");
    await meanwhile(GRAHAM, (sender) => sender.close(HALL, SATURDAY, { key: CHAIR, closedAt: "2027-06-05T23:40:00.000Z" }));
    expect(await screen.findByText("Closed at 00:40 by Graham.")).toBeTruthy();
    expect(screen.getByLabelText("What was damaged")).toBe(field);
    expect(document.activeElement).toBe(field);
    vi.setSystemTime(TWENTY_TO_ONE + 60_000);
    press("Add");
    expect(await screen.findByText("Damaged: half a sentence, in the Grand Hall, Hammermen dinner, added at 00:41, after the close.")).toBeTruthy();
  });

  it("keeps half a sentence, and its night, when the board goes on to the next day", async () => {
    const { rerender } = await open();
    press("Something damaged");
    const field = screen.getByLabelText<HTMLTextAreaElement>("What was damaged");
    type("What was damaged", "half a sentence");
    rerender(<Board last board={{ observations: null }} />);
    expect(screen.getByLabelText("What was damaged")).toBe(field);
    expect(field.value).toBe("half a sentence");
    expect(document.activeElement).toBe(field);
    press("Add");
    expect(await screen.findByText("Damaged: half a sentence, in the Grand Hall, Hammermen dinner.")).toBeTruthy();
    expect(venue.night(SATURDAY).items.map((item) => item.words)).toEqual(["half a sentence"]);
  });
});

describe("what the venue did not take", () => {
  it("says what it was and why, with each way on, and takes it off this device only once asked", async () => {
    await open();
    venue.next(refusal(409, "NIGHT_OVER"));
    press("Something used");
    type("What was used", "candles");
    press("Add");
    const said = await screen.findByRole("group", { name: "Not taken by the venue: Used: candles, in the Grand Hall, Hammermen dinner." });
    expect(within(said).getByText("Used: candles, in the Grand Hall, Hammermen dinner. It is too late to change that night from here, and no page lets the office do it either. Copy your words and give them to the office yourself.")).toBeTruthy();
    expect(within(said).getAllByRole("button").map((one) => one.textContent)).toEqual(["Copy its words", "Remove it"]);
    fireEvent.click(within(said).getByRole("button", { name: /^Remove it/u }));
    expect(within(said).getByText("Remove this from the device? The venue does not have it like this, and it cannot be brought back.")).toBeTruthy();
    fireEvent.click(within(said).getByRole("button", { name: "Remove it" }));
    expect(await screen.findByText("Removed from this device.")).toBeTruthy();
    expect(screen.queryByRole("group", { name: /^Not taken by the venue/u })).toBeNull();
  });

  it.each([
    { left: "no booking", rooms: [], code: "NIGHT_BOOKING_NOT_THERE" },
    { left: "one booking", rooms: [dinner({ doneAt: DONE })], code: "NIGHT_ROOM_NOT_THERE" },
  ])("lets a thing go without the booking it was refused for where the night has $left, and with its photograph", async ({ rooms, code }) => {
    // Never more than one here: the form asks because of what came back, and for nothing else.
    facts = { rooms: [dinner({ doneAt: DONE })] };
    await open();
    press("Something damaged");
    expect(screen.queryByLabelText("Which booking")).toBeNull();
    fireEvent.change(screen.getByLabelText("Take a photograph"), { target: { files: [new File(["large"], "chair.jpg", { type: "image/jpeg" })] } });
    expect(await screen.findByRole("button", { name: "Take off photograph 1" })).toBeTruthy();
    type("What was damaged", "a gilt chair");
    facts = { rooms };
    venue.next(refusal(409, code));
    press("Add");
    const said = await screen.findByRole("group", { name: /^Not taken by the venue: Damaged: a gilt chair/u });
    // The night has been read again since, with the bookings it has now.
    await waitFor(() => { expect(sentences().some((line) => line?.includes("Grand Hall") === true)).toBe(rooms.length > 0); });
    fireEvent.click(within(said).getByRole("button", { name: /^Correct it/u }));
    const which = await screen.findByLabelText<HTMLSelectElement>("Which booking");
    expect(which.value).toBe(DINNER);
    fireEvent.change(which, { target: { value: "" } });
    // Once it is chosen, the question stays where it was asked.
    expect(screen.getByLabelText<HTMLSelectElement>("Which booking").value).toBe("");
    press("Send it again");
    await waitFor(() => { expect(venue.night(SATURDAY).items).toMatchObject([{ words: "a gilt chair", bookingId: null, spaceId: null }]); });
    expect(venue.night(SATURDAY).items[0]?.photos).toHaveLength(1);
    expect(arrived("photograph")).toEqual(["photograph"]);
    await waitFor(() => { expect(screen.queryByRole("group", { name: /^Not taken by the venue/u })).toBeNull(); });
  });

  it.each([
    { copying: "works", write: () => Promise.resolve(), says: "Copied." },
    { copying: "is refused by the device", write: () => Promise.reject(new Error("not allowed")), says: "Could not copy. It reads: Used: candles, in the Grand Hall, Hammermen dinner." },
  ])("says what came of copying its words where that $copying", async ({ write, says }) => {
    const writeText = vi.fn<(words: string) => Promise<void>>(write);
    vi.stubGlobal("navigator", Object.create(navigator, { clipboard: { value: { writeText } } }));
    onTestFinished(() => { vi.unstubAllGlobals(); });
    await open();
    venue.next(refusal(409, "NIGHT_OVER"));
    press("Something used");
    type("What was used", "candles");
    press("Add");
    const said = await screen.findByRole("group", { name: /^Not taken by the venue: Used: candles/u });
    fireEvent.click(within(said).getByRole("button", { name: /^Copy its words/u }));
    expect(await screen.findByText(says)).toBeTruthy();
    expect(writeText.mock.calls).toEqual([["Used: candles, in the Grand Hall, Hammermen dinner."]]);
  });

  it("says what became of a correction to a thing of another night", async () => {
    const FRIDAY = "2027-06-04";
    venue.next(refusal(409, "NIGHT_BOOKING_NOT_THERE"));
    await page.outbox?.write({ venueId: HALL, day: FRIDAY }, {
      kind: "damage", words: "a wine glass", quantity: null, bookingId: DINNER, spaceId: GRAND_HALL, itemId: CHAIR, from: null, photos: [],
    });
    await page.outbox?.send();
    await open();
    const said = await screen.findByRole("group", { name: /^Not taken by the venue: Damaged: a wine glass/u });
    // It stands on tonight's page: it says which night it is of.
    expect(within(said).getByText(/^For the night of Fri 4 Jun\. Damaged: a wine glass/u)).toBeTruthy();
    fireEvent.click(within(said).getByRole("button", { name: /^Correct it/u }));
    fireEvent.change(await screen.findByLabelText("What was damaged"), { target: { value: "two wine glasses" } });
    press("Send it again");
    expect(await screen.findByText("Changed.")).toBeTruthy();
    expect(screen.queryByText("Changed here, not sent yet.")).toBeNull();
    expect(venue.night(FRIDAY).items.map((item) => item.words)).toEqual(["two wine glasses"]);
  });

  it("shows both versions in full where a colleague's came first, and sends the one that is chosen", async () => {
    await venue.sender.writeItem(HALL, SATURDAY, CHAIR, chair("a gilt chair", null));
    await open();
    press(/^Change: Damaged: a gilt chair/u);
    type("What was damaged", "two gilt chairs");
    venue.signedIn = GRAHAM;
    await venue.sender.writeItem(HALL, SATURDAY, CHAIR, chair("a gilt chair, one leg", 1));
    venue.signedIn = ELAINE;
    vi.setSystemTime(TWENTY_TO_ONE + 60_000);
    press("Save the change");
    fireEvent.click(await screen.findByRole("button", { name: /^Read both: Damaged: two gilt chairs/u }));
    const both = screen.getByRole("group", { name: "Choose which it is to be." });
    expect(within(both).getByText("Damaged: a gilt chair, one leg, in the Grand Hall, Hammermen dinner.")).toBeTruthy();
    expect(within(both).getByText("Damaged: two gilt chairs, in the Grand Hall, Hammermen dinner.")).toBeTruthy();
    fireEvent.click(within(both).getByRole("button", { name: /^Keep mine/u }));
    await waitFor(() => { expect(sentences()).toContain("Damaged: two gilt chairs, in the Grand Hall, Hammermen dinner."); });
    await waitFor(() => { expect(venue.night(SATURDAY).items.map((item) => item.words)).toEqual(["two gilt chairs"]); });
    expect(screen.queryByTestId("saved-or-yours")).toBeNull();
  });

  it("never says that a thing is taken away which had arrived and was changed there since: it says why not, and shows what stands", async () => {
    await open();
    venue.line = "one-way";
    press("Something damaged");
    type("What was damaged", "a gilt chair");
    press("Add");
    await triedInVain();
    venue.line = "up";
    venue.signedIn = GRAHAM;
    await venue.sender.writeItem(HALL, SATURDAY, venue.night(SATURDAY).items[0]?.id ?? "", chair("a gilt chair, two legs", 1));
    venue.signedIn = ELAINE;
    venue.line = "down";
    press(/^Take away: Damaged: a gilt chair/u);
    press("Take it away");
    expect(await screen.findByText("Taken away here, not sent yet.")).toBeTruthy();
    const said: (string | null)[] = [];
    const watch = new MutationObserver(() => { said.push(...[...document.querySelectorAll('[role="status"]')].map((one) => one.textContent)); });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    venue.line = "up";
    act(() => { window.dispatchEvent(new Event("online")); });
    const refused = await screen.findByRole("group", { name: "Not taken by the venue: Take away “a gilt chair”." });
    expect(within(refused).getByText(/^You pressed: Take away “a gilt chair”\. This has been changed elsewhere, so it was not taken away\./u)).toBeTruthy();
    expect(await screen.findByText(NOT_TAKEN)).toBeTruthy();
    watch.disconnect();
    expect(said).not.toContain("Taken away.");
    expect(sentences()).toContain("Damaged: a gilt chair, two legs, in the Grand Hall, Hammermen dinner.");
    fireEvent.click(await within(refused).findByRole("button", { name: /^Read both/u }));
    const both = screen.getByRole("group", { name: "Choose which it is to be." });
    expect([...both.querySelectorAll("dd")].map((one) => one.textContent)).toEqual(["Damaged: a gilt chair, two legs, in the Grand Hall, Hammermen dinner.", "Taken away"]);
    fireEvent.click(within(both).getByRole("button", { name: /^Keep mine/u }));
    await waitFor(() => { expect(venue.night(SATURDAY).items).toEqual([]); });
  });

  it("leaves a thing standing that could not be taken away, at one press that does not speak of removing it", async () => {
    await open();
    press("Something damaged");
    type("What was damaged", "a gilt chair");
    press("Add");
    await waitFor(() => { expect(venue.night(SATURDAY).items).toHaveLength(1); });
    venue.signedIn = GRAHAM;
    await venue.sender.writeItem(HALL, SATURDAY, venue.night(SATURDAY).items[0]?.id ?? "", chair("a gilt chair, two legs", 1));
    venue.signedIn = ELAINE;
    press(/^Take away: Damaged: a gilt chair/u);
    press("Take it away");
    const refused = await screen.findByRole("group", { name: "Not taken by the venue: Take away “a gilt chair”." });
    expect(within(refused).queryByRole("button", { name: /^Remove it/u })).toBeNull();
    fireEvent.click(within(refused).getByRole("button", { name: /^Leave it/u }));
    expect(await screen.findByText("Nothing was changed.")).toBeTruthy();
    await waitFor(() => { expect(screen.queryByRole("group", { name: /^Not taken by the venue/u })).toBeNull(); });
    expect(venue.night(SATURDAY).items.map((item) => item.words)).toEqual(["a gilt chair, two legs"]);
  });

  it("does not call a time saved that was only the one its field was opened on, where a colleague has said another since", async () => {
    await open();
    press("Save");
    expect(await screen.findByText("When the last guest left: saved.")).toBeTruthy();
    press("Change when the last guest left");
    type("When the last guest left", "23:50");
    venue.signedIn = GRAHAM;
    await venue.sender.lastGuest(HALL, SATURDAY, { leftAt: "2027-06-05T22:55:00.000Z", was: "2027-06-05T22:45:00.000Z", writtenAt: "2027-06-05T23:40:00.000Z" });
    venue.signedIn = ELAINE;
    // It was right the first time, she thinks.
    type("When the last guest left", "23:45");
    press("Save");
    expect(await screen.findByRole("group", { name: "Not taken by the venue: The last guest left at 23:45." })).toBeTruthy();
    expect(await screen.findByText(NOT_TAKEN)).toBeTruthy();
    expect(screen.queryByText("When the last guest left: saved.")).toBeNull();
    await waitFor(() => { expect(sentences()).toContain("The last guest left at 23:55."); });
  });

  it("shows a time that was not taken as what was pressed, beside the one that stands, and says once why", async () => {
    await open();
    venue.signedIn = GRAHAM;
    await venue.sender.lastGuest(HALL, SATURDAY, { leftAt: "2027-06-05T22:50:00.000Z", was: null, writtenAt: "2027-06-05T23:40:00.000Z" });
    venue.signedIn = ELAINE;
    vi.setSystemTime(TWENTY_TO_ONE + 60_000);
    press("Save");
    const said = await screen.findByRole("group", { name: "Not taken by the venue: The last guest left at 23:45." });
    const why = "Graham has changed when the last guest left since you opened this.";
    expect(within(said).getByText(`You pressed: The last guest left at 23:45. ${why}`)).toBeTruthy();
    fireEvent.click(await within(said).findByRole("button", { name: /^Read both/u }));
    const both = screen.getByRole("group", { name: "Choose which it is to be." });
    expect([...both.querySelectorAll("dd")].map((one) => one.textContent)).toEqual(["23:50, by Graham", "23:45"]);
    expect(screen.getAllByText(new RegExp(why, "u"))).toHaveLength(1);
    expect(sentences()).toContain("The last guest left at 23:50.");
  });

  it("asks nobody to choose between two versions before the night has been read since the refusal", async () => {
    await open();
    venue.signedIn = GRAHAM;
    await venue.sender.lastGuest(HALL, SATURDAY, { leftAt: "2027-06-05T22:50:00.000Z", was: null, writtenAt: "2027-06-05T23:40:00.000Z" });
    venue.signedIn = ELAINE;
    vi.setSystemTime(TWENTY_TO_ONE + 60_000);
    page.read = () => new Promise(() => undefined);
    press("Save");
    // The night on the screen is still the one from before: it has no time of Graham's to stand beside this one.
    const said = await screen.findByRole("group", { name: "Not taken by the venue: The last guest left at 23:45." });
    expect(said.textContent).toContain("You can read both once the night has been read again.");
    expect(within(said).queryByRole("button", { name: /^Read both/u })).toBeNull();
    expect(within(said).getByRole("button", { name: /^Remove it/u })).toBeTruthy();
  });
});
