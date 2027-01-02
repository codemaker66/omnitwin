import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { _resetTokenGetterForTests } from "../auth-bridge.js";
import { answerUnknown } from "../../components/dashboard/answer-unknown.js";
import { logCall } from "../enquiry-intake.js";

// ---------------------------------------------------------------------------
// "Log a call" from the page's side (T-1024): the press carries the call's own
// key, and an answer that never comes is given up on, so that the page can say
// that nobody can tell.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-0000000000f1";
const KEY = "00000000-0000-4000-8000-0000000000c1";
const CALL = {
  sentence: null, name: "Sarah Jones", phone: "07700 900123", email: null, date: null, guests: null, occasion: null, spaceId: null, spoke: true, contactId: null,
};
const LOGGED = { enquiryId: "00000000-0000-4000-8000-0000000000e1", person: null, answered: true };
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  _resetTokenGetterForTests();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("logCall", () => {
  it("sends the call under its own key", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: LOGGED }), { status: 201 }));
    expect(await logCall(VENUE, CALL, KEY)).toEqual(LOGGED);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toEqual(expect.stringContaining(`/venues/${VENUE}/enquiry-intake`));
    expect(new Headers(init?.headers).get("Idempotency-Key")).toBe(KEY);
  });

  it("gives up on an answer that never comes, and nobody can tell then", async () => {
    const limit = new AbortController();
    const waits = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
    fetchMock.mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => { reject(new DOMException("The operation timed out.", "TimeoutError")); });
    }));
    const press = logCall(VENUE, CALL, KEY).catch((error: unknown) => error);
    await vi.waitFor(() => { expect(fetchMock).toHaveBeenCalledTimes(1); });
    expect(waits).toHaveBeenCalledWith(30_000);
    limit.abort();
    expect(answerUnknown(await press)).toBe(true);
  });
});
