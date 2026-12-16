import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeCompetitorAsSeen, competitorChangedSinceSeen } from "../competitor-watch.js";
import { _resetTokenGetterForTests } from "../auth-bridge.js";
import { competitor, watch } from "../../components/dashboard/pricing/__tests__/competitor-watch-fixtures.js";

// ---------------------------------------------------------------------------
// A change to a venue in the competitor set says what the person saw of the
// fields it changes. The web and the API go live minutes apart, in either
// order: an API from before refuses the word it does not know, and the change
// is sent once more without it, still naming only the fields changed.
// ---------------------------------------------------------------------------

const fetchMock = vi.fn();

function answer(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function sentBody(call: number): unknown {
  const body = (fetchMock.mock.calls[call]?.[1] as RequestInit | undefined)?.body;
  return typeof body === "string" ? JSON.parse(body) as unknown : null;
}

const CHANGE = { reason: "Large hotel weddings.", seen: { reason: "The only rival that publishes headline prices on its own site." } };

beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); _resetTokenGetterForTests(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("a change to a venue in the set, as the person saw it", () => {
  it("is sent with what was seen, and once more without it to an API that does not know the word", async () => {
    fetchMock
      .mockResolvedValueOnce(answer(400, {
        error: "Validation failed", code: "VALIDATION_ERROR",
        details: [{ code: "unrecognized_keys", keys: ["seen"], path: [], message: "Unrecognized key: \"seen\"" }],
      }))
      .mockResolvedValueOnce(answer(200, { data: { checkReset: false, watch: watch({ competitors: [competitor()] }) } }));
    const saved = await changeCompetitorAsSeen("v1", "c1", CHANGE);
    expect(saved.checkReset).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentBody(0)).toEqual(CHANGE);
    expect(sentBody(1)).toEqual({ reason: "Large hotel weddings." });
  });

  it("is not sent again for any other refusal", async () => {
    fetchMock.mockResolvedValueOnce(answer(400, {
      error: "Validation failed", code: "VALIDATION_ERROR",
      details: [{ code: "too_small", path: ["reason"], message: "Say why it is in the set" }],
    }));
    await expect(changeCompetitorAsSeen("v1", "c1", CHANGE)).rejects.toMatchObject({ status: 400 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reads a refusal for a colleague's change: the fields, when, and the watch as it stands", async () => {
    const standing = watch({ competitors: [competitor({ reason: "The colleague's reason." })] });
    fetchMock.mockResolvedValueOnce(answer(409, {
      error: "This venue was changed elsewhere after it was opened here, so nothing was saved.", code: "COMPETITOR_CHANGED_SINCE_SEEN",
      details: { fields: ["reason"], changedAt: "2026-10-17T13:32:00.000Z", watch: standing },
    }));
    const caught: unknown = await changeCompetitorAsSeen("v1", "c1", CHANGE).catch((error: unknown) => error);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const refused = await competitorChangedSinceSeen(caught, "v1");
    expect(refused?.fields).toEqual(["reason"]);
    expect(refused?.changedAt).toBe("2026-10-17T13:32:00.000Z");
    expect(refused?.watch.competitors[0]?.reason).toBe("The colleague's reason.");
    expect(await competitorChangedSinceSeen(new Error("offline"), "v1")).toBeNull();
  });
});
