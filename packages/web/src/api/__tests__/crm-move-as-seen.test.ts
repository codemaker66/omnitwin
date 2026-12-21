import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dealChangedSinceSeen, moveOpportunityAsSeen } from "../crm.js";
import { _resetTokenGetterForTests } from "../auth-bridge.js";

// ---------------------------------------------------------------------------
// A move of a deal says what the person saw of the step and its date it
// replaces. The web and the API go live minutes apart, in either order: an API
// from before takes a change to say what it saw only of the fields the change
// names, and refuses a move that says it of the step and its date. The move is
// then sent once more without it, as it used to be judged.
// ---------------------------------------------------------------------------

const fetchMock = vi.fn();

function answer(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function sentBody(call: number): unknown {
  const body = (fetchMock.mock.calls[call]?.[1] as RequestInit | undefined)?.body;
  return typeof body === "string" ? JSON.parse(body) as unknown : null;
}

function deal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "opp1", venueId: "v1", clientAccountId: null, primaryContactId: null, sourceEnquiryId: null, ownerUserId: null,
    title: "Henderson wedding", stage: "qualified", eventType: null, preferredDate: null, guestCount: null,
    estimatedValueMinor: 1_840_000, currency: "GBP", nextAction: "Prepare a proposal draft with planning-grade assumptions for review.",
    nextActionDueAt: null, createdAt: "2026-09-20T09:00:00.000Z", updatedAt: "2026-10-02T09:00:00.000Z", closedAt: null, deletedAt: null,
    ...overrides,
  };
}

const SEEN = { nextAction: "Confirm the date and numbers", nextActionDueAt: "2026-10-02T12:00:00.000Z" };
const MOVE = { stage: "qualified", note: null, seen: SEEN };

/** The API from before: a change saying what it saw of fields it did not name was a validation refusal on `seen`. */
function olderApiRefusal(): Response {
  return answer(400, {
    error: "Validation failed", code: "VALIDATION_ERROR",
    details: [{ code: "custom", path: ["seen"], message: "Say what was seen of exactly the fields this changes." }],
  });
}

beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); _resetTokenGetterForTests(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("a move of a deal, as the person saw it", () => {
  it("is sent with what was seen of the step and its date, and once more without it to an API that does not take that of a move", async () => {
    fetchMock.mockResolvedValueOnce(olderApiRefusal()).mockResolvedValueOnce(answer(200, { data: deal({ stage: "qualified" }) }));

    const moved = await moveOpportunityAsSeen("opp1", MOVE);

    expect(moved.stage).toBe("qualified");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentBody(0)).toEqual(MOVE);
    expect(sentBody(1)).toEqual({ stage: "qualified", note: null });
  });

  it("is not sent again for any other refusal, nor for a colleague's change", async () => {
    fetchMock.mockResolvedValueOnce(answer(400, {
      error: "Validation failed", code: "VALIDATION_ERROR", details: [{ code: "too_small", path: ["note"], message: "Say why" }],
    }));
    await expect(moveOpportunityAsSeen("opp1", MOVE)).rejects.toMatchObject({ status: 400 });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(answer(409, {
      error: "This deal was changed elsewhere after it was opened here, so nothing was saved.", code: "OPPORTUNITY_CHANGED_SINCE_SEEN",
      details: { fields: ["nextAction"], opportunity: deal({ nextAction: "Call the client back" }) },
    }));
    await expect(moveOpportunityAsSeen("opp1", MOVE)).rejects.toMatchObject({ status: 409, code: "OPPORTUNITY_CHANGED_SINCE_SEEN" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends a move that says nothing of what it saw once, as it always did", async () => {
    fetchMock.mockResolvedValueOnce(olderApiRefusal());
    await expect(moveOpportunityAsSeen("opp1", { stage: "qualified", note: null })).rejects.toMatchObject({ status: 400 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reads a refusal for a colleague's step: the fields, and the deal as it stands, whose step and date a move never sets", async () => {
    const standing = deal({ nextAction: "Call the client back", nextActionDueAt: "2026-10-05T12:00:00.000Z" });
    fetchMock.mockResolvedValueOnce(answer(409, {
      error: "This deal was changed elsewhere after it was opened here, so nothing was saved.", code: "OPPORTUNITY_CHANGED_SINCE_SEEN",
      details: { fields: ["nextAction", "nextActionDueAt"], opportunity: standing },
    }));
    const caught: unknown = await moveOpportunityAsSeen("opp1", MOVE).catch((error: unknown) => error);

    const refused = await dealChangedSinceSeen(caught, "opp1", SEEN, {});

    expect(refused?.fields).toEqual(["nextAction", "nextActionDueAt"]);
    expect(refused?.opportunity.nextAction).toBe("Call the client back");
  });
});
