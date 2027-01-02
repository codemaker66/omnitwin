import { PLAN_GUEST_LIMITS, PLAN_GUEST_NO_NEEDS, PLAN_GUEST_NOTICE_VERSION, type PlanGuestCard, type PlanGuestNeeds, type PlanWaitingGuest } from "@omnitwin/types/plan-guests";
import { describe, expect, it } from "vitest";
import type { Heard } from "../../core/protocol/answers.js";
import { guestsInLoad, type CameGuests } from "../../core/protocol/guests-answers.js";
import { guestBy, sameGuests } from "../../core/records/guest-merge.js";
import { guestsMark } from "../../model/protocol/kept-guests.js";
import { NOTED_EVENT } from "../records/a-page.js";
import { all, answer, at, Browser, EWAN, ISLA, kept, LAST_DAY, namesOf, NOBODY, Platform, RORY, TODAY, waits } from "./guests-at-a-page.js";

// Guests' names kept with a plan: the machine and the page that carries it out (contract 7).

const NUTS = { allergy: true, guestAllergens: "nuts" }, EWAN_NEEDS: PlanGuestNeeds = { ...PLAN_GUEST_NO_NEEDS, ...NUTS, child: true };

describe("names that were never kept with the plan", () => {
  it("stay on the device until somebody has read how they are kept and said yes, and then all of them go", () => {
    const platform = new Platform(), anna = new Browser(platform).opens().adds(ISLA, RORY);
    anna.rests().minute().rests();
    expect([platform.heard, platform.kept.revision, anna.owed, anna.names]).toEqual([[], 0, "kept", ["Isla Munro 1", "Rory Baird 2"]]);
    anna.says("keep").rests();
    expect([platform.heard, namesOf(platform.kept.set), platform.kept.revision, anna.owed]).toEqual([["Isla Munro 1, Rory Baird 2"], ["Isla Munro 1", "Rory Baird 2"], 1, "nothing"]);
    expect(anna.look.record).toMatchObject({ record: { base: { revision: 1 }, unanswered: [], yes: PLAN_GUEST_NOTICE_VERSION, removeOn: LAST_DAY } });
  });

  it("wait for a yes here also where the plan has some already, which come in beside them", () => {
    const { platform } = kept(all([RORY])), ben = new Browser(platform, 2).adds(ISLA).opens().rests();
    expect([ben.names, ben.owed, platform.heard]).toEqual([["Isla Munro 1", "Rory Baird 2"], "kept", []]);
    // Somebody else's yes was for what they had written down.
    expect(ben.look.record).toMatchObject({ record: { yes: null, base: { revision: 3 } } });
    ben.says("keep").rests();
    expect(namesOf(platform.kept.set)).toEqual(["Isla Munro 1", "Rory Baird 2"]);
  });

  it("need no second yes at a device that has none of its own: what is typed there then goes with the rest", () => {
    const { platform, at: [anna] } = kept(all([RORY]));
    anna?.adds(ISLA).rests();
    expect([namesOf(platform.kept.set), platform.heard]).toEqual([["Isla Munro 1", "Rory Baird 2"], ["Isla Munro 1, Rory Baird 2"]]);
  });

  it("need a new yes once the words have changed", () => {
    const platform = new Platform();
    platform.kept = { revision: 3, removals: 0, set: all([RORY]), noticeVersion: "2026-01-01", saves: [] };
    const anna = new Browser(platform).opens().adds(ISLA).rests();
    expect([anna.owed, platform.heard]).toEqual(["kept", []]);
  });

  it("are not offered anything while keeping them is closed, and nothing is sent", () => {
    const platform = new Platform();
    platform.of = { ...platform.of, isOpen: false };
    const anna = new Browser(platform).opens().adds(ISLA).says("keep").rests().minute().rests();
    expect([anna.guests.state.may, platform.heard, anna.names, anna.look.record]).toEqual(["closed", [], ["Isla Munro 1"], { kind: "none" }]);
    // It is opened while they are at the plan: the next minute's question says so.
    platform.of = { ...platform.of, isOpen: true };
    anna.minute().rests();
    expect([anna.guests.state.may, platform.heard, anna.owed]).toEqual(["names", ["read"], "kept"]);
  });
});

describe("a change of the guests", () => {
  it("goes a moment after the last, and not much later than the first", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY]));
    anna.adds(ISLA).passes(1_400).adds(at(3, "Morag Kerr")).passes(1_400);
    expect(anna.asks).toBeNull();
    anna.passes(100);
    expect(anna.asks?.save?.cards).toHaveLength(3);
    anna.rests();
    for (let n = 0; n < 5; n += 1) anna.adds(at(4, `Hamish ${String(n)}`)).passes(1_000);
    expect(anna.asks?.save?.cards).toHaveLength(4);
    anna.rests();
    expect([platform.heard.length, namesOf(platform.kept.set).filter((name) => name.startsWith("Hamish"))]).toEqual([2, ["Hamish 4 4"]]);
  });

  it("goes at once where the page is being put away, for it may be asleep a moment later; but no sooner than a platform that did not answer is asked again", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY]));
    anna.place.isHidden = true;
    anna.adds(ISLA);
    expect(anna.asks?.save?.cards.length).toBe(2);
    anna.answered("is lost").adds(at(3, "Morag Kerr"));
    expect([anna.asks, platform.heard]).toEqual([null, []]);
    anna.rests();
    expect(namesOf(platform.kept.set)).toEqual(["Isla Munro 1", "Morag Kerr 3", "Rory Baird 2"]);
  });

  it("waits for the plan: no guest is sent to a seat that the platform has not got", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY]));
    anna.place.isSaved = false;
    anna.adds(ISLA).rests();
    expect(platform.heard).toEqual([]);
    Object.assign(anna.place, { isSaved: true, revision: 8 });
    platform.planRevision = 8;
    anna.says("stands").rests();
    expect(namesOf(platform.kept.set)).toEqual(["Isla Munro 1", "Rory Baird 2"]);
  });

  it("is not sent by a tab that does not send, nor without a connection", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY]));
    anna.place.online = false;
    anna.adds(ISLA).rests();
    anna.place.online = true;
    anna.place.sends = false;
    anna.says("looked").rests();
    expect(platform.heard).toEqual([]);
    anna.place.sends = true;
    expect(namesOf((anna.says("stands").rests(), platform.kept.set))).toEqual(["Isla Munro 1", "Rory Baird 2"]);
  });

  it("that the platform does not take is tried again only after another, and says so", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY]));
    anna.adds(ISLA).passes(1_500).answered(answer(422, { error: "No.", code: "GUESTS_INVALID" })).rests().minute().rests();
    expect([anna.guests.state.stop, platform.heard, anna.look.record]).toMatchObject([{ why: "refused" }, [], { record: { unanswered: [] } }]);
    anna.adds(at(3, "Morag Kerr")).rests();
    expect([anna.guests.state.stop, namesOf(platform.kept.set).length]).toEqual([null, 3]);
  });
});

describe("two people who write guests down", () => {
  it("lose nobody: the seat is whoever's was saved first, and the other waits for one and is named", () => {
    const { platform, at: [anna = null as never, ben = null as never] } = kept(all([RORY]), 2);
    anna.adds(ISLA);
    ben.adds(EWAN);
    anna.rests();
    ben.rests();
    expect(namesOf(platform.kept.set)).toEqual(["Ewan Reid waits", "Isla Munro 1", "Rory Baird 2"]);
    expect([ben.names, ben.owed]).toEqual([namesOf(platform.kept.set), "nothing"]);
    const [waiting] = platform.kept.set.waiting;
    expect(ben.guests.state.moved).toEqual([{ tableId: ISLA.tableId, seatId: ISLA.seatId, waiting: waiting?.id }]);
    // The other hears of it with the next question, and is asked nothing.
    expect(anna.minute().rests().names).toEqual(ben.names);
    // The line is about somebody who waits. Once they have a seat there is nothing more to say.
    ben.writes((here) => all([...here.cards, at(5, "Ewan Reid")]));
    expect(ben.guests.state.moved).toEqual([]);
  });

  it("keep whoever one of them was changing while the other took them out, and that one is told who it is, until they are taken out once more", () => {
    const { platform, at: [anna = null as never, ben = null as never] } = kept(all([ISLA, RORY]), 2);
    ben.adds(at(2, "Rory Baird", NUTS)).rests();
    anna.removes("Rory Baird").removes("Isla Munro").rests();
    expect([anna.names, namesOf(platform.kept.set)]).toEqual([["Rory Baird 2"], ["Rory Baird 2"]]);
    expect(anna.guests.state.stayed.map((key) => guestBy(anna.here, key))).toEqual(["Rory Baird"]);
    anna.removes("Rory Baird").rests();
    expect([platform.kept.set, anna.guests.state.stayed]).toEqual([NOBODY, []]);
  });

  it("have everybody once where both had typed the same list before either knew of the other's, and what one wrote of a guest stands with them", () => {
    const platform = new Platform(), anna = new Browser(platform, 1).opens(), ben = new Browser(platform, 2).opens();
    anna.writes(() => all([ISLA, RORY, at(3, "Morag")], [{ ...waits(1, "Ewan Reid"), guestParty: "The Reids" }, waits(2, "Flora Reid")])).says("keep").rests();
    ben.writes(() => all([at(4, "isla  munro"), at(2, "Rory Baird", NUTS), at(5, "Morag")], [waits(11, "Ewan Reid"), waits(12, "Greer Reid")])).says("keep").rests();
    // A first name alone may well be two people's, and so they stay two.
    expect(namesOf(platform.kept.set)).toEqual(["Ewan Reid waits", "Flora Reid waits", "Greer Reid waits", "Isla Munro 1", "Morag 3", "Morag 5", "Rory Baird 2"]);
    expect(platform.kept.set.cards.find(({ guestName }) => guestName === "Rory Baird")?.guestNeeds).toMatchObject(NUTS);
    expect(platform.kept.set.waiting.find(({ guestName }) => guestName === "Ewan Reid")?.guestParty).toBe("The Reids");
    expect([ben.names, anna.minute().rests().names]).toEqual([namesOf(platform.kept.set), namesOf(platform.kept.set)]);
  });

  it("keep two of one full name who were known already as the two they are", () => {
    const { platform, at: [anna = null as never, ben = null as never] } = kept(all([RORY]), 2);
    anna.adds(at(3, "Isla Munro")).rests();
    ben.adds(at(4, "Isla Munro")).rests();
    expect(namesOf(platform.kept.set)).toEqual(["Isla Munro 3", "Isla Munro 4", "Rory Baird 2"]);
  });

  it("keep what each has taken out, and what each has added", () => {
    const { platform, at: [anna = null as never, ben = null as never] } = kept(all([ISLA, RORY]), 2);
    anna.removes("Isla Munro").rests();
    ben.adds(at(3, "Morag Kerr")).rests();
    expect(namesOf(platform.kept.set)).toEqual(["Morag Kerr 3", "Rory Baird 2"]);
    expect(anna.minute().rests().names).toEqual(ben.names);
  });

  it("wait for nothing where one was quicker: the other reads at once whom they had saved, and goes on from there", () => {
    const { platform, at: [anna = null as never, ben = null as never] } = kept(all([RORY]), 2);
    ben.adds(ISLA).rests();
    anna.adds(at(3, "Morag Kerr")).passes(1_500).answered().passes(0);
    expect(anna.asks).toMatchObject({ save: null });
    anna.rests();
    expect(namesOf(platform.kept.set)).toEqual(["Isla Munro 1", "Morag Kerr 3", "Rory Baird 2"]);
  });

  it("keep the line on whoever lost their seat when somebody else is taken away for good", () => {
    const { platform, at: [anna = null as never, ben = null as never] } = kept(all([RORY]), 2);
    ben.adds(ISLA).rests();
    anna.adds(EWAN).rests();
    expect(anna.guests.state.moved).toMatchObject([{ seatId: ISLA.seatId }]);
    platform.erases("Rory Baird");
    anna.minute().rests();
    expect([anna.names, anna.guests.state.moved]).toMatchObject([["Ewan Reid waits", "Isla Munro 1"], [{ seatId: ISLA.seatId }]]);
  });

  it("are told nothing where together they have more than a plan keeps, but that it is so, and nothing is sent", () => {
    const many = (from: number, count: number): PlanWaitingGuest[] => Array.from({ length: count }, (_, n) => waits(from + n, `Guest ${String(from + n)}`));
    const { platform, at: [anna = null as never, ben = null as never] } = kept(all([], many(1, 400)), 2);
    anna.writes((here) => all(here.cards, [...here.waiting, ...many(1_001, 150)])).rests();
    ben.writes((here) => all(here.cards, [...here.waiting, ...many(2_001, 150)])).rests();
    expect(PLAN_GUEST_LIMITS.waiting).toBe(600);
    expect([ben.guests.state.stop, ben.here.waiting.length, platform.kept.set.waiting.length]).toEqual([{ why: "too-many" }, 550, 550]);
    ben.writes((here) => all(here.cards, here.waiting.slice(0, 450))).rests();
    expect([ben.guests.state.stop, ben.owed, platform.kept.set.waiting.length]).toEqual([null, "nothing", 600]);
  });
});

describe("a save that nobody answered", () => {
  it("and that was made: whoever was taken out here since does not come back", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY]));
    anna.adds(ISLA).passes(1_500).answered("answer is lost").removes("Isla Munro").rests();
    expect([namesOf(platform.kept.set), anna.names, anna.owed]).toEqual([["Rory Baird 2"], ["Rory Baird 2"], "nothing"]);
    expect(platform.heard).toEqual(["Isla Munro 1, Rory Baird 2", "read", "Rory Baird 2"]);
  });

  it("and that was not made is made after all", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY]));
    anna.adds(ISLA).passes(1_500).answered("is lost").rests();
    expect([namesOf(platform.kept.set), platform.heard, anna.look.record]).toMatchObject([["Isla Munro 1", "Rory Baird 2"], ["read", "Isla Munro 1, Rory Baird 2"], { record: { unanswered: [], base: { revision: 4 } } }]);
  });

  it("and that was not made, where somebody else has saved in its place, is not taken for theirs: whoever was in it goes after all", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY])), ben = new Browser(platform, 2).opens();
    anna.adds(ISLA).passes(1_500).answered("is lost");
    ben.adds(at(3, "Morag Kerr")).rests();
    anna.rests();
    const everybody = ["Isla Munro 1", "Morag Kerr 3", "Rory Baird 2"];
    expect([namesOf(platform.kept.set), anna.names, anna.owed]).toEqual([everybody, everybody, "nothing"]);
  });

  it("is asked after less and less often while nobody answers, and at once when they look at the page again", () => {
    const { at: [anna = null as never] } = kept(all([RORY]));
    anna.adds(ISLA).passes(1_500).answered("is lost");
    const waited: number[] = [];
    for (let n = 0; n < 7; n += 1) {
      const from = anna.page.passed;
      while (anna.asks === null) anna.passes(1_000);
      waited.push((anna.page.passed - from) / 1_000);
      anna.answered("is lost");
    }
    expect(waited).toEqual([1, 2, 5, 15, 30, 60, 60]);
    // Another name is no reason to ask sooner.
    expect(anna.adds(at(3, "Morag Kerr")).passes(2_000).asks).toBeNull();
    expect(anna.says("looked").asks).not.toBeNull();
  });

  it("is asked after less and less often also where only the guests' own saves are answered by nobody, and everything else is", () => {
    for (const how of ["is lost", answer(502, null)] as const) {
      const { at: [anna = null as never] } = kept(all([RORY])), went: number[] = [];
      anna.adds(ISLA).passes(1_500);
      const from = anna.page.passed;
      while (anna.page.passed - from < 300_000) {
        if (anna.asks === null) anna.passes(250);
        else if (anna.asks.save === null) anna.answered();
        else {
          went.push(Math.round((anna.page.passed - from) / 1_000));
          anna.answered(how);
        }
      }
      expect(went).toEqual([0, 1, 3, 8, 23, 53, 113, 173, 233, 293]);
      expect(anna.says("looked").asks).not.toBeNull();
      // Once it is through, the next fault is as new as the first.
      anna.rests().adds(at(3, "Morag Kerr")).passes(1_500).answered(how).passes(1_000);
      expect(anna.owed === "goes" && anna.asks !== null).toBe(true);
    }
  });

  it("counts from the first again once a save is through, also where nobody has looked at the page again", () => {
    const { at: [anna = null as never] } = kept(all([RORY])), fails = answer(502, null), isOwed = (): boolean => anna.owed === "goes";
    anna.adds(ISLA).passes(1_500);
    for (let lost = 0; lost < 5;) {
      if (anna.asks === null) anna.passes(250);
      else if (anna.asks.save === null) anna.answered();
      else {
        anna.answered(fails);
        lost += 1;
      }
    }
    while (isOwed()) anna.passes(1_000).rests();
    anna.adds(at(3, "Morag Kerr")).passes(1_500);
    expect(anna.asks?.save).not.toBeNull();
    anna.answered(fails).passes(1_000);
    expect(isOwed() && anna.asks !== null).toBe(true);
  });

  it("is known by a page that opens later, which takes no guest for new who was sent then", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY]));
    anna.adds(ISLA).passes(1_500).answered("answer is lost");
    anna.store.end();
    const later = new Browser(platform, 2, anna.device);
    later.removes("Isla Munro").opens().rests();
    expect([namesOf(platform.kept.set), later.names]).toEqual([["Rory Baird 2"], ["Rory Baird 2"]]);
  });

  it("because the browser had put the page aside is asked about when the page is shown again, and not waited for; a page that is only looked at again goes on waiting", () => {
    const { platform, at: [anna] } = kept(all([ISLA]));
    anna?.adds(RORY).passes(1_500);
    expect([anna?.asks?.save !== null, platform.kept.revision]).toEqual([true, 3]);
    anna?.says("looked").minute();
    expect(anna?.asks?.save === null).toBe(false);
    anna?.isRestored();
    expect([anna?.asks?.save, anna?.look.record]).toMatchObject([null, { record: { unanswered: [{ expectedRevision: 3 }] } }]);
    anna?.rests();
    expect([namesOf(platform.kept.set), platform.kept.revision, anna?.owed]).toEqual([["Isla Munro 1", "Rory Baird 2"], 4, "nothing"]);
  });

  it("is not judged by what was read while it was on its way", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY]));
    anna.adds(ISLA).passes(1_500).opens().answered("answer is lost");
    anna.store.remove("cards");
    anna.rests();
    expect([anna.names, namesOf(platform.kept.set)]).toEqual([["Isla Munro 1", "Rory Baird 2"], anna.names]);
  });

  it("is asked about afresh, whatever was read while it was on its way", () => {
    const { at: [anna = null as never] } = kept(all([RORY]));
    anna.adds(ISLA).passes(1_500).opens().answered("answer is lost").passes(1_000);
    expect(anna.asks).toMatchObject({ save: null });
  });

  it("is not given up within the minute, though the platform is without it still: it may be on its way", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY]));
    anna.adds(ISLA).passes(1_500).answered("is late");
    anna.guests.hears({ type: "marked", mark: guestsMark(platform.kept, platform.of) });
    anna.removes("Isla Munro");
    platform.arrives();
    anna.rests();
    expect([anna.names, namesOf(platform.kept.set)]).toEqual([["Rory Baird 2"], ["Rory Baird 2"]]);
  });

  it("is not answered by what answers an earlier question", () => {
    const { at: [anna = null as never] } = kept(all([RORY]));
    anna.adds(ISLA).passes(1_500);
    const { asks } = anna;
    anna.guests.hears({ type: "answered", request: (asks?.request ?? 0) - 1, answer: answer(200, { data: { revision: 9, removeOn: null, savedAt: null } }) });
    expect([anna.guests.state.ask, anna.look.record]).toMatchObject([{ request: asks?.request }, { record: { base: { revision: 3 } } }]);
    anna.answered();
    expect(anna.look.record).toMatchObject({ record: { base: { revision: 4 }, unanswered: [] } });
  });

  it("and that arrives late: whoever was taken out here meanwhile stays out", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY]));
    anna.adds(ISLA).passes(1_500).answered("is late").rests().removes("Isla Munro").rests();
    platform.arrives();
    anna.minute().rests();
    expect([namesOf(platform.kept.set), anna.names, anna.owed]).toEqual([["Rory Baird 2"], ["Rory Baird 2"], "nothing"]);
  });

  it("nor does a refusal of the same sent once more say that the first was not made", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY]));
    anna.adds(ISLA).passes(1_500).answered("is late").passes(5_000).answered().passes(1_500);
    platform.arrives();
    anna.removes("Isla Munro").rests();
    expect([platform.heard.slice(0, 3), namesOf(platform.kept.set), anna.names]).toEqual([["read", "Isla Munro 1, Rory Baird 2", "Isla Munro 1, Rory Baird 2"], ["Rory Baird 2"], ["Rory Baird 2"]]);
  });

  it("keeps its number when the same is sent once more, and another set has another", () => {
    const { at: [anna = null as never] } = kept(all([RORY]));
    const sent = (): string | undefined => anna.asks?.save?.saveId;
    anna.adds(ISLA).passes(1_500);
    const first = sent();
    anna.answered("is lost").passes(1_000).answered();
    expect([first === undefined, sent()]).toEqual([false, first]);
    anna.answered("is lost").adds(at(3, "Morag Kerr")).passes(2_000).answered();
    expect([sent() === undefined, sent() === first]).toEqual([false, false]);
  });

  it("costs nobody a name that only this device has, whoever the platform took away in the meantime", () => {
    for (const fate of ["answer is lost", "is lost"] as const) {
      const { platform, at: [anna = null as never] } = kept(all([ISLA, RORY]));
      anna.adds(at(3, "Morag Kerr")).passes(1_500).answered(fate);
      platform.erases("Isla Munro");
      anna.rests();
      expect([fate, anna.names, namesOf(platform.kept.set), anna.look.record]).toMatchObject([fate, ["Morag Kerr 3", "Rory Baird 2"], ["Morag Kerr 3", "Rory Baird 2"], { record: { unanswered: [] } }]);
    }
  });

  it("is known among those of others: whoever was saved there since keeps what they wrote, and who was taken out here stays out", () => {
    const { platform, at: [anna = null as never, ben = null as never] } = kept(all([RORY]), 2);
    anna.adds(ISLA).passes(1_500).answered("answer is lost").removes("Isla Munro");
    ben.minute().rests().adds(at(3, "Morag Kerr")).rests();
    anna.rests();
    expect([anna.names, namesOf(platform.kept.set)]).toEqual([["Morag Kerr 3", "Rory Baird 2"], ["Morag Kerr 3", "Rory Baird 2"]]);
  });

  it("that is further back than the platform names is taken for one that was not made, and nobody is lost by it", () => {
    const { platform, at: [anna = null as never, ben = null as never] } = kept(all([RORY]), 2);
    anna.adds(ISLA).passes(1_500).answered("answer is lost").removes("Isla Munro").adds(at(3, "Morag Kerr"));
    ben.minute().rests();
    for (let n = 0; n < PLAN_GUEST_LIMITS.saves; n += 1) ben.adds(at(4, `Hamish ${String(n)}`)).rests();
    expect(platform.kept.saves).toHaveLength(PLAN_GUEST_LIMITS.saves);
    anna.rests();
    // Nobody can say any more whether Isla was taken out here after she was there, or was written down by somebody else.
    expect([anna.names, namesOf(platform.kept.set)]).toEqual([["Hamish 19 4", "Isla Munro 1", "Morag Kerr 3", "Rory Baird 2"], anna.names]);
  });

  it("is given up as never made once the platform has been without it for a minute", () => {
    const { at: [anna = null as never] } = kept(all([RORY]));
    anna.adds(ISLA).passes(1_500).answered("is lost");
    anna.removes("Isla Munro").rests();
    expect(anna.look.record).toMatchObject({ record: { unanswered: [{ expectedRevision: 3 }] } });
    anna.minute().rests().minute();
    expect(anna.look.record).toMatchObject({ record: { unanswered: [], base: { revision: 3 } } });
  });
});

describe("names that the platform has taken away", () => {
  it("go from every device first, also where they were typed again, and only then is anything sent", () => {
    const { platform, at: [anna = null as never, ben = null as never] } = kept(all([ISLA, RORY]), 2);
    platform.erases("Isla Munro");
    anna.adds(at(3, "isla  munro"), at(4, "Morag Kerr")).rests();
    expect([namesOf(platform.kept.set), anna.names, anna.guests.state.gone]).toEqual([["Morag Kerr 4", "Rory Baird 2"], ["Morag Kerr 4", "Rory Baird 2"], 1]);
    expect(ben.minute().rests().names).toEqual(anna.names);
  });

  it("go also when they were in a save that may have been made", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY]));
    anna.adds(ISLA).passes(1_500).answered("answer is lost");
    platform.erases("Isla Munro");
    anna.rests();
    expect([namesOf(platform.kept.set), anna.names]).toEqual([["Rory Baird 2"], ["Rory Baird 2"]]);
  });

  it("go from the cards of others too, also where more was written there meanwhile, and the rest of it stays", () => {
    const told = (foods: string): PlanGuestCard => at(2, "Rory Baird", { allergy: true, guestAllergens: foods });
    const family: PlanWaitingGuest = { ...waits(1, "Ewan Reid"), guestParty: "Isla Munro and family" };
    const { platform, at: [anna = null as never] } = kept(all([ISLA, told("nuts, says Isla Munro")], [family]));
    anna.adds(told("nuts, says Isla Munro, and eggs"), at(4, "Morag Kerr", { allergy: true, guestAllergens: "milk (Isla Munro)" }));
    platform.erases("Isla Munro");
    anna.rests();
    expect(JSON.stringify([platform.kept.set, anna.here])).not.toContain("Isla");
    expect(platform.kept.set.cards.map(({ guestNeeds }) => guestNeeds.guestAllergens)).toEqual(["nuts, says Erased, and eggs", "milk (Erased)"]);
    expect([anna.owed, anna.here.waiting]).toEqual(["nothing", [{ ...family, guestParty: "" }]]);
  });

  it("all go on their day, and only whoever the platform never had stays for their writer", () => {
    const { platform, at: [anna = null as never] } = kept(all([ISLA, RORY]));
    anna.place.online = false;
    anna.adds(at(3, "Morag Kerr")).rests();
    platform.now = `${LAST_DAY}T09:00:00.000Z`;
    platform.of = { ...platform.of, today: LAST_DAY };
    anna.place.online = true;
    anna.opens().rests().minute().rests();
    expect([anna.names, anna.look.record, anna.guests.state.stop]).toEqual([["Morag Kerr 3"], { kind: "none" }, { why: "day-passed", eventDay: null, removeOn: LAST_DAY, revision: 7 }]);
    expect([anna.guests.state.gone, platform.heard]).toEqual([1, []]);
  });
});

describe("the day on which they go", () => {
  it("has come when the platform says so, by the calendar of the venue and not by this device's", () => {
    const { platform, at: [anna = null as never] } = kept(all([ISLA]));
    // At the venue it is past midnight, and in the time that the platform's clock is told in it is not.
    platform.now = "2027-03-13T23:30:00.000Z";
    platform.of = { ...platform.of, today: LAST_DAY, event: { day: "2027-02-12", inDiary: true } };
    anna.opens().rests();
    expect([anna.names, anna.guests.state.stop]).toMatchObject([[], { why: "day-passed", eventDay: "2027-02-12", removeOn: LAST_DAY }]);
  });

  it("that a save learns of is read once more: whoever the plan had goes from here too, and who was never there stays", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY]));
    platform.of = { ...platform.of, removeOn: TODAY };
    anna.adds(ISLA).rests();
    expect([anna.names, anna.look.record, anna.guests.state.stop?.why, platform.heard]).toEqual([["Isla Munro 1"], { kind: "none" }, "day-passed", ["Isla Munro 1, Rory Baird 2", "read"]]);
  });
});

describe("the day of the event, said for the guests alone", () => {
  it("goes after what is on its way, and is given up where another tab saves by then: it was not saved, and does not go later", () => {
    for (const how of ["is lost", "arrives"] as const) {
      const { platform, at: [anna = null as never] } = kept(all([RORY]));
      anna.adds(ISLA).passes(3_000);
      expect(anna.asks?.save).toBeTruthy();
      anna.guests.hears({ type: "say-day", day: "2027-09-10" });
      expect([anna.guests.state.said, anna.asks?.day]).toEqual([{ day: "2027-09-10", is: "goes" }, undefined]);
      anna.place.sends = false;
      anna.answered(how);
      expect([how, anna.guests.state.said]).toEqual([how, { day: "2027-09-10", is: "refused" }]);
      anna.place.sends = true;
      const before = platform.heard.length;
      anna.says("looked");
      expect([how, anna.asks?.day, before]).toEqual([how, undefined, platform.heard.length]);
    }
  });

  it("is given up as soon as the page hears that it is not the one that saves, and waits for nothing then", () => {
    const { at: [anna = null as never] } = kept(all([RORY]));
    anna.adds(ISLA).passes(3_000);
    anna.guests.hears({ type: "say-day", day: "2027-09-10" });
    anna.place.sends = false;
    anna.says("looked");
    expect(anna.guests.state.said).toEqual({ day: "2027-09-10", is: "refused" });
  });
});

describe("what becomes of the day", () => {
  const DAY = "2027-09-10", UNTIL = "2027-10-10";
  const gives = (day = DAY): Browser => {
    const { at: [anna = null as never] } = kept(all([RORY]));
    anna.guests.hears({ type: "say-day", day });
    expect(anna.asks?.day).toBe(day);
    return anna;
  };
  const saved = (day = DAY, removeOn = UNTIL): Heard => answer(200, { data: { event: { day, inDiary: false }, removeOn } });
  const until = ({ look: { record } }: Browser): string | null => (record.kind === "record" ? record.record.removeOn : null);

  it("is never called saved where it was refused, whoever refused it and why", () => {
    const refusals = [[401, "SIGN_IN_ENDED", 2], [401, "", 2], [403, "FORBIDDEN", 2], [403, "PLAN_NOT_YOURS", 1], [404, "PLAN_NOT_FOUND", 1], [403, "GUESTS_NOT_YOURS", 1], [409, "GUESTS_CONFLICT", 1], [409, "RETRY", 1], [422, "GUESTS_INVALID", 1], [429, "RATE_LIMITED", 1]] as const;
    for (const [status, code, goes] of refusals) {
      const anna = gives(), no = answer(status, { error: "No.", code });
      let went = 0;
      for (; anna.asks?.day !== undefined && went < 5; went += 1) anna.answered(no);
      expect([status, code, went, anna.guests.state.said, until(anna)]).toEqual([status, code, goes, { day: DAY, is: "refused" }, LAST_DAY]);
    }
  });

  it("is not undone by what was read of the plan before it, whoever saves by then, and the plan is read once for it and not without end", () => {
    const before = { removeOn: LAST_DAY, event: { day: "2027-02-12", inDiary: false } }, after = { removeOn: UNTIL, event: { day: DAY, inDiary: false } };
    for (const how of ["this page saves", "another tab saves", "the browser had put the page aside"] as const) {
      const { platform, at: [anna = null as never] } = kept(all([RORY]));
      anna.guests.hears({ type: "say-day", day: DAY });
      if (how === "another tab saves") anna.place.sends = false;
      if (how === "the browser had put the page aside") anna.isRestored();
      else anna.answered(saved());
      anna.opens(before);
      expect([how, anna.guests.state.said]).toEqual([how, { day: DAY, is: how === "the browser had put the page aside" ? "unheard" : "taken" }]);
      platform.of = { ...platform.of, ...after };
      anna.place.sends = true;
      if (how !== "this page saves") anna.says("looked");
      // Its first reading is lost, and the older one has nothing to say meanwhile.
      anna.answered("is lost").rests();
      expect([how, anna.guests.state.said, anna.guests.state.event?.day, until(anna), platform.heard]).toEqual([how, { day: DAY, is: "taken" }, DAY, UNTIL, ["read"]]);
    }
  });

  it("nor where nobody can say whether it was saved", () => {
    for (const heard of [answer(500, {}), answer(200, { data: {} }), answer(503, { error: "No.", code: "SIGN_IN_UNAVAILABLE" })]) {
      expect(gives().answered(heard).guests.state.said).toEqual({ day: DAY, is: "unheard" });
    }
  });

  it("what came of the plan while it was on its way is older: it is not laid down over the new day, and the plan is read once more", () => {
    const anna = gives().opens();
    anna.answered(saved());
    expect([anna.guests.state.said?.is, until(anna), anna.asks?.save, anna.asks?.day]).toEqual(["taken", UNTIL, null, undefined]);
  });

  it("goes also where nothing else of the guests can", () => {
    const { at: [anna = null as never] } = kept(all([RORY]));
    anna.device.room = 0;
    anna.opens({ removeOn: UNTIL }).rests();
    expect(anna.guests.state.stop?.why).toBe("no-room");
    anna.guests.hears({ type: "say-day", day: DAY });
    expect(anna.asks?.day).toBe(DAY);
  });

  it("goes while the guests wait for a later moment, and they go on waiting for it", () => {
    const { at: [anna = null as never] } = kept(all([RORY]));
    anna.adds(ISLA).passes(3_000);
    anna.answered(answer(429, { error: "No.", code: "RATE_LIMITED" }));
    const till = anna.guests.state.waitsTill;
    expect([anna.asks, till === null]).toEqual([null, false]);
    anna.guests.hears({ type: "say-day", day: DAY });
    anna.answered(saved());
    expect([anna.guests.state.said?.is, anna.asks, anna.guests.state.waitsTill]).toEqual(["taken", null, till]);
  });

  it("waits behind a save, and goes at once whatever becomes of that one", () => {
    const refusals = [answer(403, { error: "No.", code: "GUESTS_NOT_OPEN" }), answer(429, { error: "No.", code: "RATE_LIMITED" }), answer(422, { error: "No.", code: "GUESTS_INVALID" }), answer(500, {})];
    for (const [n, no] of refusals.entries()) for (const isAgain of [false, true]) {
      const { at: [anna = null as never] } = kept(all([RORY]));
      anna.adds(ISLA).passes(3_000);
      if (isAgain) {
        anna.answered("is lost").passes(120_000);
        // What the plan has was read in between, and she is not among them.
        for (let turns = 0; turns < 5 && anna.asks?.save === null; turns += 1) anna.answered().passes(120_000);
      }
      expect([n, isAgain, anna.asks?.save?.cards.length]).toEqual([n, isAgain, 2]);
      anna.guests.hears({ type: "say-day", day: DAY });
      anna.answered(no);
      expect([n, isAgain, anna.guests.state.said, anna.asks?.day]).toEqual([n, isAgain, { day: DAY, is: "goes" }, DAY]);
      anna.answered(saved());
      expect([n, isAgain, anna.guests.state.said?.is]).toEqual([n, isAgain, "taken"]);
    }
  });

  it("is said as it was heard where another tab saves by then, and what stands on the device is that tab's to write", () => {
    for (const [heard, is] of [[saved(), "taken"], [answer(409, { error: "No.", code: "GUESTS_DAY_PASSED", details: { eventDay: DAY, removeOn: UNTIL } }), "over"], [answer(429, { error: "No.", code: "RATE_LIMITED" }), "refused"], [answer(500, {}), "unheard"]] as const) {
      const anna = gives();
      anna.place.sends = false;
      anna.answered(heard);
      expect([is, anna.guests.state.said?.is, until(anna), anna.asks]).toEqual([is, is, LAST_DAY, null]);
      // Once it saves again it reads what the platform has.
      anna.place.sends = true;
      anna.says("looked");
      expect([is, anna.asks?.save, anna.asks?.day]).toEqual([is, null, undefined]);
    }
  });
});

describe("somebody who is not given the plan any more", () => {
  it("has nobody of it on their device, and whoever was never sent stays, as where they are told of taken seats alone", () => {
    const { platform, at: [anna = null as never] } = kept(all([ISLA]));
    anna.place.online = false;
    anna.adds(RORY).rests();
    Object.assign(anna.place, { online: true, sends: false });
    anna.says("shut-out").rests();
    expect([anna.names, anna.look.record, anna.guests.state.gone, anna.guests.state.may, platform.heard]).toEqual([["Rory Baird 2"], { kind: "none" }, 1, "unknown", []]);
    // They are given it once more: what the plan has comes with it.
    anna.place.sends = true;
    expect(anna.opens().rests().names).toEqual(["Isla Munro 1", "Rory Baird 2"]);
  });
});

describe("what somebody may see", () => {
  it("is which seats are taken, for a hallkeeper, and nothing is written down here or sent", () => {
    const { platform } = kept(all([ISLA, RORY]));
    platform.of = { ...platform.of, shows: "seats" };
    const hamish = new Browser(platform, 2).opens().rests();
    expect([hamish.guests.state.may, hamish.guests.state.taken.length, hamish.names, hamish.look.record, platform.heard]).toEqual(["seats", 2, [], { kind: "none" }, []]);
  });

  it("is no longer the names once the platform says so: they go from this device, and whoever was never sent stays", () => {
    const { platform, at: [anna = null as never] } = kept(all([ISLA]));
    anna.place.online = false;
    anna.adds(RORY).rests();
    anna.place.online = true;
    platform.of = { ...platform.of, shows: "seats" };
    anna.opens().rests();
    expect([anna.names, anna.look.record, platform.heard]).toEqual([["Rory Baird 2"], { kind: "none" }, []]);
  });
});

describe("everybody taken away by one press", () => {
  it("goes at once, needs nobody's yes, and cannot be undone by this page", () => {
    const { platform, at: [anna = null as never] } = kept(all([ISLA, RORY]));
    anna.says("remove-all");
    expect([anna.names, anna.asks?.save, anna.guests.state.gone]).toMatchObject([[], { cards: [], waiting: [], noticeVersion: "" }, 1]);
    anna.rests();
    expect([platform.kept.set, platform.kept.revision, anna.owed]).toEqual([NOBODY, 4, "nothing"]);
  });

  it("takes the yes back with it: whoever is written down afterwards stays here until somebody says yes again, also before the platform has heard of it", () => {
    const { platform, at: [anna = null as never] } = kept(all([ISLA, RORY]));
    anna.place.online = false;
    anna.says("remove-all").adds(at(3, "Morag Kerr")).rests();
    expect([anna.names, anna.owed, platform.heard]).toEqual([["Morag Kerr 3"], "goes", []]);
    anna.place.online = true;
    anna.says("looked").rests();
    expect([platform.kept.set, anna.names, anna.owed, platform.heard]).toEqual([NOBODY, ["Morag Kerr 3"], "kept", ["nobody"]]);
    anna.opens().minute().rests();
    expect([anna.owed, platform.kept.set]).toEqual(["kept", NOBODY]);
    anna.says("keep").rests();
    expect([anna.owed, namesOf(platform.kept.set)]).toEqual(["nothing", ["Morag Kerr 3"]]);
  });

  it("takes whoever the plan had out of it also where another name, or the same with other needs, is written down at their seat before it has gone", () => {
    const { platform, at: [anna = null as never] } = kept(all([ISLA, RORY]));
    anna.place.online = false;
    anna.says("remove-all").adds(EWAN, at(2, "Rory Baird", NUTS)).rests();
    expect(platform.heard).toEqual([]);
    anna.place.online = true;
    anna.says("looked").rests();
    expect([namesOf(platform.kept.set), anna.names, anna.owed]).toEqual([[], ["Ewan Reid 1", "Rory Baird 2"], "kept"]);
  });

  it("and with a save on its way, that one is not taken for the last word", () => {
    const { platform, at: [anna = null as never] } = kept(all([ISLA]));
    anna.adds(RORY).passes(1_500).says("remove-all").adds(at(3, "Morag Kerr"));
    expect(anna.asks?.save?.cards.length).toBe(2);
    anna.rests();
    expect([platform.kept.set, anna.names, anna.owed]).toEqual([NOBODY, ["Morag Kerr 3"], "kept"]);
  });

  it("leaves with the plan whom somebody else has written down meanwhile, and nobody else", () => {
    const { platform, at: [anna = null as never, ben = null as never] } = kept(all([ISLA]), 2);
    anna.place.online = false;
    anna.says("remove-all").adds(at(3, "Morag Kerr"));
    ben.adds(RORY).rests();
    anna.place.online = true;
    anna.says("looked").rests();
    expect([namesOf(platform.kept.set), anna.names, anna.owed]).toEqual([["Rory Baird 2"], ["Morag Kerr 3", "Rory Baird 2"], "kept"]);
    ben.minute().rests();
    expect(ben.names).toEqual(["Rory Baird 2"]);
  });

  it("ends the yes of every other device that has nobody more than the plan had", () => {
    const { platform, at: [anna = null as never, ben = null as never] } = kept(all([ISLA]), 2);
    anna.says("remove-all").rests();
    ben.minute().rests();
    ben.adds(RORY).rests();
    expect([ben.names, ben.owed, platform.kept.set]).toEqual([["Rory Baird 2"], "kept", NOBODY]);
  });

  it("is for good: nobody of them comes back from a device that was away meanwhile, whatever was written of one there, and it is told that some went", () => {
    const { platform, at: [anna = null as never, ben = null as never] } = kept(all([ISLA, RORY]), 2);
    ben.place.online = false;
    ben.adds(at(2, "Rory Baird", NUTS), at(3, "Morag Kerr")).rests();
    anna.says("remove-all").rests();
    expect([platform.kept.removals, platform.kept.set, anna.guests.state.gone]).toEqual([1, NOBODY, 1]);
    ben.place.online = true;
    ben.says("looked").minute().rests();
    expect([namesOf(platform.kept.set), ben.names, ben.guests.state.takenOff, ben.guests.state.gone]).toEqual([["Morag Kerr 3"], ["Morag Kerr 3"], true, 1]);
  });

  it("takes out also whoever somebody else was changing meanwhile, and leaves whoever that one added", () => {
    const { platform, at: [anna = null as never, ben = null as never] } = kept(all([ISLA, RORY]), 2);
    anna.place.online = false;
    anna.says("remove-all");
    ben.adds(at(2, "Rory Baird", NUTS), at(3, "Morag Kerr")).rests();
    anna.place.online = true;
    anna.says("looked").rests();
    expect([namesOf(platform.kept.set), anna.names, anna.guests.state.stayed]).toEqual([["Morag Kerr 3"], ["Morag Kerr 3"], []]);
    expect(ben.minute().rests().names).toEqual(["Morag Kerr 3"]);
  });

  it("leaves whoever that one has given the seat of somebody who went: nobody here had ever seen that name", () => {
    const { platform, at: [anna = null as never, ben = null as never] } = kept(all([ISLA, RORY]), 2);
    anna.place.online = false;
    anna.says("remove-all");
    ben.removes("Rory Baird").rests();
    ben.adds(at(2, "Morag Kerr")).rests();
    anna.place.online = true;
    anna.says("looked").rests();
    expect([namesOf(platform.kept.set), anna.names, anna.guests.state.stayed]).toEqual([["Morag Kerr 2"], ["Morag Kerr 2"], []]);
    expect(ben.minute().rests().names).toEqual(["Morag Kerr 2"]);
  });

  it("with no answer to it is known by this device as its own: whoever was written down here since is not taken for one who went", () => {
    const { platform, at: [anna = null as never] } = kept(all([ISLA, RORY]));
    anna.says("remove-all").answered("answer is lost");
    anna.adds(at(1, "Isla Munro"), at(3, "Morag Kerr")).rests();
    expect([platform.kept.removals, platform.kept.set, anna.names, anna.owed, anna.guests.state.gone, anna.guests.state.takenOff]).toEqual([1, NOBODY, ["Isla Munro 1", "Morag Kerr 3"], "kept", 1, false]);
  });

  it("is over once it was made, answer or not: somebody taken out by hand after it stays where another was changing them, as ever", () => {
    const { platform, at: [anna = null as never] } = kept(all([ISLA, RORY]));
    // One of them is written down again, word for word, before anybody has gone.
    anna.says("remove-all").answered("is lost").adds(ISLA);
    while (anna.asks?.save?.removal !== true) anna.passes(1_000).answered();
    anna.answered("answer is lost");
    expect([namesOf(platform.kept.set), platform.kept.removals]).toEqual([["Isla Munro 1"], 1]);
    new Browser(platform, 2).opens().adds(at(1, "Isla Munro", NUTS)).rests();
    anna.removes("Isla Munro").rests();
    expect([platform.kept.set.cards, anna.names, anna.guests.state.stayed.length]).toEqual([[at(1, "Isla Munro", NUTS)], ["Isla Munro 1"], 1]);
  });

  it("is not what taking the last of them out by hand does: their yes stands, and the next goes", () => {
    const { platform, at: [anna = null as never] } = kept(all([ISLA]));
    anna.removes("Isla Munro").rests();
    anna.adds(RORY).rests();
    expect([namesOf(platform.kept.set), anna.owed, platform.kept.removals]).toEqual([["Rory Baird 2"], "nothing", 0]);
  });

  it("goes also where the words of how names are kept are another version's than this page's", () => {
    const { platform, at: [anna = null as never] } = kept(all([ISLA]));
    anna.adds(RORY).passes(1_500).answered(answer(409, { error: "No.", code: "NOTICE_NEEDED", details: { noticeVersion: "2028-01-01" } })).rests();
    expect([anna.guests.state.stop, platform.heard]).toEqual([{ why: "out-of-date" }, []]);
    anna.says("remove-all").rests();
    expect(platform.kept.set).toEqual(NOBODY);
  });
});

describe("somebody taken out where nobody has said yes", () => {
  it("goes from the plan all the same, and whoever was only ever here stays here", () => {
    const platform = new Platform(), anna = new Browser(platform);
    platform.kept = { revision: 3, removals: 0, set: all([ISLA, RORY]), noticeVersion: PLAN_GUEST_NOTICE_VERSION, saves: [] };
    anna.adds(at(3, "Morag Kerr")).opens().rests();
    expect([anna.names, anna.owed]).toEqual([["Isla Munro 1", "Morag Kerr 3", "Rory Baird 2"], "kept"]);
    anna.removes("Isla Munro").rests();
    expect([namesOf(platform.kept.set), anna.names, anna.owed]).toEqual([["Rory Baird 2"], ["Morag Kerr 3", "Rory Baird 2"], "kept"]);
    // A name that is put right is no name taken out: what was written here waits for the yes.
    anna.writes(({ cards, waiting }) => all(cards.map((card) => (card.guestName === "Rory Baird" ? { ...card, guestName: "Rory Bain" } : card)), waiting)).rests();
    expect([namesOf(platform.kept.set), anna.owed]).toEqual([["Rory Baird 2"], "kept"]);
  });
});

describe("names that are missing on this device", () => {
  it("are never taken for people who were taken out: they come back", () => {
    const { platform, at: [anna = null as never] } = kept(all([ISLA, RORY]));
    anna.store.remove("cards");
    anna.rests();
    expect([anna.names, namesOf(platform.kept.set), platform.heard]).toEqual([["Isla Munro 1", "Rory Baird 2"], ["Isla Munro 1", "Rory Baird 2"], ["read"]]);
    // And with one guest in a record that somebody began again.
    anna.store.remove("cards");
    anna.adds(at(3, "Morag Kerr")).rests();
    expect(namesOf(platform.kept.set)).toEqual(["Isla Munro 1", "Morag Kerr 3", "Rory Baird 2"]);
  });

  it("nor are they there twice, who had just been given a seat when the list of those without one went", () => {
    const ewan = waits(1, "Ewan Reid"), { platform, at: [anna = null as never] } = kept(all([RORY], [{ ...ewan, guestNeeds: EWAN_NEEDS }]));
    anna.writes(({ cards }) => all([...cards, { ...at(1, "Ewan Reid"), guestNeeds: EWAN_NEEDS }]));
    anna.store.remove("people");
    anna.rests();
    expect([anna.names, namesOf(platform.kept.set), platform.kept.set.cards.find(({ guestName }) => guestName === "Ewan Reid")?.guestNeeds]).toEqual([["Ewan Reid 1", "Rory Baird 2"], ["Ewan Reid 1", "Rory Baird 2"], EWAN_NEEDS]);
  });

  it("nor taken for people who were taken out, once a save without an answer turns out to have been made", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY]));
    anna.adds(ISLA).passes(1_500).answered("is late");
    anna.store.remove("cards");
    anna.rests();
    expect(anna.names).toEqual(["Isla Munro 1", "Rory Baird 2"]);
    platform.arrives();
    anna.minute().rests();
    expect([anna.names, namesOf(platform.kept.set)]).toEqual([["Isla Munro 1", "Rory Baird 2"], anna.names]);
  });

  it("and whoever is taken out after they have come back stays out, and what was written of another in that save is there again", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY, at(3, "Morag Kerr")]));
    anna.adds(at(3, "Morag Kerr", { halal: true })).passes(1_500).answered("is late");
    anna.store.remove("cards");
    anna.rests().removes("Rory Baird");
    platform.arrives();
    anna.minute().rests();
    expect([anna.names, platform.kept.set]).toEqual([["Morag Kerr 3"], all([at(3, "Morag Kerr", { halal: true })])]);
  });

  it("nor are they there twice, who were written down here again at another seat and given a third by somebody else", () => {
    const { platform, at: [anna = null as never, ben = null as never] } = kept(all([RORY, at(1, "Ewan Reid", NUTS)]), 2);
    anna.store.remove("cards");
    anna.adds(at(3, "Ewan Reid"));
    ben.writes(({ cards }) => all([...cards.filter(({ guestName }) => guestName !== "Ewan Reid"), at(4, "Ewan Reid", NUTS)])).rests();
    anna.minute().rests();
    expect([anna.names, sameGuests(platform.kept.set, all([RORY, at(4, "Ewan Reid", NUTS)]))]).toEqual([["Ewan Reid 4", "Rory Baird 2"], true]);
  });

  it("nor do they come back, or stand there twice, who were taken out in a save that is still on its way", () => {
    const { platform, at: [anna = null as never, ben = null as never] } = kept(all([RORY], [waits(1, "Ewan Reid")]), 2);
    anna.removes("Ewan Reid").passes(1_500).answered("is late");
    anna.store.remove("cards");
    anna.store.remove("people");
    anna.says("looked").rests();
    expect(anna.names).toEqual(["Rory Baird 2"]);
    platform.arrives();
    ben.adds(at(3, "Morag Kerr")).rests();
    anna.minute().rests();
    expect([anna.names, namesOf(platform.kept.set)]).toEqual([["Morag Kerr 3", "Rory Baird 2"], anna.names]);
  });

  it("nor lost with the list of those without a seat, when theirs had just been given to somebody else", () => {
    const { platform, at: [anna = null as never] } = kept(all([ISLA, RORY]));
    anna.writes(({ cards }) => all([at(1, "Morag Kerr"), ...cards.filter(({ guestName }) => guestName !== "Isla Munro")], [waits(7, "Isla Munro")]));
    anna.store.remove("people");
    anna.rests();
    expect([anna.names, namesOf(platform.kept.set)]).toEqual([["Isla Munro waits", "Morag Kerr 1", "Rory Baird 2"], anna.names]);
  });

  it("but a page on which they go again each time stops after the tenth, says so, and asks nobody any more", () => {
    const { platform, at: [anna = null as never] } = kept(all([ISLA, RORY]));
    for (let n = 0; n < 40; n += 1) {
      anna.store.transaction("expiry sweep", (tx) => { tx.remove("cards"); });
      anna.minute().rests();
    }
    expect([anna.guests.state.stop, platform.heard.length, platform.kept.set.cards.length]).toEqual([{ why: "unknown" }, 11, 2]);
  });

  it("nor is anything sent or written where something here cannot be read", () => {
    const { platform, at: [anna = null as never] } = kept(all([ISLA, RORY]));
    anna.store.write("cards", "{ not ours");
    anna.minute().says("keep").says("remove-all").rests();
    expect([platform.heard, anna.store.read("cards")]).toEqual([[], "{ not ours"]);
  });

  it("nor do those that came stand in this tab alone, where the device takes nothing more", () => {
    const platform = new Platform();
    platform.kept = { revision: 3, removals: 0, set: all([RORY]), noticeVersion: PLAN_GUEST_NOTICE_VERSION, saves: [] };
    const anna = new Browser(platform);
    anna.device.room = 0;
    anna.opens().rests();
    expect([anna.names, anna.guests.state.stop]).toEqual([[], { why: "no-room" }]);
    anna.device.room = null;
    expect(anna.says("looked").rests().names).toEqual(["Rory Baird 2"]);
  });
});

describe("what is read of them", () => {
  it("before the last save and comes after it takes nobody out again", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY])), before = guestsInLoad(platform.load()) as CameGuests;
    anna.adds(ISLA).rests();
    anna.guests.hears({ type: "came", came: before });
    expect([anna.names, anna.look.record]).toMatchObject([["Isla Munro 1", "Rory Baird 2"], { record: { base: { revision: 4 } } }]);
    anna.rests();
    expect([anna.names, namesOf(platform.kept.set)]).toEqual([["Isla Munro 1", "Rory Baird 2"], ["Isla Munro 1", "Rory Baird 2"]]);
  });

  it("in a shape that a later release has given them is not taken for nobody, and nothing is sent over it", () => {
    const platform = new Platform(), anna = new Browser(platform).adds(ISLA);
    anna.guests.hears({ type: "came", came: guestsInLoad(answer(200, { data: { plan: { revision: 7 }, serverNow: platform.now, guestCards: { as: "circles" } } })) as CameGuests });
    anna.says("keep").rests().minute().rests();
    expect([anna.guests.state.may, platform.heard, anna.names]).toEqual(["unreadable", [], ["Isla Munro 1"]]);
  });

  it("with more about a guest than this page knows of is not read, because the next save of everybody would take that out again", () => {
    const platform = new Platform(), load = platform.load(), [card = null] = all([RORY]).cards;
    const sent = (guestCards: object): CameGuests["guests"] => guestsInLoad(answer(200, { data: { plan: { revision: 7 }, serverNow: platform.now, guestCards } }))?.guests ?? null;
    const names = { as: "names", revision: 3, removals: 0, event: null, removeOn: null, hasCome: false, noticeVersion: null, saves: [], cards: [card], waiting: [] }, later = { ...card, guestPronouns: "they" };
    expect(guestsInLoad(load)).not.toBeNull();
    expect([sent(names), sent({ ...names, cards: [later] }), sent({ ...names, cards: [], waiting: [{ id: "5a5e0000-0000-4000-8000-000000000001", guestName: "Isla", guestNeeds: PLAN_GUEST_NO_NEEDS, guestParty: "", was: null, guestPronouns: "they" }] })]).toMatchObject([{ revision: 3 }, "unreadable", "unreadable"]);
    expect(sent({ ...names, cards: [{ ...card, guestNeeds: { ...PLAN_GUEST_NO_NEEDS, lowTable: true } }] })).toBe("unreadable");
    expect(sent({ ...names, shownUntil: "2027-01-31" })).toMatchObject({ revision: 3, cards: [card] });
  });
});

describe("the plan and its guests", () => {
  it("come together: names saved for a later version of the room wait until this page shows it", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY]));
    platform.planRevision = 8;
    platform.kept = { ...platform.kept, revision: 4, set: all([RORY, ISLA]) };
    anna.minute().answered();
    expect([anna.names, anna.checks]).toEqual([["Rory Baird 2"], 1]);
    anna.place.isBehind = true;
    anna.says("stands").passes(120_000);
    expect(anna.asks).toBeNull();
    Object.assign(anna.place, { isBehind: false, revision: 8 });
    expect(anna.opens().rests().names).toEqual(["Isla Munro 1", "Rory Baird 2"]);
  });

  it("who is written down on a page that still shows the earlier room is saved all the same, and laid beside what others wrote once it shows the later one", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY]));
    platform.planRevision = 8;
    anna.place.isBehind = true;
    anna.says("stands").adds(ISLA).rests();
    expect([namesOf(platform.kept.set), platform.kept.revision, anna.look.record]).toMatchObject([["Isla Munro 1", "Rory Baird 2"], 4, { record: { base: { revision: 4 }, unanswered: [] } }]);
    // Somebody else has written one down since: that one is not laid into the room that stands here, and nobody is asked again and again.
    platform.kept = { ...platform.kept, revision: 5, set: all([ISLA], [waits(1, "Flora Reid")]) };
    anna.adds(EWAN).rests();
    const asked = platform.heard.length;
    anna.passes(600_000).minute().rests();
    expect([anna.asks, platform.heard.length, anna.names, namesOf(platform.kept.set)]).toEqual([null, asked, ["Ewan Reid 1", "Rory Baird 2"], ["Flora Reid waits", "Isla Munro 1"]]);
    Object.assign(anna.place, { isBehind: false, revision: 8 });
    anna.opens().rests();
    expect([anna.names, namesOf(platform.kept.set)]).toEqual([["Ewan Reid 1", "Flora Reid waits"], ["Ewan Reid 1", "Flora Reid waits"]]);
  });

  it("and where such a page reads the plan again, with no guest in it that it does not know, what is written here goes as well", () => {
    for (const waiting of [{ isBehind: true }, { isLeft: true }]) {
      const { platform, at: [anna = null as never] } = kept(all([RORY]));
      platform.planRevision = 8;
      Object.assign(anna.place, waiting);
      anna.opens().adds(EWAN).rests();
      expect(namesOf(platform.kept.set)).toEqual(["Ewan Reid 1", "Rory Baird 2"]);
    }
  });

  it("on a page that waits for a reload for another reason, a later version of the room is no silence: it is asked once, and what is written here goes until others have written somebody down", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY]));
    anna.place.isLeft = true;
    platform.planRevision = 8;
    platform.kept = { ...platform.kept, revision: 4, set: all([RORY, ISLA]) };
    anna.minute().answered().passes(600_000).minute().minute();
    expect([platform.heard, anna.guests.state.tries, anna.asks, anna.names]).toEqual([["read"], 0, null, ["Rory Baird 2"]]);
    anna.adds(EWAN).rests();
    expect([platform.heard, anna.owed]).toEqual([["read"], "goes"]);
    Object.assign(anna.place, { isLeft: false, revision: 8 });
    anna.opens().rests();
    expect(namesOf(platform.kept.set)).toEqual(anna.names);
  });

  it("a page that still shows the earlier room hears once until when they are kept now, and writes that down without a word about the room", () => {
    for (const waiting of [{ isBehind: true }, { isLeft: true }]) {
      const { platform, at: [anna = null as never] } = kept(all([RORY]));
      Object.assign(anna.place, waiting);
      platform.planRevision = 8;
      platform.of = { ...platform.of, removeOn: "2027-04-30" };
      anna.opens().passes(1).minute();
      for (let times = 0; times < 5 && anna.asks !== null; times += 1) anna.answered();
      expect([platform.heard.length, anna.asks, anna.look.record, anna.names]).toMatchObject([0, null, { record: { base: { revision: 3 }, removeOn: "2027-04-30" } }, ["Rory Baird 2"]]);
    }
  });

  it("nor is such a page's event asked about again and again, where it has another date", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY]));
    anna.place.isLeft = true;
    platform.planRevision = 8;
    anna.store.write("event", NOTED_EVENT.replace('"date":""', '"date":"2027-03-31"'));
    for (let times = 0; times < 8; times += 1) {
      anna.passes(1_500);
      if (anna.asks !== null) anna.answered();
    }
    expect(platform.heard).toEqual(["read"]);
  });

  it("are asked about once more when the event is given another date, which says until when they are kept", () => {
    const { platform, at: [anna = null as never] } = kept(all([RORY]));
    platform.of = { ...platform.of, removeOn: "2027-04-30" };
    anna.store.write("event", NOTED_EVENT.replace('"date":""', '"date":"2027-03-31"'));
    anna.rests();
    expect([platform.heard, anna.look.record]).toMatchObject([["read"], { record: { removeOn: "2027-04-30" } }]);
    anna.minute().rests();
    expect(platform.heard).toEqual(["read"]);
  });
});
