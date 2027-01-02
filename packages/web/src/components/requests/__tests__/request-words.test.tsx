import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { EventClient, VenueRequest } from "@omnitwin/types";
import { quoteUnheard } from "../../../lib/unheard-words.js";
import { forgetUnsentWords, unsentWordsNamed } from "../../../lib/unsent-words.js";
import { SLOT_REQUESTS_UNAVAILABLE, SlotRequestsContext } from "../requests-context.js";
import { answerAgain, keepReply, requestAnswers, sayNotSent } from "../request-replies.js";
import { newAsk, putAway } from "../slot-asks.js";
import { useBookingClients } from "../WhoAsked.js";

const ME = "00000000-0000-4000-8000-0000000000ff";
const VENUE = "00000000-0000-4000-8000-00000000a001";
const request = { id: "r1", venueId: VENUE, kind: "chairs", quantity: 10, bookingId: "b1" } as VenueRequest;
const notSent = { id: "n1", requestId: "r1", bookingId: "b1", message: "Your “Done” on Chairs × 10 was not sent." };
afterEach(() => { cleanup(); forgetUnsentWords(); });

describe("what somebody wrote about a request, and who asked", () => {
  it("a form in which only who asked was chosen waits when it is put away", () => {
    const ada: EventClient = { id: "00000000-0000-4000-8000-0000000000fd", name: "Ada Example" };
    const chosen = { ...newAsk(true), client: ada };
    expect(putAway([chosen], chosen.id)).toEqual([{ ...chosen, open: false }]);
  });

  it("a line that is cut never ends in half a sign", () => {
    const line = quoteUnheard("🎉".repeat(300));
    expect(line).toBe(`“${"🎉".repeat(119)}…”`);
  });

  it("a long message is quoted in 120 signs at most", () => {
    expect(quoteUnheard("a".repeat(500))).toBe(`“${"a".repeat(119)}…”`);
  });

  const refusedAfterMoreWasTyped = (): void => {
    keepReply(ME, request, "They are on their way.");
    const went = requestAnswers.recall(ME, VENUE)?.replies.get("r1") ?? null;
    keepReply(ME, request, "Two of them are broken.");
    sayNotSent(ME, VENUE, notSent, went);
  };

  it("what was typed since stays on the card when the words before it were not sent", () => {
    refusedAfterMoreWasTyped();
    expect(requestAnswers.recall(ME, VENUE)?.replies.get("r1")?.words).toBe("Two of them are broken.");
  });

  it("words that stand nowhere but in the notice count as not sent too", () => {
    refusedAfterMoreWasTyped();
    expect(unsentWordsNamed(ME)).toEqual(["2 answers to requests"]);
  });

  it("another press leaves the only copy of older words where it is", () => {
    refusedAfterMoreWasTyped();
    answerAgain(ME, VENUE, "r1");
    expect(requestAnswers.recall(ME, VENUE)?.notices.map(({ message }) => message)).toEqual([`${notSent.message} What you wrote: “They are on their way.”`]);
  });

  it("an answer about the booking before is not taken for this one's", async () => {
    const answers = new Map<string, (clients: readonly EventClient[]) => void>();
    const clientsOf = (bookingId: string): Promise<readonly EventClient[]> => new Promise((resolve) => { answers.set(bookingId, resolve); });
    const api = { ...SLOT_REQUESTS_UNAVAILABLE, clientsOf };
    const wrapper = ({ children }: { readonly children: ReactNode }) => <SlotRequestsContext.Provider value={api}>{children}</SlotRequestsContext.Provider>;
    const { result, rerender } = renderHook(({ id }) => useBookingClients(true, id), { wrapper, initialProps: { id: "b1" } });
    rerender({ id: "b2" });
    await act(async () => { answers.get("b1")?.([{ id: "c1", name: "Ada Example" }]); await Promise.resolve(); });
    expect(result.current[0]).toEqual({ status: "reading" });
    await act(async () => { answers.get("b2")?.([{ id: "c2", name: "Rory Example" }]); await Promise.resolve(); });
    expect(result.current[0]).toEqual({ status: "read", clients: [{ id: "c2", name: "Rory Example" }] });
  });
});
