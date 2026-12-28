import { describe, expect, it } from "vitest";
import { meaningOfLoadAnswer, meaningOfSaveAnswer, meaningOfMakeAnswer, readNewOpenAnswer, readStateAnswer, type Heard } from "../../core/protocol/answers.js";

const response = (status: number, json: unknown, isJson = true): Heard => ({ kind: "response", status, isJson, json });
const refusal = (status: number, code: string, details?: unknown): Heard => response(status, { error: "A sentence.", code, details });
const DIGEST = "a".repeat(64);
const AT = "2026-12-24T12:00:00.000Z";
const SAVED = { data: { revision: 2, currentRevision: 2, digest: DIGEST, savedAt: AT, replayed: false } };
const kindOf = (answer: Heard, withToken = true): string => {
  const meaning = meaningOfSaveAnswer(answer, withToken);
  return meaning.kind === "refused" ? `refused: ${meaning.why}` : meaning.kind === "denied" ? `denied: ${meaning.cause}` : meaning.kind === "altered" ? `altered, then ${meaning.then}` : meaning.kind;
};
const CONFLICT = { expectedRevision: 1, currentRevision: 2, changedAt: AT, changedBy: null, previousSaveLanded: { state: "none" } };

describe("what an answer to a save means (contract 4.5)", () => {
  it.each<[string, Heard, string]>([
    ["200, whole", response(200, SAVED), "ok"],
    ["no answer in time", { kind: "none", why: "timeout" }, "lost"],
    ["no connection", { kind: "none", why: "failed" }, "lost"],
    ["no token, and the library does not say who is signed out", { kind: "no-token", signedOut: false }, "lost"],
    ["500", refusal(500, "INTERNAL"), "lost"],
    ["409 RETRY", refusal(409, "RETRY"), "retry-now"],
    ["429", refusal(429, "RATE_LIMITED", { retryAfterSeconds: 7 }), "wait"],
    ["409 SAVING_NOT_OPEN", refusal(409, "SAVING_NOT_OPEN"), "not-open"],
    ["409 ROOM_NOT_FURNISHED", refusal(409, "ROOM_NOT_FURNISHED"), "not-furnished"],
    ["the library says signed out", { kind: "no-token", signedOut: true }, "denied: signed-out"],
    ["401", refusal(401, "SIGN_IN_ENDED"), "denied: signed-out"],
    ["a 403 that speaks of the sign-in", refusal(403, "EMAIL_UNVERIFIED"), "denied: signed-out"],
    ["403 PLAN_NOT_YOURS", refusal(403, "PLAN_NOT_YOURS"), "denied: no-access"],
    ["404 PLAN_NOT_FOUND", refusal(404, "PLAN_NOT_FOUND"), "denied: gone"],
    ["409 REVISION_CONFLICT", refusal(409, "REVISION_CONFLICT", CONFLICT), "conflict"],
    ["409 WORDS_REMOVED", refusal(409, "WORDS_REMOVED", { removals: 2, notesRemovedAt: 2 }), "removed"],
    ["409 CONFIG_LOCKED", refusal(409, "CONFIG_LOCKED"), "locked"],
    ["409 PIECE_IDENTITY_TAKEN", refusal(409, "PIECE_IDENTITY_TAKEN", { identities: ["x"] }), "identity-taken"],
    ["409 NOTE_HELD", refusal(409, "NOTE_HELD"), "refused: held"],
    ["409 HELD_PIECE_OMITTED", refusal(409, "HELD_PIECE_OMITTED"), "refused: held"],
    ["422 PLACEMENT_OUT_OF_BOUNDS", refusal(422, "PLACEMENT_OUT_OF_BOUNDS"), "refused: placement"],
    ["413", refusal(413, "FST_ERR_CTP_BODY_TOO_LARGE"), "altered, then too-large"],
    ["400 DIGEST_MISMATCH", refusal(400, "DIGEST_MISMATCH"), "altered, then document"],
    ["400 VALIDATION_ERROR", refusal(400, "VALIDATION_ERROR"), "refused: document"],
    ["422 PLAN_DOCUMENT_INVALID", refusal(422, "PLAN_DOCUMENT_INVALID"), "refused: document"],
    ["422 FIELD_HELD", refusal(422, "FIELD_HELD"), "refused: document"],
    ["422 ASSET_NOT_FOUND", refusal(422, "ASSET_NOT_FOUND"), "refused: document"],
  ])("%s", (_name, answer, meaning) => {
    expect(kindOf(answer)).toBe(meaning);
  });

  it("a plan not found, to a request with no token, may be saved to an account", () => {
    expect(kindOf(refusal(404, "PLAN_NOT_FOUND"), false)).toBe("denied: sign-in-or-not-found");
  });

  it("a 400 or a 413 with a framework's code may have been altered on its way", () => {
    expect(kindOf(refusal(400, "FST_ERR_CTP_INVALID_CONTENT_LENGTH"))).toBe("altered, then document");
  });

  it("a 200 cut short, or without a digest, is no answer", () => {
    expect(kindOf(response(200, null, false))).toBe("lost");
    expect(kindOf(response(200, { data: { ...SAVED.data, digest: undefined } }))).toBe("lost");
  });

  it("another 2xx is no save", () => {
    expect(kindOf(response(202, SAVED))).toBe("lost");
    expect(kindOf(response(204, null, false))).toBe("lost");
  });

  it("a page of HTML, a redirect and a 511 are no answer", () => {
    for (const status of [200, 302, 401, 403, 404, 409, 422, 511]) expect(kindOf(response(status, null, false)), String(status)).toBe("lost");
  });

  it("a 404, 502, 503 or 504 with no code of ours is no answer, and never a missing plan", () => {
    for (const status of [404, 502, 503, 504]) for (const body of [{}, { error: "Not Found", statusCode: status }, { error: "Not Found", code: "FST_ERR_NOT_FOUND" }]) expect(kindOf(response(status, body))).toBe("lost");
  });

  it("the seconds to wait are the body's, and none are made up", () => {
    expect(meaningOfSaveAnswer(refusal(429, "RATE_LIMITED", { retryAfterSeconds: 7 }), true)).toEqual({ kind: "wait", seconds: 7 });
    expect(meaningOfSaveAnswer(refusal(429, "RATE_LIMITED"), true)).toEqual({ kind: "wait", seconds: null });
  });

  it("a refused document is told by its paths, and never by a value", () => {
    const meaning = meaningOfSaveAnswer(refusal(422, "PLAN_DOCUMENT_INVALID", { issues: [{ path: ["document", "room", 3, "label"], rule: "too_big", received: "Mrs Private" }] }), true);
    expect(meaning).toEqual({ kind: "refused", why: "document", paths: ["document.room.3.label"] });
  });

  it("the pieces outside the room are counted as the platform lists them: by row, with where each stands", () => {
    const meaning = meaningOfSaveAnswer(refusal(422, "PLACEMENT_OUT_OF_BOUNDS", { invalid: [{ index: 2, positionX: 30, positionZ: 1 }, { index: 4, positionX: 1, positionZ: -9 }] }), true);
    expect(meaning).toEqual({ kind: "refused", why: "placement", paths: ["document.room.pieces.2", "document.room.pieces.4"] });
  });

  it("the server's sentence is kept for a sign-in it refused, and for nothing else", () => {
    expect(meaningOfSaveAnswer(refusal(403, "INVITATION_REQUIRED"), true)).toMatchObject({ sentence: "A sentence." });
    expect(meaningOfSaveAnswer(refusal(403, "PLAN_NOT_YOURS"), true)).toMatchObject({ sentence: null });
  });
});

describe("what an answer to a load means", () => {
  it.each<[string, Heard, boolean, string]>([
    ["an answer that is not a plan", response(200, { data: {} }), true, "none"],
    ["a page of HTML", response(200, null, false), true, "none"],
    ["a 404 with no code of ours", response(404, { error: "Not Found" }), true, "none"],
    ["a plan not found", refusal(404, "PLAN_NOT_FOUND"), true, "denied"],
    ["a reference that is no plan's", refusal(400, "VALIDATION_ERROR"), true, "bad-reference"],
    ["a 503", refusal(503, "UNAVAILABLE"), false, "none"],
  ])("%s", (_name, answer, withToken, kind) => {
    expect(meaningOfLoadAnswer(answer, withToken).kind).toBe(kind);
  });

  it("a load that nobody could check the sign-in for is told from one that nobody answered, and refuses nobody", () => {
    const why = (answer: Heard, withToken = true): string => {
      const meaning = meaningOfLoadAnswer(answer, withToken);
      return meaning.kind === "none" ? meaning.why : meaning.kind;
    };
    expect(why(refusal(503, "SIGN_IN_UNAVAILABLE"))).toBe("sign-in");
    expect(why({ kind: "no-token", signedOut: false })).toBe("sign-in");
    expect([why(refusal(503, "SIGN_IN_UNAVAILABLE"), false), why(refusal(503, "UNAVAILABLE")), why(refusal(500, "SIGN_IN_UNAVAILABLE"))]).toEqual(["server", "server", "server"]);
    expect([why({ kind: "none", why: "failed" }), why({ kind: "none", why: "timeout" })]).toEqual(["offline", "server"]);
    // To a save it is an answer that did not come: the same save goes again.
    expect(kindOf(refusal(503, "SIGN_IN_UNAVAILABLE"))).toBe("lost");
  });
});

describe("the answers beside them say nothing unless they are whole", () => {
  it("a state read, a new plan's readiness and a plan made", () => {
    for (const answer of [response(200, {}), response(200, null, false), refusal(404, "PLAN_NOT_FOUND"), { kind: "none", why: "timeout" } as const]) {
      expect(readStateAnswer(answer)).toBeNull();
      expect(readNewOpenAnswer(answer)).toBe(false);
      expect(meaningOfMakeAnswer(answer).kind).toBe(answer.kind === "response" && answer.status === 404 ? "refused" : "unsaid");
    }
    expect(readNewOpenAnswer(response(200, { data: { open: true } }))).toBe(true);
    expect(readNewOpenAnswer(response(200, { data: { open: false } }))).toBe(false);
  });

  it("a plan just made is read from a 200 and from a 201, and from nothing else", () => {
    const data = { id: "11111111-1111-4111-8111-111111111111", code: null, revision: 1, digest: "0".repeat(64), removals: 1, savedAt: "2026-12-24T14:05:00.000Z" };
    expect([200, 201, 202, 409].map((status) => meaningOfMakeAnswer(response(status, { data })).kind)).toEqual(["made", "made", "unsaid", "unsaid"]);
  });
});
