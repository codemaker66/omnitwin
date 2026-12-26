import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { CloseNight, Night, NightItem, ReviewNight } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { useToastStore } from "../../../../stores/toast-store.js";
import { SATURDAY } from "../../../../test/night-board.js";
import { CHAIR, chair, door, LOOK, OFFICE_VENUE, officeNight, signInOffice, WINE, wine } from "../../../../test/office-night.js";
import { forgetAllDeskWords, keepWords, recallWords } from "../../desk-words.js";
import { keepThing, nightReviewRecord, readReview, reviewBody, withAmount, withNothing, type NightReviewWords } from "../night-review-draft.js";
import { PRESS_TIMEOUT_MS, useNightPresses } from "../use-night-presses.js";

type Send<Body> = (venueId: string, day: string, body: Body, signal?: AbortSignal) => Promise<Night>;
const { reviewMock, closeMock, getMock } = vi.hoisted(() => ({
  reviewMock: vi.fn<Send<ReviewNight>>(), closeMock: vi.fn<Send<CloseNight>>(), getMock: vi.fn<(venueId: string, day: string, signal?: AbortSignal) => Promise<Night>>(),
}));
vi.mock("../../../../api/night-close.js", () => ({ reviewNight: reviewMock, closeNight: closeMock, getNight: getMock }));

const ELAINE = "elaine";
const RECORD = nightReviewRecord(OFFICE_VENUE, SATURDAY);
const night = officeNight();
const wordsOf = (item: NightItem): string => item.words;

/** Wine at £132 and nothing for the chair, typed and kept. */
function choose(): { readonly body: ReviewNight; readonly kept: NightReviewWords } {
  let kept: NightReviewWords | null = null;
  for (const [id, step] of [[WINE, "132"], [CHAIR, null]] as const) {
    const read = readReview(night, wordsOf, kept).things.get(id);
    if (read === undefined) throw new Error("That thing is not on the night.");
    kept = keepThing(kept, { venueId: OFFICE_VENUE, day: SATURDAY }, id, step === null ? withNothing(read, true) : withAmount(read, step));
  }
  const body = reviewBody(night, readReview(night, wordsOf, kept));
  if (kept === null || body === null) throw new Error("There was nothing to send.");
  keepWords(ELAINE, "night", RECORD, kept);
  return { body, kept };
}

const looked = officeNight({
  standing: "reviewed", review: LOOK, items: [wine({ decided: true, chargeMinor: 13_200 }), chair({ decided: true }), door({ decided: true })],
});

const onNight = vi.fn<(day: string, night: Night) => void>();
const onChanged = vi.fn<(day: string) => void>();
const desk = () => renderHook(() => useNightPresses({ venueId: OFFICE_VENUE, nameOf: () => "Saturday 5 June", onNight, onChanged }));
const settle = (): Promise<void> => act(async () => { for (let turn = 0; turn < 8; turn += 1) await Promise.resolve(); });
const toasts = (): readonly (readonly [string, string])[] => useToastStore.getState().toasts.map((toast) => [toast.type, toast.message]);

beforeEach(() => {
  signInOffice({ id: ELAINE });
  useToastStore.setState({ toasts: [] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
  forgetAllDeskWords();
  useToastStore.setState({ toasts: [] });
});

describe("the look through a night", () => {
  it("goes once for two presses, shows the night it was answered with, and lets go what was typed", async () => {
    const { body, kept } = choose();
    reviewMock.mockResolvedValue(looked);
    const { result } = desk();
    act(() => { result.current.lookThrough(SATURDAY, body, kept); result.current.lookThrough(SATURDAY, body, kept); });
    expect(result.current.busy).toEqual({ day: SATURDAY, press: "look" });
    await settle();
    expect(reviewMock).toHaveBeenCalledTimes(1);
    expect(onNight.mock.calls).toEqual([[SATURDAY, looked]]);
    expect([result.current.busy, result.current.outcomeOf(SATURDAY)?.kind]).toEqual([null, "done"]);
    expect(recallWords(ELAINE, "night", RECORD)).toBeNull();
  });

  it("keeps what was typed after it was sent", async () => {
    const { body, kept } = choose();
    reviewMock.mockResolvedValue(looked);
    const { result } = desk();
    act(() => { result.current.lookThrough(SATURDAY, body, kept); });
    const since = { ...kept };
    keepWords(ELAINE, "night", RECORD, since);
    await settle();
    expect(recallWords(ELAINE, "night", RECORD)).toBe(since);
  });

  it("says that something came in, keeps every word and reads the night again", async () => {
    const { body, kept } = choose();
    reviewMock.mockRejectedValue(new ApiError(409, "Something on this night has changed since you opened it.", "NIGHT_CHANGED"));
    const { result } = desk();
    act(() => { result.current.lookThrough(SATURDAY, body, kept); });
    await settle();
    expect(result.current.outcomeOf(SATURDAY)).toEqual({
      press: "look", kind: "failed", changed: true,
      words: "Something came in or was changed after this night was read, so nothing was saved. What you typed is still here. Read what is new, then press again.",
    });
    expect(onChanged.mock.calls).toEqual([[SATURDAY]]);
    expect(recallWords(ELAINE, "night", RECORD)).toBe(kept);
  });

  it("is saved where the night, read after a lost answer, shows it", async () => {
    const { body, kept } = choose();
    reviewMock.mockRejectedValue(new TypeError("Failed to fetch"));
    let answer: (read: Night) => void = () => undefined;
    getMock.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const { result } = desk();
    act(() => { result.current.lookThrough(SATURDAY, body, kept); });
    await settle();
    expect(result.current.outcomeOf(SATURDAY)).toMatchObject({ kind: "asking", words: "No answer came, so nobody can tell whether this was saved. What you typed is still here." });
    answer(looked);
    await settle();
    expect(result.current.outcomeOf(SATURDAY)?.kind).toBe("done");
    expect(recallWords(ELAINE, "night", RECORD)).toBeNull();
  });

  it("says that the night does not show it, or that nobody can tell while that cannot be read either", async () => {
    const { body, kept } = choose();
    reviewMock.mockRejectedValue(new ApiError(503, "", ""));
    getMock.mockResolvedValueOnce(night).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { result } = desk();
    act(() => { result.current.lookThrough(SATURDAY, body, kept); });
    await settle();
    expect(result.current.outcomeOf(SATURDAY)).toMatchObject({ kind: "failed", words: "No answer came, and the night does not show what you chose. It is still here: press again." });
    act(() => { result.current.lookThrough(SATURDAY, body, kept); });
    await settle();
    expect(result.current.outcomeOf(SATURDAY)).toMatchObject({ kind: "failed", words: "No answer came, so nobody can tell whether this was saved. What you typed is still here." });
    expect(recallWords(ELAINE, "night", RECORD)).toBe(kept);
  });

  it("does not wait for ever on a line that never answers", async () => {
    vi.useFakeTimers();
    const { body, kept } = choose();
    reviewMock.mockReturnValue(new Promise(() => undefined));
    getMock.mockResolvedValue(night);
    const { result } = desk();
    act(() => { result.current.lookThrough(SATURDAY, body, kept); });
    await act(async () => { await vi.advanceTimersByTimeAsync(PRESS_TIMEOUT_MS); });
    expect([result.current.busy, result.current.outcomeOf(SATURDAY)?.kind, reviewMock.mock.calls[0]?.[3]?.aborted]).toEqual([null, "failed", true]);
  });

  it("tells somebody who has left the page what did not go, by the night's name", async () => {
    const { body, kept } = choose();
    reviewMock.mockRejectedValue(new ApiError(401, "Session expired", "UNAUTHORIZED"));
    const { result, unmount } = desk();
    act(() => { result.current.lookThrough(SATURDAY, body, kept); });
    unmount();
    await settle();
    expect(toasts()).toEqual([["error", "Saturday 5 June: Your sign-in has run out, so nothing was saved. What you typed is kept on the Nights page: sign in again, then press once more."]]);
    expect(recallWords(ELAINE, "night", RECORD)).toBe(kept);
  });

  it("brings the night to the page they came back to, where the press ends after they left", async () => {
    const { body, kept } = choose();
    reviewMock.mockResolvedValue(looked);
    const first = desk();
    act(() => { first.result.current.lookThrough(SATURDAY, body, kept); });
    first.unmount();
    desk();
    await settle();
    expect(onNight.mock.calls).toEqual([[SATURDAY, looked]]);
    expect(toasts()).toEqual([["success", "Saturday 5 June: looked through."]]);
  });

  it("never reads the night again with the next person's sign-in, nor tells them of it", async () => {
    const { body, kept } = choose();
    reviewMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const { result } = desk();
    act(() => { result.current.lookThrough(SATURDAY, body, kept); });
    act(() => { signInOffice({ id: "morag" }); });
    await settle();
    expect(getMock).not.toHaveBeenCalled();
    expect([result.current.outcomeOf(SATURDAY)?.kind, toasts()]).toEqual(["asking", []]);
  });
});

describe("the office's close of a night that nobody closed", () => {
  const open = officeNight({ standing: "open", close: null });

  it("is the same close when it is sent again after a lost answer, and a new one after a refusal", async () => {
    closeMock.mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new ApiError(409, "Jamie opened this night again after you closed it. Look through it and close it again.", "NIGHT_REOPENED_SINCE"))
      .mockResolvedValueOnce(night);
    getMock.mockResolvedValue(open);
    const { result } = desk();
    act(() => { result.current.closeIt(SATURDAY); });
    await settle();
    expect(result.current.outcomeOf(SATURDAY)).toMatchObject({ press: "close", kind: "failed", words: "No answer came, and the night is still not closed. Press again." });
    act(() => { result.current.closeIt(SATURDAY); });
    await settle();
    expect(result.current.outcomeOf(SATURDAY)).toMatchObject({ kind: "failed", changed: true, words: "Jamie opened this night again after you closed it. Look through it and close it again." });
    act(() => { result.current.closeIt(SATURDAY); });
    await settle();
    expect(result.current.outcomeOf(SATURDAY)?.kind).toBe("done");
    const keys = closeMock.mock.calls.map(([, , body]) => body.key);
    expect([keys[0] === keys[1], keys[1] === keys[2]]).toEqual([true, false]);
  });

  it("does not say closed where the close was taken back before the press was answered", async () => {
    closeMock.mockResolvedValue(open);
    const { result } = desk();
    act(() => { result.current.closeIt(SATURDAY); });
    await settle();
    expect(result.current.outcomeOf(SATURDAY)).toMatchObject({ kind: "failed", words: "Somebody has opened this night again since it was closed. Press again to close it." });
    expect(onNight.mock.calls).toEqual([[SATURDAY, open]]);
  });
});
