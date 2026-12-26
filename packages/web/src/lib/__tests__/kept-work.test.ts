import { afterEach, describe, expect, it } from "vitest";
import { useAuthStore } from "../../stores/auth-store.js";
import { ELAINE, GRAHAM, signIn, workOf } from "../../test/floor-people.js";
import { askToRemove, doneWhen, elsewhereInVenue, isOldEnoughToRemove, isTheirs, keptBy, sentWhen, signedAs, theirWords, whoseWork } from "../kept-work.js";

const NOW = Date.parse("2026-10-24T23:30:00.000Z"); // Half past midnight on the 25th, by the venue's clock.
const VENUE_TIME = "Europe/London";

afterEach(() => { signIn(null); });

describe("whose the work is that waits on a device", () => {
  it("is this person's only when its author is the one signed in", () => {
    signIn(ELAINE);
    expect(isTheirs(workOf(ELAINE))).toBe(true);
    expect(isTheirs(workOf(GRAHAM))).toBe(false);
    expect(isTheirs({})).toBe(false);
    signIn(null);
    expect(isTheirs(workOf(ELAINE))).toBe(false);
    // A row with no author is not nobody's to send while nobody is signed in.
    expect(isTheirs({})).toBe(false);
  });

  it("is told apart for a reader of that venue, and hidden from anybody else", () => {
    expect(whoseWork(workOf(ELAINE), ELAINE.id, false)).toBe("mine");
    expect(whoseWork(workOf(ELAINE), GRAHAM.id, true)).toBe("colleague");
    expect(whoseWork({}, GRAHAM.id, true)).toBe("nobody");
    expect(whoseWork(workOf(ELAINE), GRAHAM.id, false)).toBe("elsewhere");
    expect(whoseWork({}, GRAHAM.id, false)).toBe("elsewhere");
  });

  it("keeps a name and a venue with new work, and never an email", () => {
    signIn(ELAINE);
    expect(signedAs(ELAINE.venueId)).toEqual({ authorUserId: ELAINE.id, authorName: "Elaine", venueId: ELAINE.venueId });
    useAuthStore.setState((state) => ({ user: state.user === null ? null : { ...state.user, name: " " } }));
    const unnamed = signedAs(null);
    expect(unnamed).toEqual({ authorUserId: ELAINE.id });
    expect(keptBy(unnamed ?? {})).toBe("A colleague");
    signIn(null);
    expect(signedAs(ELAINE.venueId)).toBeNull();
  });
});

describe("what is said of it", () => {
  it("gives the time by the venue's clock, with the day when it is not today", () => {
    expect(doneWhen("2026-10-24T23:10:00.000Z", NOW, VENUE_TIME)).toBe("at 00:10");
    expect(doneWhen("2026-10-24T13:02:00.000Z", NOW, VENUE_TIME)).toBe("yesterday at 14:02");
    expect(doneWhen("2026-10-21T13:02:00.000Z", NOW, VENUE_TIME)).toBe("on 21 October at 14:02");
    expect(doneWhen("not a time", NOW, VENUE_TIME)).toBe("at a time this device did not keep");
  });

  it("can be removed by a colleague only after a day", () => {
    expect(isOldEnoughToRemove("2026-10-24T00:00:00.000Z", NOW)).toBe(false);
    expect(isOldEnoughToRemove("2026-10-23T23:00:00.000Z", NOW)).toBe(true);
    expect(isOldEnoughToRemove("not a time", NOW)).toBe(false);
  });

  it("names whose it is, one or several, with or without a name", () => {
    expect(sentWhen(workOf(ELAINE))).toBe("It is sent when Elaine signs in here.");
    expect(sentWhen({ authorUserId: ELAINE.id })).toBe("It is sent when they sign in here.");
    expect(sentWhen(workOf(ELAINE), 2)).toBe("They are sent when Elaine signs in here.");
    expect(askToRemove(workOf(ELAINE), "issue “Lift”")).toBe("Remove Elaine’s issue “Lift” from this device? It was never sent, and it cannot be brought back.");
    expect(askToRemove({}, "issue “Lift”")).toMatch(/^Remove the issue/u);
    expect(askToRemove({ authorUserId: ELAINE.id }, "issue “Lift”")).toMatch(/^Remove a colleague’s issue/u);
    expect(askToRemove("yours", "3 changes", 3)).toBe("Remove your 3 changes from this device? They were never sent, and they cannot be brought back.");
    expect(elsewhereInVenue(1, "events")).toBe("One change for another event’s board waits on this device, and not under your name. Open that event’s board to read it.");
    expect(elsewhereInVenue(3, "sheets")).toBe("3 changes for other sheets wait on this device, and not under your name. Open that sheet to read them.");
    expect(theirWords("It stops at two.")).toBe("“It stops at two.”");
    expect(theirWords("It stops at two")).toBe("“It stops at two”.");
  });
});
