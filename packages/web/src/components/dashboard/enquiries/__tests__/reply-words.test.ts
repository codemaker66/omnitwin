import { describe, expect, it } from "vitest";
import type { SentEmail } from "@omnitwin/types";
import { isReplyUnsent, reworded, worthKeeping, type EarlierPress, type ReplyWords } from "../reply-words.js";

// ---------------------------------------------------------------------------
// One letter, one key: which words are kept as not sent, and when a changed
// letter becomes another letter.
// ---------------------------------------------------------------------------

const KEY = "00000000-0000-4000-8000-0000000000c1";
const OTHER = "00000000-0000-4000-8000-0000000000c2";

const letter: ReplyWords = {
  enquiryId: "e1", title: "Fiona Baird", subject: "Your enquiry", body: "Dear Fiona,", touched: false, said: null, checkedAtMs: null,
  seen: { replyIds: [], firstResponseAt: null, proposalSentAt: null, status: "submitted" }, clientKey: KEY, step: null, earlier: null, since: null,
};
const kept = (state: SentEmail["state"]): EarlierPress =>
  ({ replyId: "r1", email: { state, sentAt: null, why: null, canSendAgain: state !== "going" } });

describe("a reply that has not gone", () => {
  it("is one that somebody wrote in, or pressed, until its email has gone or is on its way", () => {
    expect(isReplyUnsent(letter)).toBe(false);
    expect(isReplyUnsent({ ...letter, touched: true })).toBe(true);
    expect(isReplyUnsent({ ...letter, step: "email" })).toBe(true);
    expect(isReplyUnsent({ ...letter, earlier: "unanswered" })).toBe(true);
    expect(isReplyUnsent({ ...letter, earlier: kept("not_sent") })).toBe(true);
    expect(isReplyUnsent({ ...letter, earlier: kept("unknown") })).toBe(true);
    expect(isReplyUnsent({ ...letter, touched: true, earlier: kept("going") })).toBe(false);
  });
});

describe("a press that sent nothing", () => {
  it("keeps a letter that somebody wrote in, pressed or was stopped at, and no other", () => {
    expect(worthKeeping(letter)).toBeNull();
    for (const kept of [
      { ...letter, touched: true }, { ...letter, earlier: "unanswered" as const },
      { ...letter, since: { what: "approved" as const, at: "2026-09-24T09:12:00.000Z", byName: null, channel: null } },
    ]) expect(worthKeeping(kept)).toBe(kept);
  });
});

describe("changing the words", () => {
  it("leaves a letter that was never pressed its key", () => {
    expect(reworded(letter, { body: "Dear Ms Baird," }, OTHER)).toEqual({ ...letter, body: "Dear Ms Baird,", touched: true });
  });

  it("makes another letter of one that was pressed, and says whether the first may have gone", () => {
    const after = (earlier: EarlierPress): readonly [string, EarlierPress] => {
      const next = reworded({ ...letter, earlier }, { body: "Dear Ms Baird," }, OTHER);
      return [next.clientKey, next.earlier];
    };
    expect(after("unanswered")).toEqual([OTHER, "changed"]);
    expect(after("changed")).toEqual([OTHER, "changed"]);
    expect(after(kept("unknown"))).toEqual([OTHER, "changed"]);
    // That one certainly did not go.
    expect(after(kept("not_sent"))).toEqual([OTHER, null]);
  });

  it("changes nothing when the words are the same, and keeps a subject to one line", () => {
    const pressed: ReplyWords = { ...letter, earlier: "unanswered" };
    expect(reworded(pressed, { body: letter.body }, OTHER)).toBe(pressed);
    expect(reworded(letter, { subject: "Your\tenquiry\r\nto us" }, OTHER).subject).toBe("Your enquiry to us");
  });
});
