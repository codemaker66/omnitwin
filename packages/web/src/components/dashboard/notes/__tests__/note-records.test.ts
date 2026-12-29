import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../../api/client.js";
import { useAuthStore, type AuthUser } from "../../../../stores/auth-store.js";
import { forgetAllDeskWords, forgetDeskWords, recallWords, unsavedWordsNamed } from "../../desk-words.js";
import { forgetNoteRecords, noteKept, takeBack, useJustKept, type JustKept, type TakeBackEnd } from "../note-records.js";
import { VENUE, asker, note as keptNote } from "./note-people.js";

// ---------------------------------------------------------------------------
// A note on its way back to its writer: for how long it is offered, and where
// its words are while nobody can tell what became of it. Until an answer says,
// a reload, a closed tab and Sign Out ask about it first.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({ mocks: { takeBack: vi.fn<(venueId: string, noteId: string) => Promise<void>>() } }));
vi.mock("../../../../api/notes.js", () => ({ takeBackNote: mocks.takeBack }));

const NO_ANSWER = new ApiError(0, "Network error", "NETWORK_ERROR");
const WORDS = "Elaine Murray rang, wants 120 chairs";
const HOUR = 60 * 60_000;
const TOO_LATE = new ApiError(409, "Ten minutes have passed", "TOO_LATE");
const CATHERINE: AuthUser = { id: "catherine", email: "catherine@example.test", role: "sales", platformRole: "none", venueId: VENUE, name: "Catherine Tait" };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  forgetNoteRecords();
  forgetAllDeskWords();
  useAuthStore.getState().setUser(null);
});

const offered = (): { readonly current: readonly JustKept[] } => renderHook(() => useJustKept("catherine", VENUE)).result;
async function back(one: JustKept | undefined): Promise<TakeBackEnd> {
  if (one === undefined) throw new Error("There is nothing to take back");
  const ends: TakeBackEnd[] = [];
  await act(async () => { ends.push(await takeBack(one)); });
  const [end] = ends;
  if (end === undefined) throw new Error("It never ended");
  return end;
}
function kept(words: string): JustKept {
  return { person: "catherine", venueId: VENUE, note: keptNote(words), place: "Elaine Murray", sort: "in", untilMs: Date.now() + 60_000 };
}
/** Whether the browser asks before a reload or a closed tab, and what Sign Out names. */
function asks(): readonly [boolean, readonly string[]] {
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  return [leaving.defaultPrevented, unsavedWordsNamed("catherine")];
}

describe("a note that can be taken back", () => {
  it("is offered for ten minutes, and for as long as it takes once a press had no answer", async () => {
    const list = offered();
    act(() => { noteKept("catherine", VENUE, keptNote("The first"), asker("Isla Kerr", "2027-06-12"), "note"); });
    act(() => { vi.advanceTimersByTime(60_000); });
    act(() => { noteKept("catherine", VENUE, keptNote(WORDS), asker("Elaine Murray", "2027-06-12"), "in"); });
    mocks.takeBack.mockRejectedValue(NO_ANSWER);
    expect(await back(list.current[0])).toMatchObject({ taken: false });
    act(() => { vi.advanceTimersByTime(HOUR); });
    // Its ten minutes are over, but the press may have taken it: then its words are nowhere else.
    expect(list.current.map((one) => [one.note.words, one.place])).toEqual([[WORDS, "Elaine Murray’s record and enquiry"]]);
    // A press that is refused says no more than is known of the one before it.
    mocks.takeBack.mockRejectedValue(new ApiError(401, "no", "UNAUTHORIZED"));
    expect((await back(list.current[0])).says).toContain("nobody can tell yet whether the note was taken back");
    mocks.takeBack.mockRejectedValue(new ApiError(404, "Note not found", "NO_SUCH_NOTE"));
    expect(await back(list.current[0])).toMatchObject({ taken: true });
    expect(recallWords("catherine", "note", VENUE)).toMatchObject({ words: WORDS, sort: "in" });
    expect(list.current).toEqual([]);
  });

  it("is offered in Write down too when it was pressed where it is read and no answer came", async () => {
    const list = offered();
    const read = keptNote(WORDS);
    mocks.takeBack.mockRejectedValue(NO_ANSWER);
    await back({ person: "catherine", venueId: VENUE, note: read, place: "Elaine Murray", sort: "in", untilMs: Date.now() + 60_000 });
    expect(list.current).toMatchObject([{ note: { id: read.id }, place: "Elaine Murray", untilMs: null }]);
  });
});

describe("a note that stands", () => {
  beforeEach(() => { useAuthStore.getState().setUser(CATHERINE); });

  it("is not said to have gone when its writer may no longer write there, also after a press whose answer was lost", async () => {
    const list = offered();
    const one = kept(WORDS);
    mocks.takeBack.mockRejectedValueOnce(NO_ANSWER).mockRejectedValueOnce(new ApiError(403, "no longer yours", "NOT_YOURS_NOW"));
    await back(one);
    expect(await back(one)).toEqual({
      taken: false, first: false, over: true,
      says: "Your account may no longer write there, so the note was not taken back. It stays where it is.",
      away: `The note on ${one.place} was not taken back, because your account may no longer write there. It stays there.`,
    });
    // Nothing is offered that cannot be done, and its words are where they were: on the record.
    expect(list.current).toEqual([]);
    expect(recallWords("catherine", "note", VENUE)).toBeNull();
    expect(asks()).toEqual([false, []]);
  });

  it("is not said to have gone by a service that knows nothing of taking back", async () => {
    const list = offered();
    const one = kept(WORDS);
    mocks.takeBack.mockRejectedValue(new ApiError(404, "Route not found", "NOT_FOUND"));
    expect(await back(one)).toMatchObject({ taken: false, over: false, says: "The note could not be taken back. It stays where it is." });
    expect(list.current).toHaveLength(1);
    expect(recallWords("catherine", "note", VENUE)).toBeNull();
  });
});

describe("the words of a note being taken back", () => {
  const NOTHING = [false, []] as const;
  const ASKED = [true, ["a note you were taking back"]] as const;
  beforeEach(() => { useAuthStore.getState().setUser(CATHERINE); });

  it("are asked about before the page is left while the press is on its way, and for as long as no answer has come", async () => {
    const one = kept(WORDS);
    let lost: (why: ApiError) => void = () => undefined;
    mocks.takeBack.mockReturnValue(new Promise((_resolve, reject) => { lost = reject; }));
    const ending = takeBack(one);
    expect(asks()).toEqual(ASKED);
    await act(async () => { lost(NO_ANSWER); await ending; });
    act(() => { vi.advanceTimersByTime(HOUR); });
    expect(asks()).toEqual(ASKED);
    expect(recallWords("catherine", "back", one.note.id)).toEqual({ words: WORDS, sort: "in" });
    // Nobody else who signs in is told of it.
    expect(unsavedWordsNamed("euan")).toEqual([]);
  });

  it("are in Write down once they are off the record, and asked about there", async () => {
    const answers = [() => Promise.resolve(), () => Promise.reject(new ApiError(404, "Note not found", "NO_SUCH_NOTE"))];
    for (const answer of answers) {
      const one = kept(WORDS);
      mocks.takeBack.mockRejectedValueOnce(NO_ANSWER).mockImplementationOnce(answer);
      await back(one);
      const end = await back(one);
      expect(end).toMatchObject({ taken: true, words: true });
      expect(end.away).toContain("Its words are in Write down.");
      expect(recallWords("catherine", "note", VENUE)).toMatchObject({ words: WORDS, sort: "in" });
      // One question, for the one place they are in.
      expect(asks()).toEqual([true, ["a note you were writing down"]]);
      forgetAllDeskWords();
      expect(asks()).toEqual(NOTHING);
    }
  });

  it("are not asked about once an answer says that the note stands where it was", async () => {
    // Refused at the first press, and too late even where the press before it had no answer.
    mocks.takeBack.mockRejectedValue(new ApiError(429, "no", "RATE_LIMITED"));
    await back(kept(WORDS));
    expect(asks()).toEqual(NOTHING);
    const late = kept(WORDS);
    mocks.takeBack.mockRejectedValue(NO_ANSWER);
    await back(late);
    expect(asks()).toEqual(ASKED);
    mocks.takeBack.mockRejectedValue(TOO_LATE);
    expect((await back(late)).says).toContain("It stays where it is.");
    expect(asks()).toEqual(NOTHING);
    expect(recallWords("catherine", "note", VENUE)).toBeNull();
  });

  it("are still asked about when a press is refused after one that had no answer", async () => {
    const one = kept(WORDS);
    mocks.takeBack.mockRejectedValue(NO_ANSWER);
    await back(one);
    mocks.takeBack.mockRejectedValue(new ApiError(401, "no", "UNAUTHORIZED"));
    await back(one);
    expect(asks()).toEqual(ASKED);
  });

  it("of two notes never take each other's place", async () => {
    const [first, second] = [kept(WORDS), kept("Isla Kerr rang about the piano")];
    mocks.takeBack.mockRejectedValue(NO_ANSWER);
    await back(first);
    await back(second);
    expect(asks()).toEqual([true, ["2 notes you were taking back"]]);
    mocks.takeBack.mockResolvedValue(undefined);
    await back(second);
    expect(recallWords("catherine", "note", VENUE)).toMatchObject({ words: "Isla Kerr rang about the piano" });
    expect(recallWords("catherine", "back", first.note.id)).toMatchObject({ words: WORDS });
    // The first waits until the second's words have gone where they belong.
    expect(await back(first)).toMatchObject({ taken: false, first: true });
    expect(asks()).toEqual([true, ["a note you were writing down", "a note you were taking back"]]);
  });

  it("stay let go when their writer has chosen to leave them, whatever the answer says then", async () => {
    let answered: () => void = () => undefined;
    const answers = [() => Promise.resolve(), () => Promise.reject(NO_ANSWER)];
    for (const answer of answers) {
      mocks.takeBack.mockReturnValue(new Promise<void>((resolve) => { answered = resolve; }).then(answer));
      const ending = takeBack(kept(WORDS));
      forgetDeskWords("catherine");
      const away: string[] = [];
      await act(async () => { answered(); away.push((await ending).away); });
      expect(asks()).toEqual(NOTHING);
      expect(recallWords("catherine", "note", VENUE)).toBeNull();
      expect(away.join()).toContain("note on Elaine Murray was taken back");
      expect(away.join()).not.toContain("Its words are in Write down");
    }
  });
});
