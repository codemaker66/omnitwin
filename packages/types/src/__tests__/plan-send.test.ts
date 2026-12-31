import { describe, expect, it } from "vitest";
import { CONFIGURATION_REVIEW_STATUSES } from "../configuration-review.js";
import {
  PLAN_SEND_KEY_HEADER,
  PLAN_SEND_REFUSAL_CODES,
  PlanEnquiryAnswerSchema,
  PlanMovedDetailsSchema,
  PlanSendAnswerSchema,
  PlanSendRequestSchema,
  PlanWithVenueDetailsSchema,
  type PlanSendAnswer,
  type PlanSendRequest,
} from "../plan-send.js";

// ---------------------------------------------------------------------------
// The request that sends a plan, its answer and its refusals.
//
// A send says which version it means, by three things that none can do
// without. A key this version does not know is refused, so that nobody thinks
// something went to the venue that was left behind.
// ---------------------------------------------------------------------------

const SEND: PlanSendRequest = { revision: 4, digest: "a".repeat(64), removals: 1 };
const ANSWER: PlanSendAnswer = { data: {
  snapshot: { version: 2, revision: 4, contentDigest: "c".repeat(64), frozenAt: "2026-12-24T09:30:00.000Z", created: true },
  sentAt: "2026-12-24T09:30:00.000Z", name: "Autumn supper", reviewStatus: "submitted", replayed: false,
} };

const ENQUIRY = { data: { enquiryId: "00000000-0000-4000-8000-000000000009", message: "Your enquiry has been sent to the events team", plan: ANSWER.data } };

const takes = (body: unknown): boolean => PlanSendRequestSchema.safeParse(body).success;
const answers = (body: unknown): boolean => PlanSendAnswerSchema.safeParse(body).success;
const less = (from: object, key: string): object => Object.fromEntries(Object.entries(from).filter(([own]) => own !== key));

describe("the request that sends a plan", () => {
  it("names the version it means, and one that leaves out any part of that is refused", () => {
    expect(PLAN_SEND_KEY_HEADER).toBe("idempotency-key");
    expect(PlanSendRequestSchema.parse(SEND)).toEqual(SEND);
    for (const key of Object.keys(SEND)) expect(takes(less(SEND, key)), key).toBe(false);
    // Today's body of a row plan's submit, which names no version, is no send of a document.
    for (const body of [{}, { notifyTeam: true }, null, "", []]) expect(takes(body), JSON.stringify(body)).toBe(false);
    const refused: readonly Partial<Record<keyof PlanSendRequest, unknown>>[] = [
      { revision: 0 }, { revision: 1.5 }, { revision: "4" }, { revision: null }, { revision: 2 ** 53 },
      { digest: "A".repeat(64) }, { digest: "a".repeat(63) }, { digest: `${"a".repeat(64)}\n` }, { digest: null },
      { removals: -1 }, { removals: 0.5 }, { removals: null },
    ];
    for (const change of refused) expect(takes({ ...SEND, ...change }), JSON.stringify(change)).toBe(false);
    for (const change of [{ revision: 1 }, { removals: 0 }, { removals: 12 }]) expect(takes({ ...SEND, ...change }), JSON.stringify(change)).toBe(true);
  });

  it("carries a name only when the person typed one, as a plan's name is taken everywhere else", () => {
    expect(PlanSendRequestSchema.parse(SEND)).not.toHaveProperty("name");
    expect(PlanSendRequestSchema.parse({ ...SEND, name: "  Autumn supper  " }).name).toBe("Autumn supper");
    expect(PlanSendRequestSchema.parse({ ...SEND, name: ` ${"n".repeat(200)} ` }).name).toBe("n".repeat(200));
    // A name of nothing is not "keep the name it has": that is said by leaving it out.
    for (const name of ["", "   ", "n".repeat(201), null, 7, "Autumn\u0000supper"]) expect(takes({ ...SEND, name }), JSON.stringify(name)).toBe(false);
  });

  it("refuses a word this version does not know, a note to the venue among them, and does not leave it behind unsaid", () => {
    for (const key of ["note", "message", "notifyTeam", "questions", "expectedRevision", "document"]) {
      const read = PlanSendRequestSchema.safeParse({ ...SEND, [key]: "For the venue" });
      expect(read.success, key).toBe(false);
      expect(read.error?.issues.map(({ code }) => code), key).toEqual(["unrecognized_keys"]);
    }
  });
});

describe("the answer to a send", () => {
  it("says which version went and how the plan stands now, whole and in its own form", () => {
    expect(PlanSendAnswerSchema.parse(JSON.parse(JSON.stringify(ANSWER)))).toEqual(ANSWER);
    // A replay may find the plan in any state, under another name, and with a version that was not new.
    for (const reviewStatus of CONFIGURATION_REVIEW_STATUSES) {
      const replay: PlanSendAnswer = { data: { ...ANSWER.data, snapshot: { ...ANSWER.data.snapshot, created: false }, name: "", reviewStatus, replayed: true } };
      expect(PlanSendAnswerSchema.parse(replay), reviewStatus).toEqual(replay);
    }
    for (const key of Object.keys(ANSWER.data)) expect(answers({ data: less(ANSWER.data, key) }), key).toBe(false);
    for (const key of Object.keys(ANSWER.data.snapshot)) expect(answers({ data: { ...ANSWER.data, snapshot: less(ANSWER.data.snapshot, key) } }), key).toBe(false);
    const wrong = [{ sentAt: null }, { sentAt: "yesterday" }, { sentAt: "2026-12-24T09:30:00+01:00" }, { reviewStatus: "sent" }, { replayed: "false" }, { name: null }];
    for (const change of wrong) expect(answers({ data: { ...ANSWER.data, ...change } }), JSON.stringify(change)).toBe(false);
    for (const change of [{ version: 0 }, { revision: 0 }, { contentDigest: "C".repeat(64) }, { frozenAt: "now" }, { created: null }]) {
      expect(answers({ data: { ...ANSWER.data, snapshot: { ...ANSWER.data.snapshot, ...change } } }), JSON.stringify(change)).toBe(false);
    }
  });

  it("holds nothing it does not name: a frozen document or a payload in it is refused", () => {
    expect(answers({ ...ANSWER, plan: {} })).toBe(false);
    expect(answers({ data: { ...ANSWER.data, payload: {} } })).toBe(false);
    expect(answers({ data: { ...ANSWER.data, snapshot: { ...ANSWER.data.snapshot, plan: {} } } })).toBe(false);
  });
});

describe("a refused send", () => {
  it("has a code of its own for each thing that can stop it", () => {
    expect(PLAN_SEND_REFUSAL_CODES).toEqual([
      "VALIDATION_ERROR", "UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND", "PLAN_FORMAT_NEWER", "SENDING_NOT_OPEN",
      "IDEMPOTENCY_KEY_REUSED", "INVALID_TRANSITION", "PLAN_MOVED", "WORDS_REMOVED", "RETRY", "RATE_LIMITED",
    ]);
    expect(new Set(PLAN_SEND_REFUSAL_CODES).size).toBe(PLAN_SEND_REFUSAL_CODES.length);
  });

  it("says which version the plan is at, and since when the venue has it", () => {
    for (const details of [{ expectedRevision: 4, currentRevision: 5 }, { expectedRevision: 4, currentRevision: 4 }]) expect(PlanMovedDetailsSchema.parse(details)).toEqual(details);
    for (const details of [{ expectedRevision: 4 }, { currentRevision: 5 }, { expectedRevision: 0, currentRevision: 5 }, { expectedRevision: 4, currentRevision: 5, changedBy: "somebody" }]) {
      expect(PlanMovedDetailsSchema.safeParse(details).success, JSON.stringify(details)).toBe(false);
    }
    for (const details of [{ sentAt: "2026-12-24T09:30:00.000Z" }, { sentAt: null }]) expect(PlanWithVenueDetailsSchema.parse(details)).toEqual(details);
    for (const details of [{}, { sentAt: "earlier" }, { sentAt: null, note: "why" }]) expect(PlanWithVenueDetailsSchema.safeParse(details).success, JSON.stringify(details)).toBe(false);
  });
});

describe("the answer to an enquiry that brought its plan", () => {
  it("says of the plan what the answer to a send says, and is not read as one when it says nothing of the plan", () => {
    expect(PlanEnquiryAnswerSchema.parse(ENQUIRY)).toEqual(ENQUIRY);
    // A platform that keeps enquiries and knows of no version answers so: whoever asked must not take the version as gone.
    const { plan: _plan, ...without } = ENQUIRY.data;
    expect(PlanEnquiryAnswerSchema.safeParse({ data: without }).success).toBe(false);
    for (const key of Object.keys(ANSWER.data)) expect(PlanEnquiryAnswerSchema.safeParse({ data: { ...without, plan: less(ANSWER.data, key) } }).success, key).toBe(false);
    for (const wrong of [{ ...ENQUIRY.data, enquiryId: "7" }, { ...ENQUIRY.data, more: true }, { ...without, plan: { ...ANSWER.data, more: true } }]) {
      expect(PlanEnquiryAnswerSchema.safeParse({ data: wrong }).success).toBe(false);
    }
  });
});
