import { describe, expect, it } from "vitest";
import type { NightItem } from "@omnitwin/types";
import { newNightPhoto } from "../../../../lib/night-outbox.js";
import { DINNER, dinner, DRINKS, drinks, GRAND_HALL, SATURDAY, TWENTY_TO_ONE } from "../../../../test/night-board.js";
import { nightWith } from "../../../../test/quiet-nights.js";
import { ANOTHER_LEFT_OUT, draftOfItem, isTyped, likeliestRoom, newDraft, readDraft, sentAs, withChosen, withMade } from "../night-drafts.js";

const NIGHT = nightWith(SATURDAY, { rooms: [dinner(), drinks()] });
const CHAIR: NightItem = {
  id: "chair", kind: "damage", words: "a gilt chair", quantity: null, bookingId: DINNER, spaceId: GRAND_HALL, photos: [{ id: "picture", readUrl: null }], photosGone: false,
  writtenAt: "2027-06-05T22:00:00.000Z", writtenByUserId: null, writtenByName: "Elaine", revision: 3, afterClose: false, decided: false, chargeMinor: null, chargeNote: null,
};

describe("what counts as typed", () => {
  it("is nothing on a form that was only opened, whichever booking it stands on", () => {
    const draft = newDraft("used", NIGHT, TWENTY_TO_ONE);
    expect(isTyped(draft)).toBe(false);
    expect(isTyped({ ...draft, bookingId: DRINKS })).toBe(false);
    expect(isTyped({ ...draft, words: "   " })).toBe(false);
  });

  it("is a word, a number or a photograph on a new one", () => {
    const draft = newDraft("damage", NIGHT, TWENTY_TO_ONE);
    expect(isTyped({ ...draft, words: "a" })).toBe(true);
    expect(isTyped({ ...draft, quantity: "2" })).toBe(true);
    expect(isTyped({ ...draft, photos: [newNightPhoto(new Blob(["one"]))] })).toBe(true);
  });

  it("is a photograph that is still being made, and one that could not be taken until another is", () => {
    const draft = newDraft("damage", NIGHT, TWENTY_TO_ONE);
    const making = withChosen(draft, 1, 0);
    expect(isTyped(making)).toBe(true);
    const failed = withMade(making, { ok: false, words: "Too large." });
    expect(failed).toMatchObject({ making: 0, notTaken: "Too large.", photos: [] });
    expect(isTyped(failed)).toBe(true);
    const again = withMade(withChosen(failed, 1, 0), { ok: true, photo: new Blob(["one"]) });
    expect(again).toMatchObject({ making: 0, notTaken: "" });
    expect(again.photos).toHaveLength(1);
  });

  it("is told of each that could not be taken, also where two have the same reason", () => {
    const tooLarge = { ok: false, words: "Too large." } as const;
    const first = withMade(withChosen(newDraft("damage", NIGHT, TWENTY_TO_ONE), 2, 0), tooLarge);
    expect(first).toMatchObject({ making: 1, leftOut: 1, notTaken: "Too large." });
    const both = withMade(first, tooLarge);
    expect(both).toMatchObject({ making: 0, leftOut: 2, notTaken: `Too large. ${ANOTHER_LEFT_OUT}` });
    // Chosen again, the words begin afresh and the count does not.
    expect(withMade(withChosen(both, 1, 0), tooLarge)).toMatchObject({ leftOut: 3, notTaken: "Too large." });
    expect(withChosen(both, 6, 2)).toMatchObject({ leftOut: 4, notTaken: "One thing can have 6 photographs at most, so 2 were left out." });
  });

  it("is only what differs on one that is being changed, its words taken off included", () => {
    const draft = draftOfItem(CHAIR);
    expect(isTyped(draft)).toBe(false);
    expect(isTyped({ ...draft, words: "" })).toBe(true);
    expect(isTyped({ ...draft, bookingId: null })).toBe(true);
    expect(isTyped({ ...draft, photos: [] })).toBe(true);
  });

  it("is measured against the venue's own version, which goes with the change", () => {
    expect(draftOfItem(CHAIR)).toMatchObject({ itemId: "chair", from: 3, corrects: null, words: "a gilt chair", bookingId: DINNER });
  });

  it("is, once a form has set out, what was typed after that", () => {
    const sent = { ...newDraft("used", NIGHT, TWENTY_TO_ONE), words: "candles" };
    expect(sentAs(sent, sent)).toBeNull();
    const typedOn = sentAs(sent, { ...sent, words: "candles and matches" });
    expect(typedOn?.words).toBe("candles and matches");
    expect(typedOn === null ? null : isTyped(typedOn)).toBe(true);
  });
});

describe("the booking a new thing is put to", () => {
  it("is, of those that have begun, the last to end, and none for the building", () => {
    expect(likeliestRoom(NIGHT.rooms, "damage", TWENTY_TO_ONE)?.bookingId).toBe(DINNER);
    // 17:30: only the drinks have begun.
    expect(likeliestRoom(NIGHT.rooms, "used", Date.parse("2027-06-05T16:30:00.000Z"))?.bookingId).toBe(DRINKS);
    expect(likeliestRoom(NIGHT.rooms, "building", TWENTY_TO_ONE)).toBeNull();
    expect(likeliestRoom([], "used", TWENTY_TO_ONE)).toBeNull();
  });
});

describe("what a form still wants", () => {
  const draft = newDraft("used", NIGHT, TWENTY_TO_ONE);

  it("is its words", () => {
    expect(readDraft({ ...draft, words: " " })).toEqual({ ok: false, field: "words", words: "Write what was used first." });
  });

  it("is a number that can be one, where one was written", () => {
    expect(readDraft({ ...draft, words: "candles", quantity: "0" })).toEqual({ ok: false, field: "quantity", words: "Write a number from 1 to 9999, or leave it empty." });
    expect(readDraft({ ...draft, words: " candles ", quantity: "12" })).toEqual({
      ok: true, thing: { kind: "used", words: "candles", quantity: 12, bookingId: DINNER, spaceId: GRAND_HALL },
    });
    expect(readDraft({ ...draft, words: "candles" })).toMatchObject({ ok: true, thing: { quantity: null } });
  });
});
