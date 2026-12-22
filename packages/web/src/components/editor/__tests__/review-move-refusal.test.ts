import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../api/client.js";
import { _resetTokenGetterForTests } from "../../../api/auth-bridge.js";
import { submitForReview, withdrawReview } from "../../../api/configuration-reviews.js";
import { moveRefusal, type ReviewMove } from "../review-move-refusal.js";

// ---------------------------------------------------------------------------
// What the review panel says when Submit or Withdraw does not go through. Each
// answer here is the API's own, copied from the route that sends it and read
// back from that file below, so a change of the route's words or codes is seen
// here. It goes through the real client, as the panel's press does; only the
// network is a stand-in. The panel says what happened in its own words, chosen
// by the code: never the route's words, which are written for its log.
// ---------------------------------------------------------------------------

const CONFIG = "11111111-1111-4111-8111-111111111111";
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  _resetTokenGetterForTests();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// The API's own files the answers below are held to, each named whole: the package-scope guard reads these lines.
const API_REVIEW_ROUTE = resolve(import.meta.dirname, "../../../../../api/src/routes/configuration-reviews.ts");
const API_PRACTICE_RULE = resolve(import.meta.dirname, "../../../../../api/src/services/internal-demo-review.ts");
const API_LOCK_ANSWER = resolve(import.meta.dirname, "../../../../../api/src/utils/sql-state.ts");
const API_SERVER = resolve(import.meta.dirname, "../../../../../api/src/index.ts");
const API_ERROR_NORMALIZER = resolve(import.meta.dirname, "../../../../../api/src/middleware/error-normalizer.ts");

/** A source file as text, whatever its line ends. */
function source(path: string): string {
  return readFileSync(path, "utf8").replace(/\r\n/gu, "\n");
}

/** The answer the route gives for `move`, as the real client turns it into an error. */
async function refusalOf(move: ReviewMove, answer: () => Promise<Response>): Promise<unknown> {
  fetchMock.mockImplementation(answer);
  const call = move === "submit" ? submitForReview(CONFIG) : withdrawReview(CONFIG);
  return call.then(() => { throw new Error("the stand-in's answer was taken as a yes"); }, (reason: unknown) => reason);
}

const json = (status: number, body: unknown) => (): Promise<Response> =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

/** What the panel says for `move` when the route answers `status` with `body`. */
async function said(move: ReviewMove, status: number, body: unknown): Promise<string> {
  return moveRefusal(await refusalOf(move, json(status, body)), move);
}

// The route's own answers (configuration-reviews.ts, sql-state.ts, internal-demo-review.ts, index.ts).
const SUBMIT_FROM_SUBMITTED = { error: "Cannot submit from state 'submitted'", code: "INVALID_TRANSITION", currentStatus: "submitted" };
const WITHDRAW_FROM_APPROVED = { error: "Cannot withdraw from state 'approved'", code: "INVALID_TRANSITION", currentStatus: "approved" };
const ANOTHER_SUBMISSION = { error: "Another submission is in progress for this configuration. Please refresh and try again.", code: "SNAPSHOT_CONFLICT" };
const MOVED_ON = { error: "The review moved to 'under_review' before this change was saved", code: "INVALID_TRANSITION", currentStatus: "under_review" };
const LOCK_CONFLICT = { error: "Someone else changed this at the same moment. Please try again.", code: "RETRY" };
const NOT_ALLOWED = { error: "Insufficient permissions", code: "FORBIDDEN" };
const NOT_FOUND = { error: "Configuration not found", code: "NOT_FOUND" };
const BAD_BODY = { error: "Invalid body", code: "VALIDATION_ERROR", details: [] };
const PRACTICE_REFUSED = {
  error: "Disabling team notifications requires venue staff or admin, a claimed DEMO ONLY - layout, and only DEMO ONLY - linked events in that venue.",
  code: "INTERNAL_DEMO_REVIEW_REQUIRED",
};
/** The global limiter's answer as it reaches the client (the API's own not-found-requests and rate-limit tests pin it). */
const LIMITED = { error: "Too many requests — please slow down.", code: "RATE_LIMITED" };
const SERVER_FAULT = { error: "Internal server error.", code: "INTERNAL_ERROR" };

/** Words of the API's that must never reach the person. */
const API_WORDS = /Cannot (?:submit|withdraw) from state|Another submission|Someone else changed|Insufficient permissions|Configuration not found|Invalid body|Disabling team notifications|Too many requests —|please slow down|Internal server error|Please refresh/u;

describe("a Submit that does not go through, said in the panel's own words", () => {
  it.each([
    ["the layout already sent from another tab", 409, SUBMIT_FROM_SUBMITTED, "The layout has not gone to the venue: its review had already moved on, in another tab or at the venue."],
    ["another submission at the same moment", 409, ANOTHER_SUBMISSION, "The layout has not gone to the venue: its review had already moved on, in another tab or at the venue."],
    ["a lock conflict with another write", 409, LOCK_CONFLICT, "The layout has not gone to the venue: another change was being saved at the same moment. Send it again."],
    ["an account that may not send it", 403, NOT_ALLOWED, "The layout has not gone to the venue: this account cannot send it."],
    ["a practice review the plan may not have", 403, PRACTICE_REFUSED, "The layout has not gone to the venue: this plan cannot have a practice review. Tick Email the venue's reviewers, then send it."],
    ["a layout no longer stored", 404, NOT_FOUND, "The layout has not gone to the venue: it could not be found. It may have been deleted."],
    ["a request the route could not read", 400, BAD_BODY, "The layout has not gone to the venue. Reload the page, then send it again."],
    ["the API's limit by the minute", 429, LIMITED, "The layout has not gone to the venue: too many requests reached Venviewer from here in the last minute. Send it again in a minute."],
  ] as const)("refused for %s", async (_why, status, body, words) => {
    const sentence = await said("submit", status, body);
    expect(sentence).toBe(words);
    expect(sentence).not.toMatch(API_WORDS);
  });

  it("says it may have gone when the server failed on its own, with nothing of its words", async () => {
    const sentence = await said("submit", 500, SERVER_FAULT);
    expect(sentence).toBe("No clear answer came back, so the layout may have gone to the venue. Check where it stands above before you send it again.");
    expect(sentence).not.toMatch(API_WORDS);
  });

  it("says it may have gone when no answer came back, or one that could not be read", async () => {
    const lost = await refusalOf("submit", () => Promise.reject(new TypeError("Failed to fetch")));
    const garbled = await refusalOf("submit", json(200, { data: { reviewStatus: "submitted" } }));
    const proxy = await refusalOf("submit", () => Promise.resolve(new Response("<html>Bad gateway</html>", { status: 502 })));
    for (const error of [lost, garbled, proxy]) {
      expect(moveRefusal(error, "submit")).toBe("No clear answer came back, so the layout may have gone to the venue. Check where it stands above before you send it again.");
    }
  });

  it("says a signed-out person is signed out", async () => {
    expect(await said("submit", 401, { error: "Unauthorized", code: "UNAUTHORIZED" }))
      .toBe("The layout has not gone to the venue: you have been signed out. Sign in again, then send it again.");
  });

  it("says the panel's own words as they are", () => {
    expect(moveRefusal(new Error("A piece is still being moved, so the layout has not gone to the venue. Put it down, then send it again."), "submit"))
      .toBe("A piece is still being moved, so the layout has not gone to the venue. Put it down, then send it again.");
  });
});

describe("a Withdraw that does not go through, said in the panel's own words", () => {
  it.each([
    ["a layout the venue has answered meanwhile", 409, WITHDRAW_FROM_APPROVED, "The layout has not been taken back from the venue: its review had already moved on, in another tab or at the venue."],
    ["a review that moved on during the move", 409, MOVED_ON, "The layout has not been taken back from the venue: its review had already moved on, in another tab or at the venue."],
    ["a lock conflict with another write", 409, LOCK_CONFLICT, "The layout has not been taken back from the venue: another change was being saved at the same moment. Withdraw it again."],
    ["an account that may not withdraw it", 403, NOT_ALLOWED, "The layout has not been taken back from the venue: this account cannot withdraw it."],
    ["the API's limit by the minute", 429, LIMITED, "The layout has not been taken back from the venue: too many requests reached Venviewer from here in the last minute. Withdraw it again in a minute."],
  ] as const)("refused for %s", async (_why, status, body, words) => {
    const sentence = await said("withdraw", status, body);
    expect(sentence).toBe(words);
    expect(sentence).not.toMatch(API_WORDS);
  });

  it("says it may have been taken back when no answer came back", async () => {
    const lost = await refusalOf("withdraw", () => Promise.reject(new TypeError("Failed to fetch")));
    expect(moveRefusal(lost, "withdraw"))
      .toBe("No clear answer came back, so the layout may have been taken back from the venue. Check where it stands above before you withdraw it again.");
  });
});

describe("the answers above are the API's own", () => {
  it("finds each answer's words and code where the API sends it", () => {
    const routes = source(API_REVIEW_ROUTE);
    for (const prefix of ["Cannot submit from state '", "Cannot withdraw from state '", "before this change was saved"]) expect(routes).toContain(prefix);
    for (const body of [ANOTHER_SUBMISSION, NOT_ALLOWED, NOT_FOUND, BAD_BODY]) {
      expect(routes).toContain(`error: "${body.error}"`);
      expect(routes).toContain(`code: "${body.code}"`);
    }
    expect(routes).toContain("code: \"INTERNAL_DEMO_REVIEW_REQUIRED\"");
    expect(source(API_PRACTICE_RULE)).toContain(PRACTICE_REFUSED.error);
    const lock = source(API_LOCK_ANSWER);
    expect(lock).toContain(`error: "${LOCK_CONFLICT.error}"`);
    expect(lock).toContain(`code: "${LOCK_CONFLICT.code}"`);
    const limiter = source(API_SERVER);
    expect(limiter).toContain(`error: "${LIMITED.error}"`);
    expect(limiter).toContain(`code: "${LIMITED.code}"`);
    expect(source(API_ERROR_NORMALIZER)).toContain(`"${SERVER_FAULT.error}"`);
  });

  /** The codes a route's handler can answer with, its own and those of the helpers it hands a refusal to. */
  function codesOf(path: string): readonly string[] {
    const routes = source(API_REVIEW_ROUTE);
    const start = routes.indexOf(`server.post("/:configId/review/${path}"`);
    const end = routes.indexOf("\n  server.", start + 1);
    if (start < 0 || end < 0) throw new Error(`no handler for ${path}`);
    const handler = routes.slice(start, end);
    const codes = new Set([...handler.matchAll(/code: "([A-Z_]+)"/gu)].map((match) => match[1] ?? ""));
    if (handler.includes("RETRY_ANSWER") || handler.includes("sendNotMoved(")) codes.add("RETRY");
    if (handler.includes("sendNotMoved(") || handler.includes("sendReviewMoved(")) for (const code of ["INVALID_TRANSITION", "SNAPSHOT_CONFLICT", "NOT_FOUND"]) codes.add(code);
    return [...codes];
  }

  it.each(["submit", "withdraw"] as const)("has its own words for every code the %s route answers with", (move) => {
    const fallback = moveRefusal(new ApiError(409, "", "A_CODE_NO_ROUTE_SENDS"), move);
    const codes = codesOf(move);
    expect(codes.length).toBeGreaterThan(3);
    for (const code of codes) {
      expect(moveRefusal(new ApiError(409, "", code), move), code).not.toBe(fallback);
    }
  });
});
