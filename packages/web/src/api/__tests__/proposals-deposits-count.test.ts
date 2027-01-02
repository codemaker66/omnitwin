import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { _resetTokenGetterForTests } from "../auth-bridge.js";
import { countDepositsToCome } from "../proposals.js";

// ---------------------------------------------------------------------------
// How many accepted proposals have no whole deposit on record: the Proposals
// desk's own list and rule, with no more of the list than its smallest page.
// ---------------------------------------------------------------------------

const fetchMock = vi.fn();
const list = (more: Readonly<Record<string, unknown>>): Response => new Response(JSON.stringify({
  data: [], meta: { total: 0, limit: 1, offset: 0 }, statusCounts: {}, ...more,
}), { status: 200 });

beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); _resetTokenGetterForTests(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("the count of deposits not on record", () => {
  it("is the desk's own, asked with its smallest page", async () => {
    fetchMock.mockResolvedValue(list({ depositsToCome: 12 }));
    expect(await countDepositsToCome()).toBe(12);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const asked = new URL(String(fetchMock.mock.calls[0]?.[0]), "https://api.example.test");
    expect(asked.pathname.endsWith("/proposals/desk")).toBe(true);
    expect(Object.fromEntries(asked.searchParams)).toEqual({ limit: "1", offset: "0", deposit: "to_come" });
  });

  it("is not known from an API that does not say", async () => {
    fetchMock.mockResolvedValue(list({}));
    expect(await countDepositsToCome()).toBeNull();
  });
});
