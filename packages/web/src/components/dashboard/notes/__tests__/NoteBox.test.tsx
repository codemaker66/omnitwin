import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOTE_WORDS_MAX, type CreateNote, type Note, type NoteAbout, type NoteAboutRequest } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import type { NoteThing } from "../../../../api/notes.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { forgetAllDeskWords, recallWords, unsavedWordsNamed } from "../../desk-words.js";
import { NoteBox } from "../NoteBox.js";
import { forgetNoteRecords } from "../note-records.js";
import { NOBODY, VENUE, asker, could, note as keptNote, one, person, record, several } from "./note-people.js";

// ---------------------------------------------------------------------------
// "Write down": whom the words are taken to be about, the one press that
// keeps them, and what is said when the lookup or the press goes wrong.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({
  mocks: {
    addToast: vi.fn(),
    find: vi.fn<(venueId: string, asked: NoteAboutRequest, signal?: AbortSignal) => Promise<NoteAbout>>(),
    keep: vi.fn<(venueId: string, note: CreateNote, key: string) => Promise<Note>>(),
    takeBack: vi.fn<(venueId: string, noteId: string) => Promise<void>>(),
  },
}));
vi.mock("../../../../api/notes.js", () => ({ findNoteAbout: mocks.find, keepNote: mocks.keep, takeBackNote: mocks.takeBack }));
vi.mock("../../../../stores/toast-store.js", () => ({
  noticesBelongTo: () => undefined,
  useToastStore: (selector: (state: { readonly addToast: typeof mocks.addToast }) => unknown): unknown => selector({ addToast: mocks.addToast }),
}));

const ELAINE = asker("Elaine Murray", "2027-06-12");
const OTHER_ELAINE = asker("Elaine Murray", "2027-10-02", { detail: "Kelvin Rowing Society" });
const WORDS = "Elaine Murray rang, wants 120 chairs not 100, ring back Friday";
const ON_ELAINE = "Keep on Elaine Murray’s record and enquiry";
const NO_ANSWER = new ApiError(0, "Network error", "NETWORK_ERROR");
const REUSED = new ApiError(409, "already", "IDEMPOTENCY_KEY_REUSED");
const LOST = /^No answer came, so nobody can tell yet whether the note was kept\./u;

const handlers = { onClose: vi.fn(), onNewEnquiry: vi.fn<(record: string) => void>() };
const box = (open: NoteThing | null = null, logsCalls = true, venueId = VENUE): ReturnType<typeof render> =>
  render(<NoteBox venueId={venueId} open={open} logsCalls={logsCalls} {...handlers} />);
const words = (): HTMLTextAreaElement => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "A call or a note" });
const write = (text = WORDS): void => { fireEvent.change(words(), { target: { value: text } }); };
const button = (name: string | RegExp): HTMLElement => screen.getByRole("button", { name });
const press = (name: string | RegExp): void => { fireEvent.click(button(name)); };
const findButton = (name: string | RegExp): Promise<HTMLElement> => screen.findByRole("button", { name });
const alerts = (): string => screen.getAllByRole("alert").map((alert) => alert.textContent ?? "").join("");
const settled = async (): Promise<void> => { await act(async () => { await Promise.resolve(); }); };
/** The words are answered with this, and an open record or a search with what `others` says. */
function answers(about: NoteAbout, others: { readonly on?: NoteAbout; readonly search?: NoteAbout } = {}): void {
  mocks.find.mockImplementation((_venue, asked) => Promise.resolve("words" in asked ? about : "on" in asked ? others.on ?? NOBODY : others.search ?? NOBODY));
}
function signIn(id: string, role = "staff"): void {
  useAuthStore.getState().setUser({ id, email: `${id}@example.test`, name: "Catherine Tait", role, platformRole: "none", venueId: VENUE });
}

beforeEach(() => {
  vi.clearAllMocks();
  signIn("catherine");
  answers(one(ELAINE));
  mocks.keep.mockImplementation((_venue, sent) => Promise.resolve(keptNote(sent.words, { kind: sent.kind, direction: sent.direction ?? null })));
  mocks.takeBack.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  forgetNoteRecords();
  forgetAllDeskWords();
  useAuthStore.getState().setUser(null);
});

describe("a note written down", () => {
  it("names whom it is about before anything is kept, and is kept there in one press", async () => {
    box();
    expect(document.activeElement).toBe(words());
    expect(button("Keep")).toBeTruthy();
    // Everybody who will read it is named, before a word is written.
    expect(screen.getByText("Written down now, in your name. Only the venue’s team and Venviewer’s administrators read it, and nothing is sent.")).toBeTruthy();
    write();
    const keep = await findButton(ON_ELAINE);
    expect(screen.getByText("wedding, Saturday 12 June 2027")).toBeTruthy();
    expect(screen.getByText("This counts as being in touch with Elaine Murray.")).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>("radio", { name: "They rang us" }).checked).toBe(true);
    expect(mocks.keep).not.toHaveBeenCalled();
    fireEvent.click(keep);
    await waitFor(() => { expect(handlers.onClose).toHaveBeenCalledTimes(1); });
    expect(mocks.keep).toHaveBeenCalledTimes(1);
    expect(mocks.keep).toHaveBeenCalledWith(VENUE, { kind: "call", direction: "in", words: WORDS, links: ELAINE.links }, expect.stringMatching(/^[0-9a-f-]{36}$/u));
    expect(mocks.addToast).toHaveBeenCalledWith(
      "Kept on Elaine Murray’s record and enquiry. You can take it back for 10 minutes, from Write down.", "success", { person: "catherine" });
    expect(recallWords("catherine", "note", VENUE)).toBeNull();
  });

  it("takes neither of two who fit alike: both are shown, and the press waits for the choice", async () => {
    answers(several(ELAINE, OTHER_ELAINE));
    box();
    write();
    const choices = await screen.findByRole("list", { name: "Which one is it about?" });
    expect(within(choices).getAllByRole("button").map((choice) => choice.textContent)).toEqual([
      "Elaine Murraywedding, Saturday 12 June 2027", "Elaine MurrayKelvin Rowing Society, wedding, Saturday 2 October 2027",
    ]);
    press("Keep");
    await settled();
    expect(mocks.keep).not.toHaveBeenCalled();
    expect(alerts()).toContain("Say who or what it is about, then press Keep.");
    expect(document.activeElement).toBe(within(choices).getAllByRole("button")[0]);
    press(/Kelvin Rowing Society/u);
    expect(document.activeElement).toBe(button(ON_ELAINE));
    press(ON_ELAINE);
    await waitFor(() => { expect(mocks.keep).toHaveBeenCalledTimes(1); });
    expect(mocks.keep.mock.calls[0]?.[1].links).toEqual(OTHER_ELAINE.links);
  });

  it("is on the record that is open first, and says whom the words name instead", async () => {
    const deal = record("deal", "Kerr ceilidh");
    answers(one(ELAINE), { on: one(deal) });
    box({ kind: "deal", id: deal.id });
    expect(await findButton("Keep on the deal Kerr ceilidh")).toBeTruthy();
    expect(mocks.find).toHaveBeenCalledWith(VENUE, { on: { kind: "deal", id: deal.id } }, expect.any(AbortSignal));
    write();
    fireEvent.click(await findButton("Put it on Elaine Murray"));
    expect(button(ON_ELAINE)).toBeTruthy();
  });

  it("follows somebody who was joined to another record, and leaves out a record that has gone", async () => {
    const old = person("Elaine Murray");
    mocks.find.mockImplementation((_venue, asked) => {
      if (!("on" in asked)) return Promise.resolve(NOBODY);
      return asked.on.id === old.id
        ? Promise.reject(new ApiError(409, "merged", "MERGED", undefined, { error: "merged", code: "MERGED", mergedIntoId: ELAINE.id })) : Promise.resolve(one(ELAINE));
    });
    box({ kind: "contact", id: old.id });
    expect(await findButton(ON_ELAINE)).toBeTruthy();
    cleanup();
    mocks.find.mockRejectedValue(new ApiError(404, "gone", "NOT_FOUND"));
    box({ kind: "deal", id: old.id });
    await waitFor(() => { expect(screen.queryByText("Looking at the record that is open…")).toBeNull(); });
    expect(button("Keep")).toBeTruthy();
    expect(screen.queryByText(/could not be looked up/u)).toBeNull();
  });

  it("is found by name where the words name nobody, and Enter in the search never keeps the note", async () => {
    const isla = person("Isla Kerr");
    answers(NOBODY, { search: one(isla) });
    box();
    write("120 chairs, not 100");
    const search = await screen.findByRole("searchbox", { name: "Find who or what it is about" });
    fireEvent.change(search, { target: { value: "Isla" } });
    await screen.findByText("One found.");
    // The browser would send the form with it: that is what is prevented.
    expect(fireEvent.keyDown(search, { key: "Enter" })).toBe(false);
    expect(button("Keep on Isla Kerr’s record")).toBeTruthy();
    expect(mocks.keep).not.toHaveBeenCalled();
    expect(mocks.find).toHaveBeenCalledWith(VENUE, { search: "Isla" }, expect.any(AbortSignal));
  });

  it("does not go to anybody who had not been named when Keep was pressed", async () => {
    box();
    write();
    press("Keep");
    expect(await screen.findByText("It is about Elaine Murray, as far as can be told. Check that, then press Keep.")).toBeTruthy();
    expect(mocks.keep).not.toHaveBeenCalled();
    press(ON_ELAINE);
    await waitFor(() => { expect(mocks.keep).toHaveBeenCalledTimes(1); });
  });

  it("is a note once the person says so, and then counts as being in touch with nobody", async () => {
    box();
    write();
    await findButton(ON_ELAINE);
    fireEvent.click(screen.getByRole("radio", { name: "No, a note" }));
    expect(screen.queryByText(/counts as being in touch/u)).toBeNull();
    press(ON_ELAINE);
    await waitFor(() => { expect(mocks.keep).toHaveBeenCalledTimes(1); });
    expect(mocks.keep.mock.calls[0]?.[1]).toMatchObject({ kind: "note", direction: null });
  });

  it("does not go with nothing in it, nor with more than one note holds", async () => {
    box();
    press("Keep");
    expect(alerts()).toContain("Write something down first.");
    write(`${WORDS}${"x".repeat(NOTE_WORDS_MAX)}`);
    press("Keep");
    await settled();
    expect(alerts()).toContain("Make it shorter, or keep it as two.");
    expect(document.activeElement).toBe(words());
    expect(mocks.keep).not.toHaveBeenCalled();
  });
});

describe("with one client's record open, and another on the telephone", () => {
  const TOM = person("Tom Reid");
  const TOMS: NoteThing = { kind: "contact", id: TOM.id };
  const ON_TOM = "Keep on Tom Reid’s record";
  const later = (ms: number): Promise<void> => act(async () => { await new Promise((resolve) => { setTimeout(resolve, ms); }); });
  /** Written with Tom Reid's record open, and Keep pressed as soon as the box names him. */
  async function writtenOnTom(text = WORDS): Promise<void> {
    box(TOMS);
    await findButton(ON_TOM);
    write(text);
  }
  const WHICH = "The words name somebody else than Tom Reid. Say which of them it is on, then press Keep.";

  it("waits for the names in the words, and then for which of the two it is on", async () => {
    answers(one(ELAINE), { on: one(TOM) });
    await writtenOnTom();
    press(ON_TOM);
    await waitFor(() => { expect(alerts()).toContain(WHICH); });
    expect(mocks.keep).not.toHaveBeenCalled();
    await waitFor(() => { expect(document.activeElement).toBe(button("Put it on Elaine Murray")); });
    // Pressed again it stops there again; said, it goes where they say.
    press(ON_TOM);
    await settled();
    expect(mocks.keep).not.toHaveBeenCalled();
    press("Put it on Elaine Murray");
    press(ON_ELAINE);
    await waitFor(() => { expect(mocks.keep).toHaveBeenCalledTimes(1); });
    expect(mocks.keep.mock.calls[0]?.[1].links).toEqual(ELAINE.links);
  });

  it("stays on the open record when the person says so", async () => {
    answers(one(ELAINE), { on: one(TOM) });
    await writtenOnTom();
    fireEvent.click(await findButton("Keep it on Tom Reid"));
    expect(screen.queryByText(/^The words name Elaine Murray/u)).toBeNull();
    press(ON_TOM);
    await waitFor(() => { expect(mocks.keep).toHaveBeenCalledTimes(1); });
    expect(mocks.keep.mock.calls[0]?.[1].links).toEqual(TOM.links);
  });

  it("shows both of two people with the name, also beside the other choices", async () => {
    answers(several(ELAINE, OTHER_ELAINE), { on: one(TOM) });
    await writtenOnTom();
    const which = await screen.findByRole("list", { name: "The words name somebody else than Tom Reid. Which one is it about?" });
    expect(within(which).getAllByRole("button").map((choice) => choice.textContent)).toEqual([
      "Elaine Murraywedding, Saturday 12 June 2027", "Elaine MurrayKelvin Rowing Society, wedding, Saturday 2 October 2027",
    ]);
    expect(screen.getByText("On Tom Reid. The words name Elaine Murray, or Elaine Murray.")).toBeTruthy();
    press("Change");
    expect(screen.queryByRole("list", { name: "It could also be on" })).toBeNull();
    press(ON_TOM);
    await settled();
    expect(mocks.keep).not.toHaveBeenCalled();
    fireEvent.click(within(which).getByRole("button", { name: /Kelvin Rowing Society/u }));
    expect(button(ON_ELAINE)).toBeTruthy();
  });

  it("shows whom a part of a name could be, and keeps the note where it is all the same", async () => {
    answers(could(ELAINE), { on: one(TOM) });
    await writtenOnTom("Mrs Murray rang about the parking");
    expect(await findButton("Put it on Elaine Murray")).toBeTruthy();
    expect(screen.getByText(/^The words could be about Elaine Murray, wedding, Saturday 12 June 2027\./u)).toBeTruthy();
    press(ON_TOM);
    await waitFor(() => { expect(mocks.keep).toHaveBeenCalledTimes(1); });
    expect(mocks.keep.mock.calls[0]?.[1].links).toEqual(TOM.links);
  });

  it("shows once whom a part of a name could be where Keep was pressed before that stood there", async () => {
    let found: ((answer: NoteAbout) => void) | null = null;
    mocks.find.mockImplementation((_venue, asked) => "on" in asked ? Promise.resolve(one(TOM)) : new Promise<NoteAbout>((resolve) => { found = resolve; }));
    await writtenOnTom("Mrs Murray rang about the parking");
    await waitFor(() => { expect(found).not.toBeNull(); });
    press(ON_TOM);
    await act(async () => { found?.(could(ELAINE)); await Promise.resolve(); });
    expect(await screen.findByText("The words could be about Elaine Murray. If it is on Tom Reid, press Keep.")).toBeTruthy();
    expect(mocks.keep).not.toHaveBeenCalled();
    press(ON_TOM);
    await waitFor(() => { expect(mocks.keep).toHaveBeenCalledTimes(1); });
    expect(mocks.keep.mock.calls[0]?.[1].links).toEqual(TOM.links);
  });

  it("goes in one press where the words name nobody else", async () => {
    answers(NOBODY, { on: one(TOM) });
    await writtenOnTom("Wants 120 chairs");
    press(ON_TOM);
    await waitFor(() => { expect(mocks.keep).toHaveBeenCalledTimes(1); });
    expect(mocks.keep.mock.calls[0]?.[1].links).toEqual(TOM.links);
  });

  it("says that the names could not be looked up, and whose record it is on", async () => {
    mocks.find.mockImplementation((_venue, asked) => "on" in asked ? Promise.resolve(one(TOM)) : Promise.reject(NO_ANSWER));
    await writtenOnTom();
    press(ON_TOM);
    expect(await screen.findByText("The names in it could not be looked up, so it is on Tom Reid, whose record is open. Check that, then press Keep.")).toBeTruthy();
    expect(screen.getByText(/^The names in it could not be looked up just now\. It is on Tom Reid, whose record is open\./u)).toBeTruthy();
    expect(mocks.keep).not.toHaveBeenCalled();
    press(ON_TOM);
    await waitFor(() => { expect(mocks.keep).toHaveBeenCalledTimes(1); });
  });

  it("offers a new enquiry for a caller nobody knows, beside the record that is open and beside whoever could be meant", async () => {
    answers({ ...could(ELAINE), newEnquiry: true }, { on: one(TOM) });
    await writtenOnTom("Linda Murray rang, 07700 900123, wedding for 80");
    expect(await findButton("This is a new enquiry")).toBeTruthy();
    cleanup();
    forgetAllDeskWords();
    box();
    write("Linda Murray rang, 07700 900123, wedding for 80");
    fireEvent.click(await findButton("This is a new enquiry"));
    expect(handlers.onNewEnquiry).toHaveBeenCalledTimes(1);
  });

  it("offers a note that waited on one record to the one that is open now, and names in it are looked up again", async () => {
    const isla = person("Isla Kerr");
    mocks.find.mockImplementation((_venue, asked) => Promise.resolve("on" in asked ? one(asked.on.id === TOM.id ? TOM : isla) : NOBODY));
    await writtenOnTom("Wants 120 chairs");
    await later(450);
    cleanup();
    const before = mocks.find.mock.calls.length;
    box({ kind: "contact", id: isla.id });
    expect(button(ON_TOM)).toBeTruthy();
    fireEvent.click(await findButton("Put it on Isla Kerr"));
    expect(button("Keep on Isla Kerr’s record")).toBeTruthy();
    expect(mocks.find.mock.calls.length).toBeGreaterThan(before);
    cleanup();
    forgetAllDeskWords();
    // Its words taken out, the box is a new one on the record that is open now.
    await writtenOnTom("Wants 120 chairs");
    cleanup();
    box({ kind: "contact", id: isla.id });
    write("");
    write("Her father has died");
    expect(await findButton("Keep on Isla Kerr’s record")).toBeTruthy();
  });

  it("does not keep the note at an Enter on what sort it is", async () => {
    box();
    write();
    await findButton(ON_ELAINE);
    expect(fireEvent.keyDown(screen.getByRole("radio", { name: "We rang them" }), { key: "Enter" })).toBe(false);
    expect(fireEvent.keyDown(screen.getByRole("radio", { name: "We rang them" }), { key: "ArrowDown" })).toBe(true);
    expect(mocks.keep).not.toHaveBeenCalled();
  });
});

describe("a call from somebody new", () => {
  const NEW = "Sarah Jones, 07700 900123, wedding for 120 on 14 June 2027";

  it("carries the words to Log a call and leaves none behind", async () => {
    answers({ ...NOBODY, newEnquiry: true });
    box();
    write(NEW);
    fireEvent.click(await findButton("This is a new enquiry"));
    expect(handlers.onNewEnquiry).toHaveBeenCalledTimes(1);
    const call = handlers.onNewEnquiry.mock.calls[0]?.[0] ?? "";
    expect(recallWords("catherine", "call", call)).toMatchObject({ venueId: VENUE, sentence: NEW });
    expect(recallWords("catherine", "note", VENUE)).toBeNull();
    expect(mocks.keep).not.toHaveBeenCalled();
  });

  it("is not offered to somebody who logs no calls", async () => {
    answers({ ...NOBODY, newEnquiry: true });
    box(null, false);
    write(NEW);
    await screen.findByRole("searchbox", { name: "Find who or what it is about" });
    expect(screen.queryByRole("button", { name: "This is a new enquiry" })).toBeNull();
  });
});

describe("when it goes wrong", () => {
  /** The note written, on Elaine, and Keep pressed. */
  async function pressed(): Promise<void> {
    box();
    write();
    fireEvent.click(await findButton(ON_ELAINE));
  }

  it("says that nobody can tell after an answer that never came, and goes again under the same key", async () => {
    mocks.keep.mockRejectedValueOnce(NO_ANSWER);
    await pressed();
    expect(await screen.findByText(LOST)).toBeTruthy();
    expect(handlers.onClose).not.toHaveBeenCalled();
    expect(words().value).toBe(WORDS);
    press(ON_ELAINE);
    await waitFor(() => { expect(handlers.onClose).toHaveBeenCalledTimes(1); });
    expect(mocks.keep).toHaveBeenCalledTimes(2);
    expect(mocks.keep.mock.calls[1]).toEqual(mocks.keep.mock.calls[0]);
  });

  it("goes once, however often Keep is pressed", async () => {
    let settle: (kept: Note) => void = () => undefined;
    mocks.keep.mockImplementation(() => new Promise<Note>((resolve) => { settle = resolve; }));
    await pressed();
    const keep = await findButton(/Keeping it…/u);
    fireEvent.click(keep);
    fireEvent.click(keep);
    expect(document.activeElement).toBe(keep);
    await act(async () => { settle(keptNote(WORDS)); await Promise.resolve(); });
    expect(mocks.keep).toHaveBeenCalledTimes(1);
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps what was written, and its key, for when the box is opened again, and for its writer alone", async () => {
    mocks.keep.mockRejectedValueOnce(NO_ANSWER);
    await pressed();
    await screen.findByText(LOST);
    expect(unsavedWordsNamed("catherine")).toEqual(["a note you were writing down"]);
    cleanup();
    signIn("struan");
    box();
    expect(words().value).toBe("");
    expect(screen.queryByText(LOST)).toBeNull();
    cleanup();
    signIn("catherine");
    box(null, true, "00000000-0000-4000-8000-0000000000f2");
    expect(words().value).toBe("");
    cleanup();
    box();
    expect(words().value).toBe(WORDS);
    expect(screen.getByText(LOST)).toBeTruthy();
    press(ON_ELAINE);
    await waitFor(() => { expect(mocks.keep).toHaveBeenCalledTimes(2); });
    expect(mocks.keep.mock.calls[1]?.[2]).toBe(mocks.keep.mock.calls[0]?.[2]);
  });

  it("tells somebody who has left the box what became of the note", async () => {
    let refuse: (error: Error) => void = () => undefined;
    mocks.keep.mockImplementation(() => new Promise<Note>((_resolve, reject) => { refuse = reject; }));
    await pressed();
    cleanup();
    await act(async () => { refuse(NO_ANSWER); await Promise.resolve(); });
    expect(mocks.addToast).toHaveBeenCalledWith(
      expect.stringMatching(/^No answer came for the note on Elaine Murray’s record and enquiry, so nobody can tell yet whether it was kept\./u),
      "error", { person: "catherine", stay: true });
    expect(recallWords("catherine", "note", VENUE)).toMatchObject({ words: WORDS, sending: false, earlier: "unanswered" });
  });

  it("does not say it is kept when an earlier press sent something else, and offers it as another note", async () => {
    mocks.keep.mockRejectedValueOnce(REUSED);
    await pressed();
    expect(await screen.findByText(/^An earlier press sent this note, and what it sent is not what is written here now\./u)).toBeTruthy();
    press("Keep this as another note on Elaine Murray’s record and enquiry");
    await waitFor(() => { expect(mocks.keep).toHaveBeenCalledTimes(2); });
    expect(mocks.keep.mock.calls[1]?.[2]).not.toBe(mocks.keep.mock.calls[0]?.[2]);
  });

  it.each([
    [new ApiError(401, "no", "UNAUTHORIZED"), "Your sign-in has expired, so the note is not kept."],
    [new ApiError(403, "no", "FORBIDDEN"), "Your account may not write on Elaine Murray, so the note is not kept."],
    [new ApiError(429, "slow", "RATE_LIMITED"), "Too much was asked of Venviewer in a short time, so the note is not kept."],
    [new ApiError(404, "gone", "NOT_FOUND"), "Elaine Murray is no longer there to write on, so the note is not kept."],
    [new ApiError(409, "theirs", "NOT_THEIRS_NOW"), "The enquiry is not Elaine Murray’s any more, so the note is not kept yet."],
  ])("says why nothing was kept, and keeps the words: %s", async (error, says) => {
    mocks.keep.mockRejectedValueOnce(error);
    await pressed();
    await waitFor(() => { expect(alerts()).toContain(says); });
    expect(words().value).toBe(WORDS);
    expect(recallWords("catherine", "note", VENUE)).toMatchObject({ sending: false, earlier: null });
  });

  it("looks up whose it is now once the enquiry is somebody else’s, and keeps the note there", async () => {
    const isla = person("Isla Kerr");
    mocks.keep.mockImplementationOnce(() => {
      answers(one(isla));
      return Promise.reject(new ApiError(409, "theirs", "NOT_THEIRS_NOW"));
    });
    await pressed();
    fireEvent.click(await findButton("Keep on Isla Kerr’s record"));
    await waitFor(() => { expect(mocks.keep).toHaveBeenCalledTimes(2); });
    expect(mocks.keep.mock.calls[1]?.[1]).toMatchObject({ words: WORDS, links: isla.links });
  });

  it("says that the names could not be looked up, and still lets the person find them", async () => {
    mocks.find.mockRejectedValue(NO_ANSWER);
    box();
    write();
    expect(await screen.findByText(/The names in it could not be looked up just now\./u)).toBeTruthy();
    expect(screen.getByRole("searchbox", { name: "Find who or what it is about" })).toBeTruthy();
    answers(one(ELAINE));
    press("Look again");
    expect(await findButton(ON_ELAINE)).toBeTruthy();
  });

  it("says so too when the words were on somebody before, and a press that waited for the names stops there", async () => {
    const isla = person("Isla Kerr");
    box();
    write();
    await findButton(ON_ELAINE);
    // Now it is about somebody else, and that cannot be looked up.
    mocks.find.mockRejectedValue(NO_ANSWER);
    write("Isla Kerr rang about the piper");
    press(ON_ELAINE);
    expect(await screen.findByText("The names in it could not be looked up, so it is still on Elaine Murray by what you wrote before. Check that, then press Keep.")).toBeTruthy();
    expect(mocks.keep).not.toHaveBeenCalled();
    expect(screen.getByText(/^The names in it could not be looked up just now\. It is still on Elaine Murray, by what you wrote before\./u)).toBeTruthy();
    expect(screen.getByRole("searchbox", { name: "Or find somebody else" })).toBeTruthy();
    answers(one(isla));
    press("Look again");
    fireEvent.click(await findButton("Keep on Isla Kerr’s record"));
    await waitFor(() => { expect(mocks.keep).toHaveBeenCalledTimes(1); });
    expect(mocks.keep.mock.calls[0]?.[1].links).toEqual(isla.links);
  });

  const wait = (ms: number): Promise<void> => act(async () => { await new Promise((resolve) => { setTimeout(resolve, ms); }); });
  const TOM = person("Tom Reid");
  const TOMS: NoteThing = { kind: "contact", id: TOM.id };
  const ON_TOM = "Keep on Tom Reid’s record";

  it("tells somebody who has left the box that the note was not kept", async () => {
    let refuse: (error: Error) => void = () => undefined;
    mocks.keep.mockImplementation(() => new Promise<Note>((_resolve, reject) => { refuse = reject; }));
    await pressed();
    cleanup();
    await act(async () => { refuse(new ApiError(403, "no", "FORBIDDEN")); await Promise.resolve(); });
    expect(mocks.addToast).toHaveBeenCalledWith("The note on Elaine Murray’s record and enquiry was not kept. Its words are in Write down.", "error", { person: "catherine", stay: true });
    expect(recallWords("catherine", "note", VENUE)).toMatchObject({ words: WORDS, sending: false, earlier: null });
  });

  it("after a refusal the note goes where its new words say", async () => {
    mocks.keep.mockRejectedValueOnce(new ApiError(429, "slow", "RATE_LIMITED"));
    await pressed();
    await waitFor(() => { expect(alerts()).toContain("so the note is not kept"); });
    answers(one(person("Isla Kerr")));
    write("Isla Kerr rang, wants 90 chairs");
    expect(await findButton("Keep on Isla Kerr’s record")).toBeTruthy();
  });

  it("follows whoever was joined to another record when the press was refused for it", async () => {
    const joined = person("Elaine Murray-Kerr");
    mocks.keep.mockImplementationOnce(() => {
      answers(NOBODY, { on: one(joined) });
      return Promise.reject(new ApiError(409, "merged", "MERGED", undefined, { error: "merged", code: "MERGED", mergedIntoId: joined.id }));
    });
    await pressed();
    expect(await findButton("Keep on Elaine Murray-Kerr’s record")).toBeTruthy();
  });

  it("emptied after a press that nobody answered, it still says so when the box is opened again", async () => {
    mocks.keep.mockRejectedValueOnce(NO_ANSWER);
    await pressed();
    await screen.findByText(LOST);
    write("");
    cleanup();
    box();
    expect(screen.getByText(LOST)).toBeTruthy();
  });

  it("a press that waits for the names does not take words written after it", async () => {
    answers(NOBODY, { on: one(TOM) });
    box(TOMS);
    await findButton(ON_TOM);
    write("Wants 120 chairs");
    press(ON_TOM);
    write("Wants 120 chairs, and");
    await wait(1200);
    expect(mocks.keep).not.toHaveBeenCalled();
    expect(button(ON_TOM)).toBeTruthy();
  });

  it("what was discarded cannot be put over what is written since", async () => {
    box();
    write();
    await findButton(ON_ELAINE);
    press("Discard");
    write("Another note");
    expect(screen.queryByRole("button", { name: "Undo discard" })).toBeNull();
  });

  it("a note come back to that is on nothing is on the record that is open now", async () => {
    answers(NOBODY, { on: one(TOM) });
    box();
    write("Wants 120 chairs");
    await wait(900);
    expect(button("Keep")).toBeTruthy();
    cleanup();
    box(TOMS);
    expect(await findButton(ON_TOM)).toBeTruthy();
  });

  it("somebody the words named before is not offered as a new enquiry once other words stand there", async () => {
    answers({ ...NOBODY, newEnquiry: true });
    box();
    write("Somebody new rang about a wedding in June");
    await findButton("This is a new enquiry");
    write("Elaine Murray rang, and nothing more");
    expect(screen.queryByRole("button", { name: "This is a new enquiry" })).toBeNull();
  });

  it("a refusal after a lost answer leaves it open whether the note was kept", async () => {
    mocks.keep.mockRejectedValueOnce(NO_ANSWER).mockRejectedValueOnce(new ApiError(401, "no", "UNAUTHORIZED"));
    await pressed();
    await screen.findByText(LOST);
    press(ON_ELAINE);
    await waitFor(() => { expect(alerts()).toContain("Your sign-in has expired, so nobody can tell yet whether the note was kept."); });
    expect(recallWords("catherine", "note", VENUE)).toMatchObject({ earlier: "unanswered" });
  });

  it("Enter in the words keeps nothing, and with Ctrl it does", async () => {
    box();
    write();
    await findButton(ON_ELAINE);
    fireEvent.keyDown(words(), { key: "Enter" });
    await settled();
    expect(mocks.keep).not.toHaveBeenCalled();
    fireEvent.keyDown(words(), { key: "Enter", ctrlKey: true });
    await waitFor(() => { expect(mocks.keep).toHaveBeenCalledTimes(1); });
  });

  it("nothing can be written over a note that is on its way", async () => {
    mocks.keep.mockImplementation(() => new Promise<Note>(() => undefined));
    await pressed();
    await findButton(/Keeping it…/u);
    expect(words().closest("fieldset")?.disabled).toBe(true);
  });

  it("discarded after a lost answer, it says that the note may be on the record already", async () => {
    mocks.keep.mockRejectedValueOnce(NO_ANSWER);
    await pressed();
    await screen.findByText(LOST);
    press("Discard");
    expect(screen.getByText("What you discarded may be on the record already: no answer came when it was sent.")).toBeTruthy();
  });

  it("marking words and letting go outside leaves the box open", async () => {
    box();
    write();
    const behind = document.querySelector(".note-backdrop");
    if (behind === null) throw new Error("no backdrop");
    fireEvent.pointerDown(words());
    fireEvent.pointerUp(behind);
    fireEvent.click(behind);
    expect(handlers.onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(behind);
    fireEvent.pointerUp(behind);
    fireEvent.click(behind);
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
    await settled();
  });

  it("one note at a time is taken back, so that the words of neither are lost", async () => {
    const [first, second] = [keptNote("The first"), keptNote("The second")];
    for (const sent of [first, second]) {
      mocks.keep.mockResolvedValueOnce(sent);
      box();
      write(sent.words);
      fireEvent.click(await findButton(ON_ELAINE));
      await waitFor(() => { expect(handlers.onClose).toHaveBeenCalled(); });
      handlers.onClose.mockClear();
      cleanup();
    }
    const answer: (() => void)[] = [];
    mocks.takeBack.mockImplementation(() => new Promise<void>((resolve) => { answer.push(resolve); }));
    box();
    for (const back of screen.getAllByRole("button", { name: "Take it back" })) fireEvent.click(back);
    await settled();
    for (const back of screen.queryAllByRole("button", { name: "Take it back" })) fireEvent.click(back);
    await settled();
    expect(mocks.takeBack).toHaveBeenCalledTimes(1);
    await act(async () => { for (const done of answer) done(); await Promise.resolve(); });
  });

  it("Enter in the search chooses nobody while more than one is found", async () => {
    answers(NOBODY, { search: several(ELAINE, OTHER_ELAINE) });
    box();
    write("120 chairs, not 100");
    const search = await screen.findByRole("searchbox", { name: "Find who or what it is about" });
    fireEvent.change(search, { target: { value: "Elaine" } });
    await screen.findByText("2 found.");
    fireEvent.keyDown(search, { key: "Enter" });
    expect(button("Keep")).toBeTruthy();
  });

  it("says that more fit than are listed", async () => {
    answers(NOBODY, { search: { ...several(ELAINE, OTHER_ELAINE), more: true } });
    box();
    write("120 chairs, not 100");
    fireEvent.change(await screen.findByRole("searchbox", { name: "Find who or what it is about" }), { target: { value: "Elaine" } });
    expect(await screen.findByText("2 found. More fit than are listed: type more of the name.")).toBeTruthy();
  });

  it("says that a search failed, and looks again when asked", async () => {
    mocks.find.mockImplementation((_venue, asked) => ("search" in asked ? Promise.reject(NO_ANSWER) : Promise.resolve(NOBODY)));
    box();
    write("120 chairs, not 100");
    fireEvent.change(await screen.findByRole("searchbox", { name: "Find who or what it is about" }), { target: { value: "Isla" } });
    expect(await screen.findByText(/^It could not be looked up just now\./u)).toBeTruthy();
  });

  it("a deal of the person whose record is open is nobody else", async () => {
    const deal = record("deal", "Kerr ceilidh", { inTouch: { id: TOM.id, name: TOM.name } });
    answers(one(deal), { on: one(TOM) });
    box(TOMS);
    await findButton(ON_TOM);
    write("Kerr ceilidh: 120 chairs");
    await wait(900);
    expect(screen.queryByText(/^The words/u)).toBeNull();
    press(ON_TOM);
    await waitFor(() => { expect(mocks.keep).toHaveBeenCalledTimes(1); });
  });

  it("lets a note go, and brings it back", async () => {
    box();
    write();
    await findButton(ON_ELAINE);
    press("Discard");
    expect(words().value).toBe("");
    expect(recallWords("catherine", "note", VENUE)).toBeNull();
    press("Undo discard");
    expect(words().value).toBe(WORDS);
  });
});

describe("a note put on the wrong person", () => {
  it("can be taken back by whoever kept it, and its words are there again", async () => {
    const sent = keptNote(WORDS);
    mocks.keep.mockResolvedValue(sent);
    const first = box();
    write();
    fireEvent.click(await findButton(ON_ELAINE));
    await waitFor(() => { expect(handlers.onClose).toHaveBeenCalledTimes(1); });
    first.unmount();
    box();
    const kept = screen.getByRole("region", { name: "You kept these just now" });
    expect(within(kept).getByText(WORDS)).toBeTruthy();
    press("Take it back");
    await waitFor(() => { expect(screen.queryByRole("region", { name: "You kept these just now" })).toBeNull(); });
    expect(mocks.takeBack).toHaveBeenCalledWith(VENUE, sent.id);
    expect(words().value).toBe(WORDS);
    // On nobody again, until the names in it are looked up or somebody is chosen.
    expect(recallWords("catherine", "note", VENUE)).toMatchObject({ words: WORDS, on: null, earlier: null });
  });

  it("has its words in the box again when it had gone already, after a press whose answer was lost", async () => {
    box();
    write();
    fireEvent.click(await findButton(ON_ELAINE));
    await waitFor(() => { expect(handlers.onClose).toHaveBeenCalledTimes(1); });
    cleanup();
    box();
    mocks.takeBack.mockRejectedValueOnce(NO_ANSWER).mockRejectedValueOnce(new ApiError(404, "Note not found", "NO_SUCH_NOTE"));
    press("Take it back");
    await waitFor(() => { expect(alerts()).toContain("When the connection is back, press it again."); });
    expect(words().value).toBe("");
    press("Take it back");
    expect(await screen.findByText("The note could not be found on the record any more. Its words are here again, to go where they belong or to be discarded.")).toBeTruthy();
    expect(mocks.takeBack).toHaveBeenCalledTimes(2);
    expect(words().value).toBe(WORDS);
    expect(recallWords("catherine", "note", VENUE)).toMatchObject({ words: WORDS, sort: "in", on: null });
    expect(screen.queryByRole("region", { name: "You kept these just now" })).toBeNull();
  });

  it("stays on the record while another is being written, and comes back once that is kept or discarded", async () => {
    box();
    write();
    fireEvent.click(await findButton(ON_ELAINE));
    await waitFor(() => { expect(handlers.onClose).toHaveBeenCalledTimes(1); });
    cleanup();
    box();
    write("Isla Kerr rang about the piper");
    press("Take it back");
    await waitFor(() => { expect(alerts()).toContain("Keep or discard what you are writing in Write down first: the words of the note you take back go there."); });
    expect(mocks.takeBack).not.toHaveBeenCalled();
    expect(words().value).toBe("Isla Kerr rang about the piper");
    press("Discard");
    let answer: () => void = () => undefined;
    mocks.takeBack.mockImplementation(() => new Promise<void>((resolve) => { answer = resolve; }));
    press("Take it back");
    // Its words come to this field: nothing is put in it meanwhile, by typing or by bringing back what was discarded.
    expect(words().readOnly).toBe(true);
    expect(screen.queryByRole("button", { name: "Undo discard" })).toBeNull();
    expect(screen.getByText("A note is being taken back. Its words come here.")).toBeTruthy();
    await act(async () => { answer(); await Promise.resolve(); });
    await waitFor(() => { expect(words().value).toBe(WORDS); });
    expect(words().readOnly).toBe(false);
    expect(document.activeElement).toBe(words());
    expect(screen.queryByRole("button", { name: "Undo discard" })).toBeNull();
    expect(mocks.takeBack).toHaveBeenCalledTimes(1);
  });

  it.each([
    [NO_ANSWER, "Nobody can tell yet whether the note on Elaine Murray’s record and enquiry was taken back: no answer came. Open Write down and press Take it back again."],
    [new ApiError(409, "late", "TOO_LATE"), "The note on Elaine Murray’s record and enquiry was not taken back, because 10 minutes have passed. It stays there."],
    [new ApiError(401, "no", "UNAUTHORIZED"), "The note on Elaine Murray’s record and enquiry was not taken back, and still stands there. Your sign-in has expired: sign in again in another tab, then open Write down and press Take it back."],
    [new ApiError(429, "slow", "RATE_LIMITED"), "The note on Elaine Murray’s record and enquiry was not taken back, and still stands there. Open Write down and press Take it back again."],
  ])("tells somebody who has left the box that the note was not taken back, and whose record it is on: %s", async (error, says) => {
    box();
    write();
    fireEvent.click(await findButton(ON_ELAINE));
    await waitFor(() => { expect(handlers.onClose).toHaveBeenCalledTimes(1); });
    cleanup();
    let refuse: (reason: Error) => void = () => undefined;
    mocks.takeBack.mockImplementation(() => new Promise<void>((_resolve, reject) => { refuse = reject; }));
    box();
    press("Take it back");
    cleanup();
    mocks.addToast.mockClear();
    await act(async () => { refuse(error); await Promise.resolve(); });
    await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledTimes(1); });
    expect(mocks.addToast).toHaveBeenCalledWith(says, "error", { person: "catherine", stay: true });
    // Nothing of it stands in Write down as if it had come back.
    expect(recallWords("catherine", "note", VENUE)).toBeNull();
  });

  it("is not offered to somebody else on the same computer, and stays where it is when its time has gone", async () => {
    box();
    write();
    fireEvent.click(await findButton(ON_ELAINE));
    await waitFor(() => { expect(handlers.onClose).toHaveBeenCalledTimes(1); });
    cleanup();
    signIn("struan");
    box();
    expect(screen.queryByRole("region", { name: "You kept these just now" })).toBeNull();
    cleanup();
    signIn("catherine");
    mocks.takeBack.mockRejectedValue(NO_ANSWER);
    box();
    press("Take it back");
    await waitFor(() => { expect(alerts()).toContain("No answer came, so nobody can tell yet whether the note was taken back."); });
    expect(screen.getByRole("region", { name: "You kept these just now" })).toBeTruthy();
    mocks.takeBack.mockRejectedValue(new ApiError(409, "late", "TOO_LATE"));
    // Pressed from the keyboard, it goes with its time, and the focus is in the box still.
    const pressed = screen.getByRole("button", { name: "Take it back" });
    pressed.focus();
    fireEvent.click(pressed);
    await waitFor(() => { expect(screen.queryByRole("region", { name: "You kept these just now" })).toBeNull(); });
    expect(document.activeElement).toBe(words());
    expect(alerts()).toContain("10 minutes have passed, so the note can no longer be taken back. It stays where it is.");
    expect(words().value).toBe("");
  });
});
