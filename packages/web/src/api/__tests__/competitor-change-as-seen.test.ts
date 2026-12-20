import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompetitorCreateSchema } from "@omnitwin/types";
import { z } from "zod";
import { allowPageCheck, changeCompetitorAsSeen, competitorChangedSinceSeen } from "../competitor-watch.js";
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

/** The API from before `seen`: its change schema was the create schema made
 *  partial and strict, and its route answered a refusal with the issues. */
function olderApiRefusal(body: unknown): Response {
  const parsed = CompetitorCreateSchema.partial().strict().safeParse(body);
  if (parsed.success) throw new Error("the older schema took the change");
  return answer(400, { error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
}

beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); _resetTokenGetterForTests(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("the weekly check, allowed for the site the person saw", () => {
  const SEEN = { website: "https://grandcentral.vocohotels.com", pricePageUrl: "https://grandcentral.vocohotels.com/wedding-packages/" };

  it("is sent naming the site, and once more without it to an API that does not know the word", async () => {
    // The API from before: its permission was these two ticks, strictly; its
    // route answered a refusal with the issues.
    const older = z.object({ termsRead: z.literal(true), robotsRead: z.literal(true) }).strict()
      .safeParse({ termsRead: true, robotsRead: true, seen: SEEN });
    if (older.success) throw new Error("the older schema took the permission");
    fetchMock
      .mockResolvedValueOnce(answer(400, {
        error: "Record that the site's terms and its robots.txt were both read and allow the check.", code: "VALIDATION_ERROR", details: older.error.issues,
      }))
      .mockResolvedValueOnce(answer(200, { data: { watch: watch({ competitors: [competitor()] }) } }));
    await allowPageCheck("v1", "c1", SEEN);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentBody(0)).toEqual({ termsRead: true, robotsRead: true, seen: SEEN });
    expect(sentBody(1)).toEqual({ termsRead: true, robotsRead: true });
  });

  it("is not sent again when the site was changed elsewhere", async () => {
    fetchMock.mockResolvedValueOnce(answer(409, {
      error: "This venue was changed elsewhere after it was opened here, so nothing was changed.", code: "COMPETITOR_CHANGED_SINCE_SEEN",
      details: { fields: ["pricePageUrl"], changedAt: "2026-10-17T13:32:00.000Z", watch: watch({ competitors: [competitor()] }) },
    }));
    await expect(allowPageCheck("v1", "c1", SEEN)).rejects.toMatchObject({ status: 409, code: "COMPETITOR_CHANGED_SINCE_SEEN" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("a change to a venue in the set, as the person saw it", () => {
  it("is sent with what was seen, and once more without it to an API that does not know the word", async () => {
    fetchMock
      .mockResolvedValueOnce(olderApiRefusal(CHANGE))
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

  it("reads the watch as it stands when a refusal for a colleague's change carries no details", async () => {
    const standing = watch({ competitors: [competitor({ reason: "The colleague's reason." })] });
    fetchMock.mockResolvedValueOnce(answer(409, { error: "This venue was changed elsewhere after it was opened here, so nothing was saved.", code: "COMPETITOR_CHANGED_SINCE_SEEN" }));
    const caught: unknown = await changeCompetitorAsSeen("v1", "c1", CHANGE).catch((error: unknown) => error);
    const read = vi.fn((): Promise<typeof standing> => Promise.resolve(standing));
    const refused = await competitorChangedSinceSeen(caught, "v1", read);
    expect(read).toHaveBeenCalledWith("v1");
    expect(refused).toEqual({ fields: [], changedAt: "", watch: standing });
  });
});
