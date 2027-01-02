import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SentEmail } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { emailSaid, forgetEmailWaits, waitForEmail, type EmailWait } from "../email-later.js";
import { WATCH_AGAIN_MS, WATCH_AT_MOST } from "../use-watched-read.js";

// ---------------------------------------------------------------------------
// An email that was on its way when its press was answered (T-1025): what
// became of it is told once, to somebody whose panel does not say it.
// ---------------------------------------------------------------------------

const email = (state: SentEmail["state"]): SentEmail => ({ state, sentAt: null, why: null, canSendAgain: state === "not_sent" });
const GOING = email("going");
const NOT_SENT = email("not_sent");

const read = vi.fn<EmailWait["read"]>();
const tell = vi.fn<EmailWait["tell"]>();
const isOpen = vi.fn<EmailWait["isOpen"]>();
const wait = (of = "letter"): void => { void waitForEmail({ of, isOpen, read, tell }); };
const turns = (count: number): Promise<unknown> => vi.advanceTimersByTimeAsync(count * WATCH_AGAIN_MS);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  read.mockReset().mockResolvedValue(GOING);
  tell.mockReset();
  isOpen.mockReset().mockReturnValue(false);
});
afterEach(() => {
  forgetEmailWaits();
  vi.useRealTimers();
});

describe("an email that was still on its way", () => {
  it("is asked after every ten seconds, told of once when that is known, and then left alone", async () => {
    read.mockResolvedValueOnce(GOING).mockResolvedValue(NOT_SENT);
    wait();
    await vi.advanceTimersByTimeAsync(WATCH_AGAIN_MS - 1);
    expect(read).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect([read.mock.calls.length, tell.mock.calls.length]).toEqual([1, 0]);
    await turns(1);
    expect(tell.mock.calls).toEqual([[NOT_SENT]]);
    await turns(WATCH_AT_MOST + 5);
    expect([read.mock.calls.length, tell.mock.calls.length]).toEqual([2, 1]);
  });

  it("is not asked after while its enquiry is open, and is told of once the person has gone on", async () => {
    isOpen.mockReturnValue(true);
    read.mockResolvedValue(NOT_SENT);
    wait();
    await turns(3);
    expect([read.mock.calls.length, tell.mock.calls.length]).toEqual([0, 0]);
    isOpen.mockReturnValue(false);
    await turns(1);
    expect(tell.mock.calls).toEqual([[NOT_SENT]]);
  });

  it("is not told of by a notice when its enquiry was opened while it was read, or the panel has said it", async () => {
    read.mockImplementationOnce(() => { isOpen.mockReturnValue(true); return Promise.resolve(NOT_SENT); });
    wait();
    await turns(2);
    expect(tell).not.toHaveBeenCalled();
    emailSaid("letter");
    isOpen.mockReturnValue(false);
    await turns(WATCH_AT_MOST + 1);
    expect(tell).not.toHaveBeenCalled();
  });

  it("is told of as not known when nobody can say after all that time", async () => {
    read.mockRejectedValueOnce(new TypeError("offline"));
    wait();
    await turns(WATCH_AT_MOST);
    expect([read.mock.calls.length, tell.mock.calls.length]).toEqual([WATCH_AT_MOST, 0]);
    await turns(1);
    expect(tell.mock.calls).toEqual([[null]]);
    await turns(3);
    expect(tell).toHaveBeenCalledTimes(1);
  });

  it("is let go without a word when there is nothing left to tell, or it is not theirs to read any more", async () => {
    read.mockResolvedValue(null);
    wait("a");
    await turns(1);
    for (const [of, status] of [["b", 403], ["c", 404]] as const) {
      read.mockRejectedValue(new ApiError(status, "Refused", "REFUSED"));
      wait(of);
      await turns(1);
    }
    await turns(WATCH_AT_MOST + 1);
    expect([read.mock.calls.length, tell.mock.calls.length]).toEqual([3, 0]);
  });

  it("is waited for once, by its latest press, and beside another", async () => {
    read.mockResolvedValue(NOT_SENT);
    wait();
    wait();
    wait("another");
    await turns(1);
    expect(tell).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
