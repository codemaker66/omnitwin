import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Breadcrumb, Event } from "@sentry/react";
import { scrubSentryBreadcrumb, scrubSentryEvent } from "../../observability/sentry.js";
import { saveMayHaveLanded } from "../../lib/may-have-landed.js";
import { ApiError } from "../client.js";
import { getProposalEmails, otherRelease, proposalGone, proposalNotSent, sendProposalEmail } from "../proposal-emails.js";

const ID = "00000000-0000-4000-8000-0000000000a1";
const KEY = "3f0c3f61-2c5d-4a0e-9d0a-0c5b2f1d7e42";
const PRESS = { clientKey: KEY, version: 2, to: "fiona@example.test", seen: [], expectedStatus: "draft" as const };
const SINCE = {
  code: "PROPOSAL_EMAILED_SINCE", error: "This proposal has been emailed to the client since you opened this, so your letter has not gone.", mayHaveGone: false, seen: [ID],
  since: { id: ID, what: "sent", at: "2026-10-02T09:12:00.000Z", byName: "Moira Reid", version: 2 },
};

const asked = vi.fn<(input: string, init: RequestInit) => Promise<Response>>();
const answers = (status: number, body: unknown): void => {
  asked.mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
};
const failure = async (made: Promise<unknown>): Promise<unknown> => made.then(() => { throw new Error("it was taken"); }, (error: unknown) => error);

beforeEach(() => {
  asked.mockReset();
  vi.stubGlobal("fetch", asked);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("the press's key", () => {
  it("goes in the request's body and in nothing else of the request", async () => {
    answers(503, { error: "Unavailable", code: "UNAVAILABLE" });
    await failure(sendProposalEmail(ID, PRESS));
    const [url, init] = asked.mock.calls[0] ?? [];
    expect(init?.body).toBe(JSON.stringify(PRESS));
    expect(url).toContain(`/proposals/${ID}/emails`);
    expect(String(url)).not.toContain(KEY);
    expect(JSON.stringify(init?.headers)).not.toContain(KEY);
  });

  it("is in no report of a failure: neither the error, nor what the page's error reporting keeps of a request", async () => {
    answers(500, { error: "Something went wrong", code: "INTERNAL" });
    const error = await failure(sendProposalEmail(ID, PRESS));
    expect(error).toBeInstanceOf(ApiError);
    const { message, stack, details, body, request } = error as ApiError;
    expect(JSON.stringify([message, stack, details, body, request])).not.toContain(KEY);
    const url = `https://api.example.test/proposals/${ID}/emails`;
    const event: Event = { message, request: { url, method: "POST", data: JSON.stringify(PRESS), headers: { "x-press": KEY } }, extra: { press: PRESS } };
    expect(JSON.stringify(scrubSentryEvent(event))).not.toContain(KEY);
    // What the reporting's own record of a request holds: how long its body was, with the request beside it, which goes nowhere.
    const crumb: Breadcrumb = { type: "http", category: "fetch", data: { method: "POST", url, status_code: 500, request_body_size: 190 } };
    const kept = scrubSentryBreadcrumb(crumb, { input: [url, { method: "POST", body: JSON.stringify(PRESS) }] });
    expect(kept).not.toBeNull();
    expect(JSON.stringify(kept)).not.toContain(KEY);
  });
});

it("gives an API that never answers up, as one that may have got the press", async () => {
  const patience = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(patience.signal);
  asked.mockImplementation((_url, init) => new Promise((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => { reject(patience.signal.reason as Error); });
  }));
  const made = failure(sendProposalEmail(ID, PRESS));
  await vi.waitFor(() => { expect(asked).toHaveBeenCalledOnce(); });
  expect(timeout).toHaveBeenCalledExactlyOnceWith(30_000);
  patience.abort(new DOMException("The operation timed out.", "TimeoutError"));
  const error = await made;
  expect(!(error instanceof ApiError) || saveMayHaveLanded(error)).toBe(true);
  timeout.mockRestore();
});

describe("why a press sent nothing", () => {
  it("is read where the API says more than its words, and only then", async () => {
    answers(409, SINCE);
    expect(proposalNotSent(await failure(sendProposalEmail(ID, PRESS)))).toEqual(SINCE);
    const refused = { code: "NO_ADDRESS", error: "There is no email address for this client.", mayHaveGone: true };
    answers(422, refused);
    expect(proposalNotSent(await failure(sendProposalEmail(ID, PRESS)))).toEqual(refused);
    // Another refusal by the same status, one of a release to come, and a failure that says nothing of the letter.
    for (const [status, body] of [[409, { code: "SOMETHING_NEW", error: "No." }], [422, { code: "SOMETHING_NEW", error: "No.", mayHaveGone: false }], [403, SINCE]] as const) {
      answers(status, body);
      expect(proposalNotSent(await failure(sendProposalEmail(ID, PRESS)))).toBeNull();
    }
    expect(proposalNotSent(new TypeError("Failed to fetch"))).toBeNull();
  });
});

describe("an API of another release", () => {
  it("is told from a proposal that is not there, and from an API that is away", async () => {
    answers(404, { error: "Route GET /proposals/x/emails not found.", code: "NOT_FOUND" });
    const noRoute = await failure(getProposalEmails(ID));
    expect([otherRelease(noRoute), proposalGone(noRoute)]).toEqual([true, false]);
    answers(200, { data: { proposalId: ID, sendings: [] } });
    expect(otherRelease(await failure(getProposalEmails(ID)))).toBe(true);
    answers(404, { error: "Proposal not found", code: "NOT_FOUND" });
    const gone = await failure(getProposalEmails(ID));
    expect([otherRelease(gone), proposalGone(gone)]).toEqual([false, true]);
    for (const status of [401, 403, 429, 500, 503]) {
      answers(status, { error: "No", code: "NO" });
      expect(otherRelease(await failure(getProposalEmails(ID)))).toBe(false);
    }
    asked.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(otherRelease(await failure(getProposalEmails(ID)))).toBe(false);
  });
});
