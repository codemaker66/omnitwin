import { afterEach, describe, expect, it } from "vitest";
import type { VenueRequest } from "@omnitwin/types";
import { forgetUnsentWords, unsentWordsNamed } from "../../../lib/unsent-words.js";
import { ASK_NOT_CONFIRMED, type AskAnswer } from "../requests-context.js";
import { NO_ASKS, askedFor, leftBehindWords, madeForAnotherRoom, newAsk, putAway, settleAsk, slotAsks, waitingAsk, withAsk, type SlotAsk } from "../slot-asks.js";

// ---------------------------------------------------------------------------
// A request as it is kept while it is written, put away and answered: what is
// begun is never dropped, one that may have arrived keeps the key it went
// under, and a change made since a request was made is a request of its own.
// ---------------------------------------------------------------------------

const ask = (changes: Partial<SlotAsk> = {}): SlotAsk => ({ ...newAsk(), kind: "chairs", quantity: "12", ...changes });
/** The house's answer: a request as it was sent. */
const made = (sent: SlotAsk, roomName = "Grand Hall"): AskAnswer => ({
  made: { ...askedFor(sent), id: "r1", roomName } as VenueRequest, unsure: false, why: null,
});
const refused: AskAnswer = { made: null, unsure: false, why: "Only the floor may ask for chairs" };
const unheard: AskAnswer = { made: null, unsure: true, why: null };

describe("a request kept while it is written", () => {
  it("is kept from its first change, and changed after that by which form it is", () => {
    const blank = newAsk();
    const asks = withAsk(NO_ASKS, blank, { detail: "By the stage" });
    expect(asks).toEqual([{ ...blank, detail: "By the stage" }]);
    const other = ask();
    expect(withAsk([...asks, other], blank, { quantity: "4" }).map((one) => one.quantity)).toEqual(["4", "12"]);
  });

  it("asks for the number as the field holds it, and for none when it holds none", () => {
    const many = (quantity: string): number | null => askedFor(ask({ quantity })).quantity;
    expect(["12", "1e2", "007"].map(many)).toEqual([12, 100, 7]);
    expect(["", "0", "-3", "2.5"].map(many)).toEqual([null, null, null, null]);
  });

  it("goes with “Not now” only when nothing was begun, and waits behind the others when something was", () => {
    const blank = newAsk();
    expect(putAway([blank], blank.id)).toEqual([]);
    const first = ask({ open: false });
    const second = ask({ detail: "By the stage" });
    const away = putAway([second, first], second.id);
    expect(away.map((one) => [one.id, one.open])).toEqual([[first.id, false], [second.id, false]]);
    expect(waitingAsk(away)?.id).toBe(first.id);
  });

  it.each([
    ["was sent and is not yet answered", { sending: true }],
    ["may have arrived", { unsure: true }],
    ["was refused", { said: "No." }],
    ["asks for something else than the form begins with", { kind: "chairs", quantity: "" }],
    ["is wanted sooner than the form begins with", { kind: "refreshments", quantity: "", urgency: "now" }],
  ] as const)("is not dropped when it %s", (_, changes) => {
    const kept = ask(changes);
    expect(putAway([kept], kept.id)).toHaveLength(1);
  });

  it("is not offered to go on with while it is open or on its way", () => {
    expect(waitingAsk([ask(), ask({ open: false, sending: true })])).toBeNull();
    const waits = ask({ open: false, said: "No." });
    expect(waitingAsk([ask({ open: false, sending: true }), waits])?.id).toBe(waits.id);
    // What was meant for the team never comes back in the form that the client reads, nor the reverse.
    expect(waitingAsk([waits], true)).toBeNull();
    const clients = ask({ open: false, forClient: true });
    expect(waitingAsk([clients])).toBeNull();
    expect(waitingAsk([waits, clients], true)?.id).toBe(clients.id);
  });

  describe("at Sign Out", () => {
    afterEach(() => { forgetUnsentWords(); });

    it("is named, with how many there are, while its form is open and written in, on its way or without an answer, and not once it is put away", () => {
      slotAsks.change("elaine", "dinner", () => [newAsk(), ask({ open: false })]);
      expect(unsentWordsNamed("elaine")).toEqual([]);
      slotAsks.change("elaine", "dinner", () => [ask(), ask({ open: false })]);
      expect(unsentWordsNamed("elaine")).toEqual(["a request on a slot"]);
      slotAsks.change("elaine", "lunch", () => [ask({ open: false, unsure: true }), ask({ open: false, sending: true })]);
      expect(unsentWordsNamed("elaine")).toEqual(["3 requests on slots"]);
      expect(unsentWordsNamed("graham")).toEqual([]);
    });
  });
});

describe("a request once the house has answered", () => {
  it("is gone when it was made as the form says it, and leaves the others alone", () => {
    const sent = ask({ sending: true });
    const other = ask({ detail: "Another" });
    expect(settleAsk([sent, other], sent.id, made(sent), "Grand Hall")).toEqual([other]);
  });

  it("stays as a request of its own, under a new key, when it was changed since", () => {
    const sent = ask({ sending: true, unsure: true });
    const [kept] = settleAsk([{ ...sent, quantity: "20" }], sent.id, made(sent), "Grand Hall");
    expect(kept).toMatchObject({ id: sent.id, quantity: "20", sending: false, unsure: false });
    expect(kept?.key).not.toBe(sent.key);
    expect(kept?.said).toBe("Your request for Chairs × 12 was sent, as it stood then. What you have changed here has not been sent. “Send it” asks for it as a second request.");
  });

  it("is not taken for the client's when the house has it for somebody else, nor for the team's when it is the client's", () => {
    const ada = { id: "u-ada", name: "Ada Example" };
    const ben = { id: "u-ben", name: "Ben Example" };
    const sent = ask({ sending: true, forClient: true, client: ada });
    const hers = made(sent);
    const answer: AskAnswer = { ...hers, made: { ...hers.made, requestedByUserId: ada.id, requestedByRole: "client" } as VenueRequest };
    expect(settleAsk([sent], sent.id, answer, "Grand Hall")).toEqual([]);
    for (const since of [{ ...sent, client: ben }, { ...sent, forClient: false, client: null }]) {
      const [kept] = settleAsk([since], sent.id, answer, "Grand Hall");
      expect(kept?.key).not.toBe(sent.key);
      expect(kept?.said).toContain("What you have changed here has not been sent.");
    }
  });

  it("is said to stand for the room it was first sent for, when its booking has moved to another since", () => {
    const sent = ask({ sending: true, unsure: true });
    const [kept] = settleAsk([{ ...sent, quantity: "20" }], sent.id, made(sent), "Saloon");
    expect(kept?.said).toBe("Your request for Chairs × 12 (Grand Hall) was sent, as it stood then. What you have changed here has not been sent. “Send it” asks for it as a second request.");
    expect(madeForAnotherRoom(made(sent), "Saloon"))
      .toBe("Your request for Chairs × 12 is for Grand Hall, where this booking was when it was first sent. If it is needed in Saloon, ask for it again.");
    expect([madeForAnotherRoom(made(sent), "Grand Hall"), madeForAnotherRoom(refused, "Saloon"), madeForAnotherRoom(unheard, "Saloon")]).toEqual([null, null, null]);
  });

  it("keeps its key when no clear answer came, and through a refusal after that", () => {
    const sent = ask({ sending: true });
    const [unsure] = settleAsk([sent], sent.id, unheard, "Grand Hall");
    expect(unsure).toMatchObject({ key: sent.key, sending: false, unsure: true, said: ASK_NOT_CONFIRMED });
    if (unsure === undefined) throw new Error("expected the request to be kept");
    const [again] = settleAsk([{ ...unsure, sending: true }], sent.id, refused, "Grand Hall");
    // The refusal is of this try: the one before it may still have arrived.
    expect(again).toMatchObject({
      key: sent.key, unsure: true, said: "Only the floor may ask for chairs. This try was not sent; the one before it may have been.",
    });
    expect(settleAsk([sent], sent.id, refused, "Grand Hall")[0]).toMatchObject({ unsure: false, said: "Only the floor may ask for chairs" });
  });

  it("says of one left behind what is known, and no more", () => {
    expect(leftBehindWords("Chairs × 12 (Grand Hall)", refused, false, true))
      .toBe("Your request for Chairs × 12 (Grand Hall) was not sent. Only the floor may ask for chairs. It is kept on the booking.");
    expect(leftBehindWords("Chairs × 12 (Grand Hall)", refused, true, true))
      .toBe("Your request for Chairs × 12 (Grand Hall) was not sent this time. Only the floor may ask for chairs. An earlier try may have arrived. It is kept on the booking.");
    expect(leftBehindWords("Chairs × 12 (Grand Hall)", unheard, false, true))
      .toBe("No clear answer came back to your request for Chairs × 12 (Grand Hall), so this page cannot tell whether it was sent. It is kept on the booking: send it again there as it is, and it will not be asked for twice.");
  });

  it("says of one left behind that it is kept only while it is, and of one made only what was changed in it since", () => {
    const left = (answer: AskAnswer, earlierLeftOpen: boolean): string | null => leftBehindWords("Chairs × 12 (Grand Hall)", answer, earlierLeftOpen, false);
    expect(left(refused, false)).toBe("Your request for Chairs × 12 (Grand Hall) was not sent. Only the floor may ask for chairs.");
    expect(left(refused, true)).toBe("Your request for Chairs × 12 (Grand Hall) was not sent this time. Only the floor may ask for chairs. An earlier try may have arrived.");
    expect(left(unheard, false)).toBe("No clear answer came back to your request for Chairs × 12 (Grand Hall), so this page cannot tell whether it was sent.");
    expect(left(made(ask()), false)).toBeNull();
    expect(leftBehindWords("Chairs × 12 (Grand Hall)", made(ask()), false, true))
      .toBe("Your request for Chairs × 12 (Grand Hall) was sent, as it stood then. What you have changed in it since has not been sent. It is kept on the booking.");
  });
});
