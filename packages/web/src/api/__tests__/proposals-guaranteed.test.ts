import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { _resetTokenGetterForTests } from "../auth-bridge.js";
import { getProposalPreview, getProposalShare, getPublicProposal } from "../proposals.js";

// ---------------------------------------------------------------------------
// The number of guests the client guarantees (T-1085), which a price a head
// goes by: read out of an answer, never dropped on the way in.
// ---------------------------------------------------------------------------

const ID = "00000000-0000-4000-8000-0000000000d1";
const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); _resetTokenGetterForTests(); });
afterEach(() => { vi.unstubAllGlobals(); });
const answers = (data: unknown): void => { fetchMock.mockResolvedValue(new Response(JSON.stringify({ data }), { status: 200 })); };

const PAGE = {
  title: "Autumn gala", status: "sent", sentAt: "2026-09-30T10:00:00.000Z", venueName: "Trades Hall", clientMessage: null, capacityNote: null, quote: null, version: 2, comments: [],
  facts: { eventDate: "2026-11-20", guestCount: 120, guestsGuaranteed: 110, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" },
};

describe("how many the client guarantees, as an answer brings it", () => {
  it("reaches the client's own page, by either of its links, and the venue's look at it", async () => {
    answers(PAGE);
    expect((await getPublicProposal("a-code")).facts.guestsGuaranteed).toBe(110);
    answers(PAGE);
    expect((await getProposalShare("a-token")).facts.guestsGuaranteed).toBe(110);
    answers(PAGE);
    expect((await getProposalPreview(ID)).facts.guestsGuaranteed).toBe(110);
  });
});
