import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LetterDay, SendEnquiryReplyInput, SentEmail, SentEnquiryReply } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { forgetAllDeskWords, forgetDeskWords, keepWords, recallWords, unsavedWordsNamed } from "../../desk-words.js";
import type { ReplyWords } from "../reply-words.js";
import { pressSend, type LetterPress, type PressEnd } from "../send-letter.js";

// ---------------------------------------------------------------------------
// One press of Send: what is sent, what is kept, and what is said to have
// happened, for every answer and for none.
// ---------------------------------------------------------------------------

const { sendEnquiryReply } = vi.hoisted(() => ({ sendEnquiryReply: vi.fn<(id: string, letter: SendEnquiryReplyInput) => Promise<SentEnquiryReply>>() }));
vi.mock("../../../../api/enquiries.js", async (original) => ({ ...await original<typeof import("../../../../api/enquiries.js")>(), sendEnquiryReply }));

const NOW = Date.parse("2026-09-24T14:00:00.000Z");
const MINUTE = 60_000;
const HALL = "00000000-0000-4000-8000-0000000000a1";
const ENQUIRY = "00000000-0000-4000-8000-0000000000e1";
const KEY = "00000000-0000-4000-8000-0000000000c1";
const REPLY = "00000000-0000-4000-8000-0000000000d1";
const PERSON = "user-elaine";

const day = (standing: LetterDay["rooms"][number]["standing"]): LetterDay => ({ iso: "2027-05-14", rooms: [{ id: HALL, name: "Grand Hall", standing }] });
const reading = (standing: LetterDay["rooms"][number]["standing"], agoMs = 0): NonNullable<ReplyWords["said"]> => ({ day: day(standing), readAtMs: NOW - agoMs });

const LETTER: ReplyWords = {
  enquiryId: ENQUIRY, title: "Fiona Baird", subject: "Your enquiry", body: "Dear Fiona,\n\nThe Grand Hall is free that day.", touched: false,
  said: reading("free"), checkedAtMs: null, seen: { replyIds: [], firstResponseAt: null, proposalSentAt: null, status: "submitted" }, clientKey: KEY,
  step: null, earlier: null, since: null,
};
const SENT: SentEmail = { state: "sent", sentAt: "2026-09-24T14:00:01.000Z", why: null, canSendAgain: false };

function answer(email: SentEmail): SentEnquiryReply {
  return {
    reply: {
      id: REPLY, enquiryId: ENQUIRY, sentBy: { id: "00000000-0000-4000-8000-0000000000f1", name: "Elaine MacGregor" }, to: "fiona@example.test",
      subject: LETTER.subject, body: LETTER.body, writtenAt: "2026-09-24T14:00:00.000Z", email,
    },
    replay: false, firstResponse: null, seen: { replyIds: [REPLY], firstResponseAt: null, proposalSentAt: null, status: "submitted" },
  };
}

const readDay = vi.fn<LetterPress["readDay"]>();
const press = (letter: ReplyWords = LETTER, over: Partial<LetterPress> = {}): Promise<PressEnd> =>
  pressSend({ person: PERSON, letter, pageDay: letter.said, askedRoomId: HALL, readDay, ...over });
const held = (): ReplyWords | null => recallWords(PERSON, "reply", ENQUIRY);
/** The API's 409 for an enquiry that was answered since. */
const answeredSince = (mayHaveGone = false): ApiError => new ApiError(409, "They have been sent a reply.", "ENQUIRY_ANSWERED_SINCE", undefined, {
  error: "They have been sent a reply.", code: "ENQUIRY_ANSWERED_SINCE",
  since: { what: "replied", at: "2026-09-24T13:40:00.000Z", byName: "Isla Munro", channel: "email" }, mayHaveGone,
  seen: { replyIds: [REPLY], firstResponseAt: "2026-09-24T13:40:00.000Z", proposalSentAt: null, status: "submitted" },
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  sendEnquiryReply.mockReset();
  sendEnquiryReply.mockResolvedValue(answer(SENT));
  readDay.mockReset();
});
afterEach(() => {
  forgetAllDeskWords();
  vi.useRealTimers();
});

describe("a letter that goes", () => {
  it("is sent once with its key, its words and what the page knew, and nothing of it is kept", async () => {
    let onItsWay: ReplyWords | null = null;
    sendEnquiryReply.mockImplementation(() => { onItsWay = held(); return Promise.resolve(answer(SENT)); });
    expect(await press()).toMatchObject({ kind: "kept", email: { state: "sent" } });
    expect(sendEnquiryReply.mock.calls).toEqual([[ENQUIRY, { clientKey: KEY, subject: LETTER.subject, body: LETTER.body, seen: LETTER.seen }]]);
    expect(onItsWay).toMatchObject({ step: "email" });
    expect(held()).toBeNull();
    expect(readDay).not.toHaveBeenCalled();
  });

  it("is kept with what is known of its email until that has gone", async () => {
    for (const state of ["not_sent", "going", "unknown"] as const) {
      const email: SentEmail = { state, sentAt: null, why: null, canSendAgain: state !== "going" };
      sendEnquiryReply.mockResolvedValueOnce(answer(email));
      expect(await press()).toMatchObject({ kind: "kept", email });
      expect(held()).toMatchObject({ clientKey: KEY, step: null, earlier: { replyId: REPLY, email } });
    }
  });
});

describe("the Diary, for a letter that speaks of it", () => {
  const old: ReplyWords = { ...LETTER, said: reading("free", 3 * MINUTE) };

  it("is read once more when what the letter says is over two minutes old, and an unchanged answer goes by itself", async () => {
    readDay.mockImplementation(() => { expect(held()?.step).toBe("diary"); return Promise.resolve(reading("free")); });
    expect((await press(old)).kind).toBe("kept");
    expect(readDay.mock.calls).toEqual([["2027-05-14"]]);
    expect(sendEnquiryReply).toHaveBeenCalledTimes(1);
  });

  it("stops the letter when it has changed: nobody's words are written again, a person's are kept as they are", async () => {
    readDay.mockResolvedValue(reading("held"));
    expect(await press(old)).toMatchObject({ kind: "day_changed", changed: "The Grand Hall was free when this letter was written and is held now." });
    expect(held()).toBeNull();

    const touched: ReplyWords = { ...old, touched: true, body: "Dear Fiona,\n\nIt is yours." };
    expect((await press(touched)).kind).toBe("day_changed");
    expect(held()).toEqual({ ...touched, said: reading("held") });
    expect(sendEnquiryReply).not.toHaveBeenCalled();
    // Told, and pressed again, it goes.
    expect((await press(held() ?? touched)).kind).toBe("kept");
  });

  it("is not asked again when the page has read it since, and that answer counts", async () => {
    expect((await press(old, { pageDay: reading("booked") })).kind).toBe("day_changed");
    expect((await press(old, { pageDay: reading("free") })).kind).toBe("kept");
    expect(readDay).not.toHaveBeenCalled();
  });

  it("does not hold the letter up twice when it cannot be read", async () => {
    readDay.mockRejectedValue(new TypeError("offline"));
    const touched: ReplyWords = { ...old, touched: true };
    expect(await press(touched)).toEqual({ kind: "day_unread" });
    expect(sendEnquiryReply).not.toHaveBeenCalled();
    expect((await press(held() ?? touched)).kind).toBe("kept");
    expect(readDay).toHaveBeenCalledTimes(1);
  });

  it("is not read for a letter that says nothing of the day", async () => {
    await press({ ...LETTER, said: null });
    expect(readDay).not.toHaveBeenCalled();
  });
});

describe("a press that sent nothing, or nobody can tell", () => {
  it("keeps the same letter under the same key when no answer comes, and says so in the list of what is not saved", async () => {
    for (const failure of [new DOMException("gave up", "TimeoutError"), new ApiError(502, "Bad gateway", "BAD_GATEWAY")]) {
      sendEnquiryReply.mockRejectedValueOnce(failure);
      expect(await press()).toEqual({ kind: "unanswered" });
      expect(held()).toMatchObject({ clientKey: KEY, earlier: "unanswered", step: null });
      expect(unsavedWordsNamed(PERSON)).toEqual(["a reply to an enquiry"]);
    }
  });

  it("is told who answered in the meantime, and the next press goes knowing it", async () => {
    sendEnquiryReply.mockRejectedValueOnce(answeredSince());
    expect(await press()).toMatchObject({ kind: "since", since: { byName: "Isla Munro" } });
    const stopped = held();
    expect(stopped).toMatchObject({ clientKey: KEY, since: { byName: "Isla Munro" }, seen: { replyIds: [REPLY] } });
    // Pressed knowing it, a lost answer is a lost answer again, not what stopped the first.
    sendEnquiryReply.mockRejectedValueOnce(new TypeError("offline"));
    await press(stopped ?? LETTER);
    expect(sendEnquiryReply.mock.lastCall?.[1].seen.replyIds).toEqual([REPLY]);
    expect(held()).toMatchObject({ since: null, earlier: "unanswered" });
  });

  it("keeps that nobody can tell of an earlier press, unless the API knows that it did not go", async () => {
    const untold = { replyId: REPLY, email: { state: "unknown", sentAt: null, why: null, canSendAgain: true } } as const;
    for (const earlier of ["unanswered", untold] as const) {
      sendEnquiryReply.mockRejectedValueOnce(answeredSince(true));
      expect(await press({ ...LETTER, earlier })).toMatchObject({ kind: "since", unsure: true });
      expect(held()).toMatchObject({ clientKey: KEY, since: { byName: "Isla Munro" }, earlier });

      sendEnquiryReply.mockRejectedValueOnce(answeredSince(false));
      expect(await press({ ...LETTER, earlier })).toMatchObject({ kind: "since", unsure: false });
      expect(held()).toMatchObject({ clientKey: KEY, since: { byName: "Isla Munro" }, earlier: null });
    }
  });

  it("gets a key of its own when the API says that the old one has sent other words", async () => {
    const says = "This letter was already sent with other words, so these have not gone.";
    sendEnquiryReply.mockRejectedValueOnce(new ApiError(409, says, "IDEMPOTENCY_KEY_REUSED", undefined, {
      error: says, code: "IDEMPOTENCY_KEY_REUSED", reply: answer(SENT).reply,
    }));
    expect(await press({ ...LETTER, touched: true })).toEqual({ kind: "refused", says });
    const kept = held();
    expect(kept).toMatchObject({ body: LETTER.body, touched: true, earlier: null, step: null });
    expect(kept?.clientKey).not.toBe(KEY);
  });

  it("leaves a letter nobody touched to the rules after a refusal, and a person's words with the person", async () => {
    const refusal = new ApiError(429, "Your venue has sent 200 replies in the last hour, so this one has not gone.", "TOO_MANY_REPLIES");
    sendEnquiryReply.mockRejectedValue(refusal);
    expect(await press()).toEqual({ kind: "refused", says: refusal.message });
    expect(held()).toBeNull();
    await press({ ...LETTER, touched: true });
    expect(held()).toEqual({ ...LETTER, touched: true });
  });

  it("does not put back words that were let go by signing out while it was on its way", async () => {
    keepWords(PERSON, "reply", ENQUIRY, { ...LETTER, touched: true });
    sendEnquiryReply.mockImplementation(() => { forgetDeskWords(PERSON); return Promise.reject(new TypeError("offline")); });
    await press({ ...LETTER, touched: true });
    expect(held()).toBeNull();
  });

  it("sends nothing for somebody who signed out while the Diary was read", async () => {
    readDay.mockImplementation(() => { forgetDeskWords(PERSON); return Promise.resolve(reading("free")); });
    await press({ ...LETTER, touched: true, said: reading("free", 3 * MINUTE) });
    expect(sendEnquiryReply).not.toHaveBeenCalled();
    expect(held()).toBeNull();
  });
});
