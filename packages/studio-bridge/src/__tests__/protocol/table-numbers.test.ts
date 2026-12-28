import { DINING_TABLE_ASSET_IDS } from "@omnitwin/types/plan-projection";
import { describe, expect, it } from "vitest";
import { documentOf, moved, piece, pieceId, PLAN, planOf, without } from "../../model/protocol/made-up.js";
import { serverWith } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { allIsWell, planAt, reads, revision, standing } from "./at-the-page.js";

// The tables of an older plan keep the numbers that are on paper, or somebody is told. That holds with two tabs on one
// plan, with the older planner at work beside them, and with work that is undone again: whatever comes last.

const [table = ""] = DINING_TABLE_ASSET_IDS;
const SHUT = "View only: this plan's tables would be numbered differently";
const room = (first: string, second: string): ReturnType<typeof documentOf> =>
  documentOf(piece(1, { assetDefinitionId: table, label: first }), piece(2, { assetDefinitionId: table, label: second }), piece(3), piece(4));
const older = (first = "Table 1", second = "Table 2"): Session => new Session(serverWith([planOf(room(first, second), { format: 1 })]));
/** The older planner saves the plan with these names on its tables. */
const renamed = (session: Session, first: string, second: string): void => {
  const plan = planAt(session);
  session.server = { ...session.server, plans: { ...session.server.plans, [PLAN]: { ...plan, versions: [...plan.versions, { revision: revision(session) + 1, document: room(first, second), by: "older planner", at: session.now(), saveId: null }] } } };
};
const says = async (session: Session, tab: Tab, ...said: readonly (readonly [number, string])[]): Promise<void> => {
  tab.plan?.signs(said.map(([count, sign]) => ({ id: pieceId(count), sign })));
  await session.settle();
};
const AGREES = [[1, "Table 1"], [2, "Table 2"]] as const;
/** Studio sees a top table that the bridge only counts. */
const DIFFERS = [[1, "Top table"], [2, "Table 1"]] as const;
/** As Studio says them of a room whose first table is gone. */
const ONE_LEFT = [[2, "Table 1"]] as const;
const isShut = (tab: Tab): readonly [string | undefined, boolean] => [tab.shown.readOnly?.reason, tab.offers.includes("reload")];

describe("two tabs on an older plan", () => {
  it("the older planner numbers the tables anew and the second tab opens that: the first one takes no change any more, and nothing is numbered back", async () => {
    const session = older();
    const first = await session.open(PLAN);
    await says(session, first, ...AGREES);
    renamed(session, "Table 5", "Table 6");
    const second = await session.open(PLAN);
    await says(session, second, ...AGREES);
    await session.pass(10_000);
    expect([reads(first), reads(second)]).toEqual([SHUT, `${SHUT} | The newer saved version is open.`]);
    // What the closed page lays beside its tables is what the later paper calls them.
    expect([first, second].map(({ plan }) => plan?.olderTableNumbers.map(({ number }) => number))).toEqual([[5, 6], [5, 6]]);
    expect([await first.change(moved(3)), await second.change(moved(3))]).toEqual([false, false]);
    await session.pass(120_000);
    expect([session.sent("save"), planAt(session).format, revision(session), standing(session)]).toEqual([[], 1, 2, room("Table 5", "Table 6")]);
    allIsWell(session);
  });

  it("only Studio can tell that a number would change there, and it is asked of the room that stands on the device by then", async () => {
    const session = older();
    const first = await session.open(PLAN);
    await says(session, first, ...AGREES);
    session.act({ type: "older-route-writes", planId: PLAN, movesRevision: true });
    await session.open(PLAN);
    // The bridge of the first tab has not looked at the device since the second wrote there.
    await says(session, first, ...DIFFERS);
    await session.pass(10_000);
    expect([reads(first), await first.change(moved(3))]).toEqual([SHUT, false]);
    allIsWell(session);
  });

  it("one that is closed for its numbers closes no other, and is offered a reload once they are put right", async () => {
    const session = older("Table 2", "Table 2");
    const first = await session.open(PLAN);
    await says(session, first, ...AGREES);
    expect(isShut(first)).toEqual(["older-table-numbers", false]);
    renamed(session, "Table 1", "Table 2");
    const second = await session.open(PLAN);
    await says(session, second, ...AGREES);
    await says(session, first, ...AGREES);
    await session.pass(120_000);
    expect([second.shown.readOnly, await second.change(moved(3))]).toEqual([null, true]);
    await session.pass(10_000);
    expect([reads(second), ...isShut(first)]).toEqual(["Saved", "older-table-numbers", true]);
    await first.press("reload");
    await says(session, first, ...AGREES);
    expect([first.shown.readOnly, await first.change(moved(4))]).toEqual([null, true]);
    await session.pass(10_000);
    allIsWell(session);
  });

  it("the one that sends is closed for its numbers: what is changed in the other is saved all the same", async () => {
    const session = older();
    const sends = await session.open(PLAN);
    await says(session, sends, ...DIFFERS);
    const other = await session.open(PLAN);
    await says(session, other, ...AGREES);
    expect(await other.change(moved(3))).toBe(true);
    await session.pass(10_000);
    // The plan is Studio's from then on, and the closed page may be loaded again.
    expect([reads(other), revision(session), planAt(session).format, ...isShut(sends)]).toEqual(["Saved", 2, 2, "older-table-numbers", true]);
    expect(reads(sends)).toContain("This plan can be changed again. Reload to change it.");
    allIsWell(session);
  });

  it("side by side on screen: a newer version that only one has read of is offered in both", async () => {
    const session = older();
    const [first, second] = [await session.open(PLAN), await session.open(PLAN)];
    await says(session, first, ...DIFFERS);
    await says(session, second, ...DIFFERS);
    renamed(session, "Table 5", "Table 6");
    await session.pass(130_000);
    expect([reads(first), reads(second)]).toEqual([`${SHUT} | A newer version is ready. Reload to open it.`, `${SHUT} | A newer version is ready. Reload to open it.`]);
    expect([isShut(first), isShut(second)]).toEqual([["older-table-numbers", true], ["older-table-numbers", true]]);
    allIsWell(session);
  });
});

describe("work that is undone again", () => {
  /** They took the first table away with no connection, and opened the plan again before that was saved. */
  const withoutTheFirst = async (): Promise<{ readonly session: Session; readonly tab: Tab }> => {
    const session = older();
    const before = await session.open(PLAN);
    await says(session, before, ...AGREES);
    await before.page("offline");
    await before.change(without(1));
    before.close();
    const tab = await session.open(PLAN, { online: false });
    await says(session, tab, ...ONE_LEFT);
    return { session, tab };
  };
  const back = async (session: Session, tab: Tab): Promise<void> => {
    expect(await tab.change(() => room("Table 1", "Table 2"))).toBe(true);
    await session.pass(5_000);
  };

  it("the table is put back: what was said of the room without it closes nothing", async () => {
    const { session, tab } = await withoutTheFirst();
    await back(session, tab);
    await tab.page("online");
    await session.pass(120_000);
    expect([reads(tab), tab.shown.readOnly, tab.plan?.tableNumbering]).toEqual(["Saved", null, "agrees"]);
    expect(await tab.change(moved(3))).toBe(true);
    await session.pass(10_000);
    allIsWell(session);
  });

  it("and where Studio says of the room as it is again that a number would change, the plan is closed then", async () => {
    const { session, tab } = await withoutTheFirst();
    await back(session, tab);
    await tab.page("online");
    await says(session, tab, ...DIFFERS);
    await session.pass(120_000);
    expect([reads(tab), tab.plan?.tableNumbering, await tab.change(moved(3)), session.sent("save")]).toEqual([SHUT, "differs", false, []]);
    allIsWell(session);
  });
});

describe("a page that is closed for its numbers", () => {
  it("stays as it is while the room that has come would be numbered anew as well", async () => {
    const session = older("Table 3", "Table 4");
    const first = await session.open(PLAN);
    await says(session, first, ...AGREES);
    renamed(session, "Table 5", "Table 6");
    await says(session, await session.open(PLAN), ...AGREES);
    await says(session, first, ...AGREES);
    await session.pass(10_000);
    expect([reads(first), ...isShut(first)]).toEqual([SHUT, "older-table-numbers", false]);
    allIsWell(session);
  });

  it("the platform numbers the tables of a saved plan as the bridge counts them: that Studio's own signs agree is not enough", async () => {
    const session = older();
    const first = await session.open(PLAN);
    await says(session, first, ...AGREES);
    renamed(session, "Top table", "Table 1");
    const second = await session.open(PLAN);
    await says(session, second, ...DIFFERS);
    await says(session, first, ...DIFFERS);
    await session.pass(10_000);
    for (const tab of [first, second]) expect([tab.shown.readOnly?.reason, tab.plan?.tableNumbering, await tab.change(moved(3))]).toEqual(["older-table-numbers", "differs", false]);
    allIsWell(session);
  });

  it("is not loaded again because Studio says something else of the very same room", async () => {
    const session = older();
    const tab = await session.open(PLAN);
    for (const said of [DIFFERS, AGREES, DIFFERS, AGREES]) await says(session, tab, ...said);
    await tab.page("hidden");
    await tab.page("visible");
    await session.pass(130_000);
    expect([reads(tab), ...isShut(tab), tab.reloads]).toEqual([SHUT, "older-table-numbers", false, 0]);
    allIsWell(session);
  });

  // It was open, or closed, while somebody saved a newer version: "A newer version is ready. Reload to open it."
  describe.each([["closed, and opened again", true], ["busy, and at rest later", false]] as const)("a newer version is known of, and the page was %s", (_what, closes) => {
    /** Two minutes of a Studio that says its signs at each start and is then at rest, so that a reload which waits is made at once. */
    const used = async (session: Session, tab: Tab): Promise<void> => {
      let life = -1;
      for (let second = 0; second < 120; second += 1) {
        if (tab.plan !== null && tab.life !== life) {
          life = tab.life;
          await says(session, tab, ...AGREES);
          await tab.rests(true);
        }
        tab.plan?.atRest();
        await session.settle();
        await session.pass(1000);
      }
    };
    /** Closed for its numbers, with the newer version on the screen and no reload left to press. */
    const isNewest = (tab: Tab): boolean => reads(tab).startsWith(SHUT) && !tab.offers.includes("reload") && tab.plan?.store.read("room")?.includes("Table 8") === true;
    const met = async (happens: (session: Session, tab: Tab | null) => void | Promise<void>): Promise<{ readonly session: Session; readonly tab: Tab }> => {
      const session = older("Table 5", "Table 6");
      let tab = await session.open(PLAN);
      await says(session, tab, ...AGREES);
      await tab.rests(false);
      renamed(session, "Table 7", "Table 8");
      await session.pass(70_000);
      expect(isShut(tab)).toEqual(["older-table-numbers", true]);
      if (closes) tab.close();
      await happens(session, closes ? null : tab);
      if (closes) tab = await session.open(PLAN);
      await used(session, tab);
      return { session, tab };
    };

    it("the plan is gone: it is not loaded again and again", async () => {
      const { session, tab } = await met((now) => { now.act({ type: "delete", planId: PLAN }); });
      expect([tab.reloads <= 1, tab.offers.includes("reload")]).toEqual([true, false]);
      allIsWell(session);
    });

    it("the sign-in has ended: they can sign in, and then it opens", async () => {
      const { session, tab } = await met((now) => { now.tokens.set(0, { kind: "signed-out" }); });
      expect([tab.reloads <= 1, tab.offers]).toEqual([true, ["sign-in"]]);
      session.tokens.delete(0);
      await tab.page("visible");
      await used(session, tab);
      expect([tab.reloads <= 2, isNewest(tab)]).toEqual([true, true]);
      allIsWell(session);
    });

    it("the platform cannot be reached: it opens once it can", async () => {
      const { session, tab } = await met(async (now, open) => { now.answers = false; await open?.page("offline"); });
      expect(tab.reloads).toBeLessThanOrEqual(1);
      session.answers = true;
      await tab.page("online");
      await used(session, tab);
      expect([tab.reloads <= 2, isNewest(tab)]).toEqual([true, true]);
      allIsWell(session);
    });
  });

  it("says one thing of signs that are said again and again, and a Studio that says them each time it is told something comes to an end", async () => {
    const session = older();
    const tab = await session.open(PLAN);
    await says(session, tab, ...DIFFERS);
    let told = 0;
    tab.plan?.status.subscribe(() => {
      told += 1;
      if (told < 50) tab.plan?.signs(DIFFERS.map(([count, sign]) => ({ id: pieceId(count), sign })));
    });
    // Another tab brings in a version whose tables have the numbers that the bridge counts, and Studio sees a top table there too.
    session.act({ type: "older-route-writes", planId: PLAN, movesRevision: true });
    const other = await session.open(PLAN);
    await says(session, other, ...DIFFERS);
    await session.pass(10_000);
    expect(told).toBeLessThan(10);
    expect(tab.statuses.filter((status) => status.words.includes("can be changed again"))).toEqual([]);
    allIsWell(session);
  });

  it("is closed as well by signs that Studio says while it is being told something", async () => {
    const session = older();
    const tab = await session.open(PLAN);
    await says(session, tab, ...AGREES);
    expect(tab.shown.readOnly).toBeNull();
    await tab.rests(false);
    let told = 0;
    tab.plan?.status.subscribe(() => {
      told += 1;
      if (told === 2) tab.plan?.signs(DIFFERS.map(([count, sign]) => ({ id: pieceId(count), sign })));
    });
    // The words change once the page has heard of a newer version, whose tables have the same names.
    renamed(session, "Table 1", "Table 2");
    await session.pass(70_000);
    expect([told > 1, ...isShut(tab), await tab.change(moved(3))]).toEqual([true, "older-table-numbers", true, false]);
    allIsWell(session);
  });

  it("a plan that Studio has saved is closed by no signs, whenever they are said", async () => {
    const session = new Session(serverWith([planOf(room("Table 5", "Table 6"), { format: 2 })]));
    const tab = await session.open(PLAN);
    await says(session, tab, ...DIFFERS);
    await tab.change(moved(3));
    await says(session, tab, ...DIFFERS);
    await session.pass(10_000);
    expect([reads(tab), tab.shown.readOnly]).toEqual(["Saved", null]);
    allIsWell(session);
  });
});
