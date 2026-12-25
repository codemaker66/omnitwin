import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../api/client.js";
import { _resetTokenGetterForTests } from "../../../api/auth-bridge.js";
import { submitForReview, withdrawReview } from "../../../api/configuration-reviews.js";
import { moveRefusal, ReviewMoveStopped, type ReviewMove } from "../review-move-refusal.js";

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
const API_LIMITER = resolve(import.meta.dirname, "../../../../../api/src/middleware/rate-limits.ts");
const API_ERROR_NORMALIZER = resolve(import.meta.dirname, "../../../../../api/src/middleware/error-normalizer.ts");
const API_PLAN_FORMAT = resolve(import.meta.dirname, "../../../../../api/src/lib/plan-format.ts");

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

// The route's own answers (configuration-reviews.ts, sql-state.ts, internal-demo-review.ts, rate-limits.ts).
const cannotSubmitFrom = (status: string) => ({ error: `Cannot submit from state '${status}'`, code: "INVALID_TRANSITION", currentStatus: status });
const cannotWithdrawFrom = (status: string) => ({ error: `Cannot withdraw from state '${status}'`, code: "INVALID_TRANSITION", currentStatus: status });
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
/** The answer for a plan the new planner saved: the submit route gives it to this page, whose request names no version of the plan. */
const NEWER_FORMAT = { error: "This plan was last saved in the new planner. Open it there to change it.", code: "PLAN_FORMAT_NEWER" };
const SERVER_FAULT = { error: "Internal server error.", code: "INTERNAL_ERROR" };

const MAY_HAVE_GONE = "No clear answer came back, so the layout may have gone to the venue. Check where it stands above before you send it again.";
const MAY_BE_BACK = "No clear answer came back, so the layout may have been taken back from the venue. Check where it stands above before you withdraw it again.";
const ALREADY_GONE = "This layout has already gone to the venue, so it was not sent again. Check where it stands above.";
const CHANGING_NOW = "Nothing was sent this time: another change to this layout was being made at the same moment. Check where it stands above before you send it again.";
const MOVED_ON_FROM_WITHDRAW = "Nothing was taken back this time: this layout's review had already moved on. Check where it stands above.";
const STILL_WITH_THE_VENUE = "The layout has not been taken back from the venue. Check where it stands above before you withdraw it again.";

/** Words of the API's that must never reach the person. */
const API_WORDS = /Cannot (?:submit|withdraw) from state|Another submission|Someone else changed|Insufficient permissions|Configuration not found|Invalid body|Disabling team notifications|Too many requests —|please slow down|Internal server error|Please refresh|This plan was last saved/u;

describe("a Submit that does not go through, said in the panel's own words", () => {
  it.each([
    ["another submission at the same moment", 409, ANOTHER_SUBMISSION, CHANGING_NOW],
    ["a lock conflict with another write", 409, LOCK_CONFLICT, "The layout has not gone to the venue: another change was being saved at the same moment. Send it again."],
    ["an account that may not send it", 403, NOT_ALLOWED, "The layout has not gone to the venue: this account cannot send it."],
    ["a practice review the plan may not have", 403, PRACTICE_REFUSED, "The layout has not gone to the venue: this plan cannot have a practice review. Tick Email the venue's reviewers, then send it."],
    ["a layout no longer stored", 404, NOT_FOUND, "The layout has not gone to the venue: it could not be found. It may have been deleted."],
    ["a request the route could not read", 400, BAD_BODY, "The layout has not gone to the venue. Reload the page, then send it again."],
    ["the API's limit by the minute", 429, LIMITED, "The layout has not gone to the venue: too many requests reached Venviewer from here in the last minute. Send it again in a minute."],
    ["a plan the new planner saved", 409, NEWER_FORMAT, "The layout has not gone to the venue: it was last saved in the new planner, so this page cannot send it. Open it there."],
  ] as const)("refused for %s", async (_why, status, body, words) => {
    const sentence = await said("submit", status, body);
    expect(sentence).toBe(words);
    expect(sentence).not.toMatch(API_WORDS);
  });

  // A layout comes to these four only by having been sent, so the venue has it, or has answered it.
  it.each(["submitted", "under_review", "approved", "archived"])("never says a layout that is %s has not gone to the venue", async (status) => {
    const sentence = await said("submit", 409, cannotSubmitFrom(status));
    expect(sentence).toBe(ALREADY_GONE);
    expect(sentence).not.toMatch(/has not gone|not sent to the venue/u);
    expect(sentence).not.toMatch(API_WORDS);
  });

  // From these a send is open, so the route refuses it only for who asks: nothing has moved on.
  it.each(["draft", "changes_requested", "rejected", "withdrawn"])("says it is the account when a layout that is %s could be sent by another", async (status) => {
    expect(await said("submit", 409, cannotSubmitFrom(status))).toBe("The layout has not gone to the venue: this account cannot send it.");
  });

  it("claims only that nothing was sent this time when the answer does not say where the layout stands", async () => {
    expect(await said("submit", 409, { error: "Cannot submit from state 'paused'", code: "INVALID_TRANSITION" })).toBe(CHANGING_NOW);
    expect(await said("submit", 409, cannotSubmitFrom("paused"))).toBe(CHANGING_NOW);
  });

  it("says it may have gone when the server failed on its own, with nothing of its words", async () => {
    const sentence = await said("submit", 500, SERVER_FAULT);
    expect(sentence).toBe(MAY_HAVE_GONE);
    expect(sentence).not.toMatch(API_WORDS);
  });

  it("says a signed-out person is signed out", async () => {
    expect(await said("submit", 401, { error: "Unauthorized", code: "UNAUTHORIZED" }))
      .toBe("The layout has not gone to the venue: you have been signed out. Sign in again, then send it again.");
  });

  it("says the panel's own words as they are", () => {
    expect(moveRefusal(new ReviewMoveStopped("A piece is still being moved, so the layout has not gone to the venue. Put it down, then send it again."), "submit"))
      .toBe("A piece is still being moved, so the layout has not gone to the venue. Put it down, then send it again.");
  });
});

describe("a Withdraw that does not go through, said in the panel's own words", () => {
  it.each([
    ["a review the venue began at the same moment", 409, MOVED_ON, STILL_WITH_THE_VENUE],
    ["a layout still waiting for its review", 409, cannotWithdrawFrom("submitted"), STILL_WITH_THE_VENUE],
    ["a lock conflict with another write", 409, LOCK_CONFLICT, "The layout has not been taken back from the venue: another change was being saved at the same moment. Withdraw it again."],
    ["an account that may not withdraw it", 403, NOT_ALLOWED, "The layout has not been taken back from the venue: this account cannot withdraw it."],
    ["the API's limit by the minute", 429, LIMITED, "The layout has not been taken back from the venue: too many requests reached Venviewer from here in the last minute. Withdraw it again in a minute."],
    ["a plan the new planner saved", 409, NEWER_FORMAT, "The layout has not been taken back from the venue: it was last saved in the new planner, so this page cannot take it back. Open it there."],
  ] as const)("refused for %s", async (_why, status, body, words) => {
    const sentence = await said("withdraw", status, body);
    expect(sentence).toBe(words);
    expect(sentence).not.toMatch(API_WORDS);
  });

  // Taken back already, from another tab or by a press whose answer was lost, or answered by the venue.
  it.each(["withdrawn", "draft", "changes_requested", "rejected", "approved", "archived"])("never says a layout that is %s has not been taken back", async (status) => {
    const sentence = await said("withdraw", 409, cannotWithdrawFrom(status));
    expect(sentence).toBe(MOVED_ON_FROM_WITHDRAW);
    expect(sentence).not.toMatch(/has not been taken back/u);
    expect(sentence).not.toMatch(API_WORDS);
  });
});

describe("an answer that does not say whether the move was made", () => {
  const cutOff = (): Promise<Response> => Promise.resolve(new Response("{\"data\":{\"reviewStatus\":\"subm", { status: 200 }));
  const droppedPartWay = (): Promise<Response> => Promise.resolve(new Response(new ReadableStream({
    start: (stream) => { stream.enqueue(new TextEncoder().encode("{\"data\":")); stream.error(new TypeError("terminated")); },
  }), { status: 200 }));
  it.each([
    ["no answer at all", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["a yes in a shape the client does not know", json(200, { data: { reviewStatus: 7 } })],
    ["a yes cut off in its body", cutOff],
    ["a yes whose connection drops part way", droppedPartWay],
    ["a page where the answer should be", () => Promise.resolve(new Response("<html>Sign in to this network</html>", { status: 200 }))],
    ["a request the server or a proxy gave up waiting for", json(408, { error: "Request Timeout", code: "REQUEST_TIMEOUT" })],
    ["a proxy's own failure", () => Promise.resolve(new Response("<html>Bad gateway</html>", { status: 502 }))],
  ] as const)("is said as perhaps made, never as not made nor in the browser's words: %s", async (_what, answer) => {
    expect(moveRefusal(await refusalOf("submit", answer), "submit")).toBe(MAY_HAVE_GONE);
    expect(moveRefusal(await refusalOf("withdraw", answer), "withdraw")).toBe(MAY_BE_BACK);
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
    const limiter = source(API_LIMITER);
    expect(limiter).toContain(`error: "${LIMITED.error}"`);
    expect(limiter).toContain(`code: "${LIMITED.code}"`);
    expect(source(API_ERROR_NORMALIZER)).toContain(`"${SERVER_FAULT.error}"`);
    const newer = source(API_PLAN_FORMAT);
    expect(newer).toContain(`error: "${NEWER_FORMAT.error}"`);
    expect(newer).toContain(`code: "${NEWER_FORMAT.code}"`);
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
