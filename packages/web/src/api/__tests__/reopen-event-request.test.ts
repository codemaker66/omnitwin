import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RequestTransitionSchema } from "@omnitwin/types";
import { _resetTokenGetterForTests } from "../auth-bridge.js";
import { reopenEventRequest } from "../conversations.js";

// A client's account belongs to no venue, and the house keeps the answers to
// keyed steps by venue: a reopen that carried a key would be refused.

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: "Somebody else moved this request." }), { status: 409 }));
  vi.stubGlobal("fetch", fetchMock);
  _resetTokenGetterForTests();
});
afterEach(() => { vi.unstubAllGlobals(); });

it("reopens one finished request with its reason, with no key and only from finished", async () => {
  await expect(reopenEventRequest("00000000-0000-4000-8000-0000000000d1", "Six more chairs.")).rejects.toMatchObject({ status: 409 });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0] ?? [];
  expect(typeof url === "string" && url.endsWith("/requests/00000000-0000-4000-8000-0000000000d1")).toBe(true);
  expect(init?.method).toBe("PATCH");
  expect(new Headers(init?.headers).has("Idempotency-Key")).toBe(false);
  const body: unknown = JSON.parse(typeof init?.body === "string" ? init.body : "null");
  expect(body).toEqual({ to: "reopened", note: "Six more chairs.", expectedState: "resolved" });
  expect(RequestTransitionSchema.safeParse(body).success).toBe(true);
});
