import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Note, NotesPage } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import type { NoteThing } from "../../../../api/notes.js";
import { useAuthStore, type AuthUser } from "../../../../stores/auth-store.js";
import { useToastStore } from "../../../../stores/toast-store.js";
import { forgetAllDeskWords, keepWords, recallWords } from "../../desk-words.js";
import { newNote, withWords } from "../note-draft.js";
import { forgetNoteRecords, noteKept, openRecord, useBoxOpener } from "../note-records.js";
import { NotesOn } from "../NotesOn.js";
import { VENUE, madeId, note, person } from "./note-people.js";

// ---------------------------------------------------------------------------
// The calls and notes on whatever is open: what each says, the older ones,
// who may see them at all, taking one's own back, and a read that fails.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({
  mocks: {
    read: vi.fn<(venueId: string, thing: NoteThing, before: string | null, signal?: AbortSignal) => Promise<NotesPage>>(),
    takeBack: vi.fn<(venueId: string, noteId: string) => Promise<void>>(),
  },
}));
vi.mock("../../../../api/notes.js", () => ({ readNotes: mocks.read, takeBackNote: mocks.takeBack }));

const NO_ANSWER = new ApiError(0, "Network error", "NETWORK_ERROR");
const ELAINE: NoteThing = { kind: "contact", id: madeId() };
const DEAL = madeId();
const page = (notes: readonly Note[], older: string | null = null): NotesPage => ({ notes: [...notes], older });
const rows = (): readonly string[] => within(screen.getByRole("list")).getAllByRole("listitem").map((row) => row.textContent ?? "");
const show = (thing: NoteThing = ELAINE, venueId = VENUE): ReturnType<typeof render> => render(<NotesOn venueId={venueId} thing={thing} />);
const settled = async (): Promise<void> => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

function signIn(role: string, overrides: Partial<AuthUser> = {}): void {
  useAuthStore.getState().setUser({ id: "catherine", email: "catherine@example.test", name: "Catherine Tait", role, platformRole: "none", venueId: VENUE, ...overrides });
}

beforeEach(() => {
  vi.clearAllMocks();
  signIn("staff");
  mocks.read.mockResolvedValue(page([]));
  mocks.takeBack.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  forgetNoteRecords();
  forgetAllDeskWords();
  useAuthStore.getState().setUser(null);
});

describe("the calls and notes on what is open", () => {
  it("says of each what it was, which way, who wrote it, when on the venue's clock, and what else it is on", async () => {
    mocks.read.mockResolvedValue(page([
      note("Ring back Friday", { kind: "call", direction: "in", at: "2026-06-12T13:05:00.000Z", links: [{ kind: "contact", id: ELAINE.id, name: "Elaine Murray" }, { kind: "deal", id: DEAL, name: "Murray wedding" }] }),
      note("Asked about the piper", { kind: "call", direction: "out", author: "Struan Lomond", at: "2026-06-11T09:00:00.000Z" }),
      note("Prefers a later start.\nTwo lines", { at: "2024-06-10T09:00:00.000Z" }),
    ]));
    show();
    await screen.findByRole("list");
    expect(screen.getByRole("region", { name: "Calls and notes" })).toBeTruthy();
    expect(rows()).toEqual([
      "They rang usCatherine Tait, Fri 12 Jun 2026, 14:05Ring back FridayOn the deal Murray wedding",
      "We rang themStruan Lomond, Thu 11 Jun 2026, 10:00Asked about the piper",
      "NoteCatherine Tait, Mon 10 Jun 2024, 10:00Prefers a later start.\nTwo lines",
    ]);
    expect(mocks.read).toHaveBeenCalledTimes(1);
    expect(mocks.read).toHaveBeenCalledWith(VENUE, ELAINE, null, expect.any(AbortSignal));
    expect(screen.queryByRole("button", { name: "Older" })).toBeNull();
  });

  it("goes on to the older ones from where it stopped, each once", async () => {
    const [first, second, third] = [note("Third"), note("Second"), note("First")];
    mocks.read.mockResolvedValueOnce(page([first, second], "older-than-second")).mockResolvedValueOnce(page([second, third]));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Older" }));
    await waitFor(() => { expect(rows()).toHaveLength(3); });
    expect(mocks.read).toHaveBeenLastCalledWith(VENUE, ELAINE, "older-than-second", expect.any(AbortSignal));
    expect(screen.queryByRole("button", { name: "Older" })).toBeNull();
  });

  it("says so when there are none, and leaves out what Venviewer records of itself", async () => {
    mocks.read.mockResolvedValue(page([note("Opportunity created from enquiry.", { kind: "system" })]));
    show();
    expect(await screen.findByText("None yet.")).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("is read again when a note is kept from the header, and what is shown stays until the answer", async () => {
    mocks.read.mockResolvedValueOnce(page([note("The first")]));
    show();
    await screen.findByText("The first");
    let answer: (next: NotesPage) => void = () => undefined;
    mocks.read.mockImplementationOnce(() => new Promise<NotesPage>((resolve) => { answer = resolve; }));
    const kept = note("The second");
    act(() => { noteKept("catherine", VENUE, kept, person("Elaine Murray"), "note"); });
    expect(rows()).toHaveLength(1);
    await act(async () => { answer(page([kept, note("The first")])); await Promise.resolve(); });
    await waitFor(() => { expect(rows()).toHaveLength(2); });
  });

  it("begins afresh for another record, and never shows one's notes under the other", async () => {
    mocks.read.mockResolvedValueOnce(page([note("About Elaine")]));
    const shown = show();
    await screen.findByText("About Elaine");
    mocks.read.mockImplementationOnce(() => new Promise<NotesPage>(() => undefined));
    shown.rerender(<NotesOn venueId={VENUE} thing={{ kind: "contact", id: DEAL }} />);
    expect(screen.queryByText("About Elaine")).toBeNull();
    expect(screen.getByText("Reading the notes…")).toBeTruthy();
  });
});

describe("who sees them", () => {
  it.each([
    ["a hallkeeper, of a person", "hallkeeper", "contact"],
    ["a hallkeeper, of a deal", "hallkeeper", "deal"],
    ["sales, of a booking", "sales", "booking"],
    ["sales, of an event", "sales", "event"],
    ["a planner, of a booking", "planner", "booking"],
    ["a client, of a person", "client", "contact"],
  ] as const)("shows nothing and asks nothing: %s", async (_, role, kind) => {
    signIn(role);
    const { container } = show({ kind, id: DEAL });
    await settled();
    expect(container.textContent).toBe("");
    expect(mocks.read).not.toHaveBeenCalled();
    expect(openRecord()).toBeNull();
  });

  it("shows nothing of another venue's", async () => {
    show(ELAINE, "00000000-0000-4000-8000-0000000000f2");
    await settled();
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it.each([["hallkeeper", "booking"], ["sales", "enquiry"], ["manager", "event"]] as const)("shows them to %s on a %s", async (role, kind) => {
    signIn(role);
    show({ kind, id: DEAL });
    expect(await screen.findByText("None yet.")).toBeTruthy();
  });
});

describe("what the header writes about", () => {
  function Header({ open }: { readonly open: (thing: NoteThing) => void }): null {
    useBoxOpener(open);
    return null;
  }

  it("is what is open here while it is shown, and the box opens on it from here too", async () => {
    const open = vi.fn();
    const shown = render(<><Header open={open} /><NotesOn venueId={VENUE} thing={ELAINE} /></>);
    await screen.findByText("None yet.");
    expect(openRecord()).toEqual(ELAINE);
    fireEvent.click(screen.getByRole("button", { name: "Write one down" }));
    expect(open).toHaveBeenCalledWith(ELAINE);
    shown.unmount();
    expect(openRecord()).toBeNull();
  });

  it("is not another venue's record, for a platform admin who reads there", async () => {
    signIn("admin", { platformRole: "admin", venueId: "00000000-0000-4000-8000-0000000000f2" });
    render(<><Header open={vi.fn()} /><NotesOn venueId={VENUE} thing={ELAINE} /></>);
    await screen.findByText("None yet.");
    expect(openRecord()).toBeNull();
    expect(screen.queryByRole("button", { name: "Write one down" })).toBeNull();
  });
});

describe("one's own, taken back", () => {
  const mine = (words: string): Note => note(words, { takeBackUntil: new Date(Date.now() + 9 * 60_000).toISOString() });

  it("is offered on what the server says is still one's own to take, and its words go back to Write down", async () => {
    const own = mine("120 chairs");
    mocks.read.mockResolvedValueOnce(page([own, note("Somebody else's")]));
    show();
    await screen.findByText("120 chairs");
    // Only on that one: getByRole refuses two.
    const takeBack = screen.getByRole("button", { name: "Take it back" });
    mocks.read.mockResolvedValueOnce(page([note("Somebody else's")]));
    fireEvent.click(takeBack);
    expect(await screen.findByText(/^Taken back: nobody reads it any more\. Its words are in Write down/u)).toBeTruthy();
    expect(mocks.takeBack).toHaveBeenCalledWith(VENUE, own.id);
    expect(rows()).toHaveLength(1);
    expect(recallWords("catherine", "note", VENUE)).toMatchObject({ words: "120 chairs" });
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Calls and notes" }));
  });

  it.each([["being written there", false], ["on its way from there", true]] as const)("takes nothing back while something else is %s, and says what to do first", async (_, sending) => {
    keepWords("catherine", "note", VENUE, { ...withWords(newNote(VENUE, null), "Something else", null), sending });
    mocks.read.mockResolvedValueOnce(page([mine("120 chairs")]));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Take it back" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Keep or discard what you are writing in Write down first: the words of the note you take back go there.");
    expect(mocks.takeBack).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(1);
    expect(recallWords("catherine", "note", VENUE)).toMatchObject({ words: "Something else" });
    // Kept or discarded: now it goes, and no word of either is lost.
    act(() => { keepWords("catherine", "note", VENUE, null); });
    fireEvent.click(screen.getByRole("button", { name: "Take it back" }));
    await waitFor(() => { expect(recallWords("catherine", "note", VENUE)).toMatchObject({ words: "120 chairs" }); });
    expect(mocks.takeBack).toHaveBeenCalledTimes(1);
  });

  it("one note at a time is taken back, so that the words of neither are lost", async () => {
    const answer: (() => void)[] = [];
    mocks.takeBack.mockImplementation(() => new Promise<void>((resolve) => { answer.push(resolve); }));
    mocks.read.mockResolvedValue(page([mine("The first"), mine("The second")]));
    show();
    await screen.findByText("The first");
    for (const back of screen.getAllByRole("button", { name: "Take it back" })) fireEvent.click(back);
    await settled();
    for (const back of screen.queryAllByRole("button", { name: "Take it back" })) fireEvent.click(back);
    await settled();
    expect(mocks.takeBack).toHaveBeenCalledTimes(1);
    await act(async () => { for (const done of answer) done(); await Promise.resolve(); });
  });

  it("a call of ours comes back as one of ours", async () => {
    mocks.read.mockResolvedValueOnce(page([{ ...mine("Asked about the piper"), kind: "call", direction: "out" }])).mockResolvedValue(page([]));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Take it back" }));
    await screen.findByText(/^Taken back: nobody reads it any more\./u);
    expect(recallWords("catherine", "note", VENUE)).toMatchObject({ words: "Asked about the piper", sort: "out" });
  });

  it("taken back, it stands in the list no longer, also before the list is read again", async () => {
    mocks.read.mockResolvedValueOnce(page([mine("120 chairs"), note("Somebody else's")])).mockImplementation(() => new Promise<NotesPage>(() => undefined));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Take it back" }));
    await screen.findByText(/^Taken back: nobody reads it any more\./u);
    expect(rows()).toHaveLength(1);
  });

  it("older notes that come after the list was read again leave no gap in it", async () => {
    const [fourth, third, second, first] = [note("Fourth"), note("Third"), note("Second"), note("First")];
    let older: (next: NotesPage) => void = () => undefined;
    mocks.read.mockResolvedValueOnce(page([third, second], "before-second"));
    show();
    const button = await screen.findByRole("button", { name: "Older" });
    mocks.read.mockImplementationOnce(() => new Promise<NotesPage>((resolve) => { older = resolve; }));
    fireEvent.click(button);
    await settled();
    // One more is kept meanwhile, and the newest two are read again: "Second" is among the older ones now.
    mocks.read.mockResolvedValueOnce(page([fourth, third], "before-third"));
    act(() => { noteKept("catherine", VENUE, fourth, person("Elaine Murray"), "note"); });
    await waitFor(() => { expect(screen.getByText("Fourth")).toBeTruthy(); });
    await act(async () => { older(page([first])); await Promise.resolve(); });
    const shown = rows().map((row) => ["Fourth", "Third", "Second", "First"].find((words) => row.includes(words)));
    if (shown.includes("First")) expect(shown).toContain("Second");
    else expect(screen.getByRole("button", { name: "Older" })).toBeTruthy();
  });

  it("tells somebody who has left the page how it ended, and what it was on", async () => {
    const own = { ...mine("120 chairs"), links: [{ kind: "contact" as const, id: ELAINE.id, name: "Elaine Murray" }, { kind: "deal" as const, id: DEAL, name: "Murray wedding" }] };
    let settle: (error: Error | null) => void = () => undefined;
    mocks.takeBack.mockImplementation(() => new Promise<void>((resolve, reject) => { settle = (error) => { if (error === null) resolve(); else reject(error); }; }));
    for (const [error, notice] of [
      [NO_ANSWER, { type: "error", stays: true, message: "Nobody can tell yet whether the note on Elaine Murray and the deal Murray wedding was taken back: no answer came. Open Write down and press Take it back again." }],
      [null, { type: "success", message: "The note on Elaine Murray and the deal Murray wedding was taken back. Its words are in Write down." }],
    ] as const) {
      mocks.read.mockResolvedValueOnce(page([own]));
      const shown = show();
      fireEvent.click(await screen.findByRole("button", { name: "Take it back" }));
      shown.unmount();
      await act(async () => { settle(error); await Promise.resolve(); });
      await waitFor(() => { expect(useToastStore.getState().toasts.at(-1)).toMatchObject(notice); });
    }
    expect(recallWords("catherine", "note", VENUE)).toMatchObject({ words: "120 chairs" });
  });

  it("has the focus on the heading once its time has gone, and on the button where another press can be made", async () => {
    const own = mine("120 chairs");
    mocks.read.mockResolvedValueOnce(page([own])).mockResolvedValue(page([{ ...own, takeBackUntil: null }]));
    mocks.takeBack.mockRejectedValueOnce(NO_ANSWER).mockRejectedValueOnce(new ApiError(409, "late", "TOO_LATE"));
    show();
    const pressed = await screen.findByRole("button", { name: "Take it back" });
    pressed.focus();
    fireEvent.click(pressed);
    await screen.findByRole("alert");
    expect(document.activeElement).toBe(pressed);
    fireEvent.click(pressed);
    await waitFor(() => { expect(screen.queryByRole("button", { name: "Take it back" })).toBeNull(); });
    expect(screen.getByRole("alert").textContent).toBe("10 minutes have passed, so the note can no longer be taken back. It stays where it is.");
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Calls and notes" }));
    expect(rows()).toHaveLength(1);
  });

  it("does not say it is taken back when no answer came", async () => {
    mocks.takeBack.mockRejectedValue(NO_ANSWER);
    mocks.read.mockResolvedValueOnce(page([mine("120 chairs")]));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Take it back" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "No answer came, so nobody can tell yet whether the note was taken back. When the connection is back, press it again.");
    expect(rows()).toHaveLength(1);
    // Pressed again, it had gone: the first press took it. Its words are on no record, so they are in Write down.
    mocks.takeBack.mockRejectedValue(new ApiError(404, "Note not found", "NO_SUCH_NOTE"));
    fireEvent.click(screen.getByRole("button", { name: "Take it back" }));
    expect(await screen.findByText(/^The note could not be found on the record any more\. Its words are in Write down/u)).toBeTruthy();
    expect(screen.queryByText("120 chairs")).toBeNull();
    expect(recallWords("catherine", "note", VENUE)).toMatchObject({ words: "120 chairs" });
  });
});

describe("a read that fails", () => {
  it("says so, and reads again when asked", async () => {
    mocks.read.mockRejectedValueOnce(NO_ANSWER);
    show();
    expect(await screen.findByText("The notes could not be read just now.")).toBeTruthy();
    expect(screen.queryByText("None yet.")).toBeNull();
    mocks.read.mockResolvedValueOnce(page([note("120 chairs")]));
    fireEvent.click(screen.getByRole("button", { name: "Read them again" }));
    expect(await screen.findByText("120 chairs")).toBeTruthy();
    expect(screen.queryByText("The notes could not be read just now.")).toBeNull();
  });

  it("keeps what is shown when the newest or the older ones cannot be read, and says what may be missing", async () => {
    mocks.read.mockResolvedValueOnce(page([note("120 chairs")], "older"));
    show();
    const older = await screen.findByRole("button", { name: "Older" });
    mocks.read.mockRejectedValueOnce(NO_ANSWER);
    fireEvent.click(older);
    expect(await screen.findByText("The older notes could not be read just now. Press Older again.")).toBeTruthy();
    mocks.read.mockRejectedValueOnce(NO_ANSWER);
    act(() => { noteKept("catherine", VENUE, note("New"), person("Elaine Murray"), "note"); });
    expect(await screen.findByText("The latest notes could not be read, so a newer one may be missing here.")).toBeTruthy();
    expect(rows()).toHaveLength(1);
  });
});
