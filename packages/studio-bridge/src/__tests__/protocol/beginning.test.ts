import { describe, expect, it } from "vitest";
import { isIdOfASecret, planIdOfSecret } from "@omnitwin/types/plan-new-id";
import type { NetworkAnswer } from "../../ports/index.js";
import { moved, piece } from "../../model/protocol/made-up.js";
import { serverWith, type ServerPlan } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { allIsWell, reads } from "./at-the-page.js";

// ---------------------------------------------------------------------------
// Somebody opens the planner and names no plan (contract 3.11). It opens the
// one that they worked on here last, or a new one, which is theirs before
// anything is drawn. However the platform answers, they are never left with two,
// and never without a way to what they have made.
// ---------------------------------------------------------------------------

const ANNA = { kind: "signed-in", personId: "anna" } as const;
const begins = (options: ConstructorParameters<typeof Session>[1] = {}): Session => new Session(serverWith([]), options);
const plans = (session: Session): readonly ServerPlan[] => Object.values(session.server.plans);
const only = (session: Session): ServerPlan => {
  const [plan, ...more] = plans(session);
  if (plan === undefined || more.length > 0) throw new Error(`There are ${String(plans(session).length)} plans`);
  return plan;
};
const makings = (session: Session): readonly string[] => session.asked.flatMap((asked) => (asked.what === "make" ? [asked.body.id] : []));
const setTable = async (session: Session, tab: Tab, count = 1): Promise<void> => {
  await tab.change((document) => ({ ...document, room: { ...document.room, pieces: [piece(count)] } }));
  await session.pass(1500);
};
const tables = (tab: Tab): readonly number[] => [1, 2, 3].filter((count) => tab.plan?.store.read("room")?.includes(piece(count).id) === true);
/** A plan with a table in it, saved, and its page closed again. */
const worked = async (session: Session, ref: string, person: string | null, count: number): Promise<string> => {
  const tab = await session.open(ref, { person });
  await setTable(session, tab, count);
  tab.close();
  await session.pass(3_600_000);
  return tab.ref;
};
const isRemoved = (session: Session, ...ids: readonly string[]): void => {
  session.server = { ...session.server, plans: Object.fromEntries(Object.entries(session.server.plans).filter(([id]) => !ids.includes(id))) };
};
/** Nothing of these plans is on the device any more but which they are, as after a sign-out. */
const isTidied = (session: Session, ...ids: readonly string[]): void => {
  const { kept } = session.deviceAt(0);
  for (const key of [...kept.keys()]) if (ids.some((id) => key.includes(id)) && !key.includes("/known/")) kept.delete(key);
};
/** The page goes where it has said, as the browser does it. */
const follows = async (session: Session, tab: Tab): Promise<void> => {
  const to = tab.went.at(-1);
  if (to?.kind !== "plan") throw new Error(`It went to ${to?.kind ?? "nowhere"}`);
  tab.ref = to.ref;
  await tab.reopen();
  await session.settle();
};
/** What the page says that has no plan to open. */
const card = (tab: Tab): readonly unknown[] => [tab.outcome?.kind, tab.outcome?.words, tab.outcome?.detail, tab.outcome?.actions.map(({ label }) => label)];
const presses = async (session: Session, tab: Tab, id: string): Promise<void> => {
  await tab.outcome?.act(id);
  await session.settle();
};
const refusal = (status: number, code: string, more: object = {}): NetworkAnswer => ({ kind: "response", status, isJson: true, json: { error: "A sentence of the platform's.", code, ...more } });
/** What is asked now is answered so, whatever the platform would have said. Null: no answer comes. `arrives`: it was carried out all the same. */
const answers = async (session: Session, what: string, answer: NetworkAnswer | null, arrives = false): Promise<void> => {
  const one = session.wire.find(({ asked }) => asked.what === what);
  if (one === undefined) throw new Error(`Nobody asked to ${what}`);
  if (arrives) session.arrive(one);
  const now = session.wire.find(({ answered }) => answered === one.answered) ?? one;
  if (answer === null) session.lose(now, "failed"); else session.answer(now, answer);
  await session.settle();
};
/** What this page is asking for now. */
const asks = (session: Session, tab: Tab, what: string): Session["wire"][number] => {
  const one = session.wire.find((sent) => sent.tab === tab && sent.asked.what === what);
  if (one === undefined) throw new Error(`${tab.name} does not ask to ${what}`);
  return one;
};
const started = async (ref: string, more: Parameters<Session["open"]>[1] = { person: null }, session = begins()): Promise<{ readonly session: Session; readonly tab: Tab }> => ({ session, tab: await session.open(ref, more) });
/** The page is at the first question to the platform, and no answer comes by itself. */
const asking = async (ref: string, person: string | null = null): Promise<{ readonly session: Session; readonly tab: Tab }> => {
  const session = begins();
  session.answers = false;
  return { session, tab: await session.open(ref, { person }) };
};

describe("somebody opens the planner for the first time", () => {
  it("an empty plan of the hall opens, saved already, and the address is its own: loaded again it is the same one", async () => {
    const { session, tab } = await started("last");
    const plan = only(session);
    expect([plan.owner, plan.spaceSlug, tab.ref, tab.shown.words]).toEqual([null, "grand-hall", plan.id, "Saved"]);
    expect(tab.shown.detail).not.toContain("begun");
    await setTable(session, tab);
    await tab.reopen();
    expect(tab.ref).toBe(only(session).id);
    expect(tab.plan?.store.read("room")).toContain(piece(1).id);
    // They named it now, so nobody has to be told which one it is.
    expect(tab.shown.detail).not.toContain("begun");
    allIsWell(session);
  });

  it("the plan is the account's where somebody is signed in, and no secret of this browser goes with it", async () => {
    const { session, tab } = await started("last", { person: "anna" });
    const plan = only(session);
    expect([plan.owner, plan.secret, isIdOfASecret(plan.id), session.deviceAt(0).secrets.size]).toEqual(["anna", null, false, 0]);
    expect(tab.shown.words).toBe("Saved");
    allIsWell(session);
  });

  it("with nobody signed in it is this browser's, by a secret that stays here", async () => {
    const { session } = await started("new");
    const plan = only(session);
    expect(plan.id).toBe(planIdOfSecret(plan.secret ?? ""));
    expect(session.deviceAt(0).secrets.get(plan.id)).toBe(plan.secret);
  });
});

describe("they come back", () => {
  it("to the planner's own address: the same plan opens with everything in it, says when it was begun, and offers a new one", async () => {
    const { session, tab } = await started("last");
    await setTable(session, tab);
    tab.close();
    await session.pass(3 * 3_600_000);
    const again = await session.open("last", { person: null });
    expect(again.ref).toBe(only(session).id);
    expect(again.plan?.store.read("room")).toContain(piece(1).id);
    expect(reads(again)).toMatch(/^Saved \| .*This plan was begun here today at [0-9]{2}:[0-9]{2}\./u);
    expect(again.offers).toContain("new-plan");
    // Once they work on it, it has said enough.
    await again.change(moved(3));
    await session.pass(1500);
    expect([again.shown.detail?.includes("begun"), again.offers.includes("new-plan")]).toEqual([false, false]);
    allIsWell(session);
  });

  it("to one with nothing in it: it opens without a word, for it is as good as new", async () => {
    const { session, tab } = await started("last");
    tab.close();
    const again = await session.open("last", { person: null });
    expect([again.ref, again.shown.detail?.includes("begun")]).toEqual([only(session).id, false]);
    allIsWell(session);
  });

  it("with no connection: the plan opens from this device", async () => {
    const { session, tab } = await started("last");
    await setTable(session, tab);
    tab.close();
    const again = await session.open("last", { person: null, online: false });
    session.wire.forEach((one) => { session.lose(one, "failed"); });
    await session.settle();
    expect(again.ref).toBe(only(session).id);
    expect(again.plan?.store.read("room")).toContain(piece(1).id);
  });

  it("and press Start a new plan: an empty one opens, and the one before is still at its own address with everything it had", async () => {
    const { session, tab } = await started("last");
    await setTable(session, tab);
    const first = only(session).id;
    tab.close();
    const again = await session.open("last", { person: null });
    await again.press("new-plan");
    await follows(session, again);
    expect(plans(session)).toHaveLength(2);
    expect(again.ref).not.toBe(first);
    expect(again.plan?.store.read("room")).not.toContain(piece(1).id);
    again.close();
    const before = await session.open(first, { person: null });
    expect(tables(before)).toEqual([1]);
    before.close();
    // The empty one does not stand between them and what they have made, and there is nothing to say of it.
    const back = await session.open("last", { person: null });
    expect([back.ref, tables(back), back.shown.detail?.includes("Another plan"), back.offers.includes("open-begun")]).toEqual([first, [1], false, false]);
    allIsWell(session);
  });

  it("to more than one with something in it: the one they worked on last opens, names the next, and so each of them can be come back to", async () => {
    const session = begins();
    const first = await worked(session, "last", null, 1), second = await worked(session, "new", null, 2), third = await worked(session, "new", null, 3);
    const tab = await session.open("last", { person: null });
    for (const [ref, count] of [[third, 3], [second, 2], [first, 1], [third, 3]] as const) {
      expect([tab.ref, tables(tab)]).toEqual([ref, [count]]);
      expect(reads(tab)).toMatch(/^Saved \| .*This plan was begun here today at [0-9]{2}:[0-9]{2}\. Another plan was begun here today at [0-9]{2}:[0-9]{2}\./u);
      expect(tab.shown.actions.find(({ id }) => id === "open-begun")?.label).toBe("Open the other plan");
      await tab.press("open-begun");
      await follows(session, tab);
    }
    // They go on with an older one: from then on that is the one to come back to.
    expect([tab.ref, tables(tab)]).toEqual([second, [2]]);
    await tab.change(moved(5, 2));
    await session.pass(1500);
    expect([tab.shown.detail?.includes("Another plan"), tab.offers.includes("open-begun")]).toEqual([false, false]);
    tab.close();
    expect((await session.open("last", { person: null })).ref).toBe(second);
    allIsWell(session);
  });

  it("a new one has just been made beside one with something in it: it says that there is another, and leads there", async () => {
    const session = begins(), first = await worked(session, "last", "anna", 1);
    const tab = await session.open("new", { person: "anna" });
    expect(reads(tab)).toMatch(/^Saved \| Another plan was begun here today at [0-9]{2}:[0-9]{2}\.$/u);
    expect(tab.offers).toEqual(["open-begun"]);
    await tab.press("open-begun");
    await follows(session, tab);
    expect([tab.ref, tables(tab)]).toEqual([first, [1]]);
    allIsWell(session);
  });

  it("after a sign-out took their copies along: this browser still knows which of their plans had something in it", async () => {
    const session = begins(), first = await worked(session, "last", "anna", 1), empty = await session.open("new", { person: "anna" });
    empty.close();
    isTidied(session, first, empty.ref);
    const again = await session.open("last", { person: "anna" });
    expect([again.ref, tables(again)]).toEqual([first, [1]]);
    allIsWell(session);
  });

  it("the ones that are gone, and of which nothing is here, are passed over for the one that is there", async () => {
    const session = begins(), first = await worked(session, "last", "anna", 1), second = await worked(session, "new", "anna", 2), third = await worked(session, "new", "anna", 3);
    isTidied(session, second, third);
    isRemoved(session, second, third);
    const again = await session.open("last", { person: "anna" });
    expect([again.ref, again.shown.detail?.includes("Another plan"), plans(session).length]).toEqual([first, false, 1]);
    // And not asked after again.
    again.close();
    const asked = session.asked.length;
    await session.open("last", { person: "anna" });
    expect(session.asked.slice(asked).flatMap((one) => ("ref" in one ? [one.ref] : [])).filter((ref) => ref !== first)).toEqual([]);
  });

  it("after the plan was removed with nothing in it: another one is there, and nobody is told of the one that is gone", async () => {
    const { session, tab } = await started("last");
    const first = only(session).id;
    tab.close();
    session.server = { ...session.server, plans: {} };
    const again = await session.open("last", { person: null });
    expect(only(session).id).not.toBe(first);
    expect([again.ref, again.shown.words]).toEqual([only(session).id, "Saved"]);
  });

  it("after the plan was removed with work in it: the work is on their screen, never an empty plan in its place, and they are told what has become of it", async () => {
    for (const [person, why] of [["anna", "This plan is no longer on Venviewer."], [null, "This plan was not found."]] as const) {
      const { session, tab } = await started("last", { person });
      await setTable(session, tab);
      const first = only(session).id;
      tab.close();
      session.server = { ...session.server, plans: {} };
      const again = await session.open("last", { person });
      expect([plans(session).length, again.ref]).toEqual([0, first]);
      expect(again.plan?.store.read("room")).toContain(piece(1).id);
      expect(reads(again)).toMatch(/^Not saved: kept on this device \| .*This plan was begun here today at /u);
      expect(again.shown.detail).toContain(why);
      // The work is nowhere else, so the first way on is to keep it. But nobody is held to that: it may be somebody else's, or done with.
      expect([again.offers, again.pages?.anew?.address]).toEqual([[...(person === null ? ["sign-in"] : []), "keep-as-new-plan", "new-plan"], expect.stringContaining("new")]);
      // What they keep of it takes the place of the one that is gone.
      await again.press("keep-as-new-plan");
      await follows(session, again);
      expect(again.ref).toBe(only(session).id);
      expect(again.plan?.store.read("room")).toContain(piece(1).positionZ.toString());
      again.close();
      const back = await session.open("last", { person });
      expect([back.ref, back.shown.detail?.includes("Another plan")]).toEqual([only(session).id, false]);
    }
  });

  it("after it was removed with work in it, and they start a new one: that one opens, and as long as nothing is in it the work is what they come back to", async () => {
    for (const person of ["anna", null]) {
      const { session, tab } = await started("last", { person });
      await setTable(session, tab);
      const first = only(session).id;
      tab.close();
      isRemoved(session, first);
      const again = await session.open("last", { person });
      await again.press("new-plan");
      await follows(session, again);
      expect([again.outcome?.kind, again.ref === only(session).id, again.shown.detail?.includes("Another plan was begun here")]).toEqual(["empty", true, true]);
      again.close();
      const back = await session.open("last", { person });
      expect([back.ref, tables(back)]).toEqual([first, [1]]);
      await back.press("open-begun");
      back.close();
      // Whoever has laid something out in the new one is there from then on.
      const anew = await session.open(only(session).id, { person });
      await setTable(session, anew, 2);
      anew.close();
      const last = await session.open("last", { person });
      expect([tables(last), last.offers.includes("open-begun")]).toEqual([[2], true]);
      allIsWell(session);
    }
  });

  it("nobody could say at first whether it is still there, and then it is not: a new one is offered, where whoever had named the plan is sent home", async () => {
    const { session, tab } = await started("last", { person: "anna" });
    const first = only(session).id;
    tab.close();
    session.deviceAt(0).kept.forEach((_text, key) => { if (key.includes(first) && !key.includes("/known/")) session.deviceAt(0).kept.delete(key); });
    session.server = { ...session.server, plans: {} };
    session.answers = false;
    const again = await session.open("last");
    await answers(session, "state", null);
    session.answers = true;
    await session.settle();
    expect([again.outcome?.kind, again.outcome?.actions.map(({ id }) => id)]).toEqual(["not-found", ["new-plan"]]);
    const named = await session.open(first);
    expect([named.outcome?.kind, named.outcome?.actions.map(({ id }) => id)]).toEqual(["not-found", ["go-home"]]);
    // Loaded again, their card offers what it did.
    await again.reopen();
    await session.settle();
    expect(again.outcome?.actions.map(({ id }) => id)).toEqual(["new-plan"]);
    await presses(session, again, "new-plan");
    await follows(session, again);
    expect(again.ref).toBe(only(session).id);
  });

  it("their second try finds that it is gone: a new one is offered then too", async () => {
    const { session, tab } = await started("last", { person: "anna" });
    const first = only(session).id;
    tab.close();
    isTidied(session, first);
    isRemoved(session, first);
    session.answers = false;
    const again = await session.open("last");
    while (again.outcome === null) await answers(session, session.wire[0]?.asked.what ?? "", null);
    expect(again.outcome.kind).toBe("unreachable");
    session.answers = true;
    await presses(session, again, "retry");
    expect([again.outcome.kind, again.outcome.actions.map(({ id }) => id)]).toEqual(["not-found", ["new-plan"]]);
  });

  it("the same with nobody signed in: it may be in an account by now, and its card has the way to the sign-in that it speaks of", async () => {
    const { session, tab } = await started("last"), first = only(session).id;
    tab.close();
    isTidied(session, first);
    isRemoved(session, first);
    session.answers = false;
    const again = await session.open("last");
    await answers(session, "state", null);
    session.answers = true;
    await session.settle();
    expect(card(again)).toEqual(["not-found", "We can’t find this plan", "If it is saved to an account, sign in to open it.", ["Start a new plan", "Sign in"]]);
  });

  it("they work in one that was gone while it was empty, and that another tab has replaced since: whoever comes back finds that work", async () => {
    const { session, tab } = await started("last");
    // It has slept for three days when the planner is opened beside it, and the empty one makes room for another.
    isRemoved(session, tab.ref);
    const second = await session.open("last", { person: null });
    expect(second.ref).not.toBe(tab.ref);
    second.close();
    await setTable(session, tab);
    tab.close();
    const back = await session.open("last");
    expect([back.ref, tables(back), back.status?.detail]).toEqual([tab.ref, [1], expect.stringContaining("This plan was not found.")]);
    allIsWell(session);
  });

  it("the same, where that tab had not yet opened when the other one let it go", async () => {
    const { session, tab } = await started("last");
    tab.close();
    isRemoved(session, tab.ref);
    session.answers = false;
    const slow = await session.open("last", { person: null }), second = await session.open("last", { person: null });
    // Nobody can say to the first whether it is still there, and so it opens that one, while the second is told that it is gone.
    session.lose(asks(session, slow, "state"), "failed");
    await session.settle();
    session.arrive(asks(session, second, "state"));
    session.answer(asks(session, second, "state"));
    await session.settle();
    session.answers = true;
    await session.settle();
    expect([slow.ref, second.ref === tab.ref]).toEqual([tab.ref, false]);
    await setTable(session, slow);
    for (const one of [slow, second]) one.close();
    const back = await session.open("last");
    expect([back.ref, tables(back)]).toEqual([tab.ref, [1]]);
    allIsWell(session);
  });

  it("one with nothing in it is gone, and another tab has just been given a new one: that is not forgotten with it", async () => {
    const { session, tab } = await started("last");
    tab.close();
    isRemoved(session, tab.ref);
    session.answers = false;
    const slow = await session.open("last", { person: null }), anew = await session.open("new", { person: null });
    for (const what of ["make", "load"]) {
      session.arrive(asks(session, anew, what));
      session.answer(asks(session, anew, what));
      await session.settle();
    }
    expect(anew.outcome?.kind).toBe("empty");
    session.answers = true;
    await session.settle();
    expect([slow.ref, plans(session).map(({ id }) => id)]).toEqual([anew.ref, [anew.ref]]);
    allIsWell(session);
  });

  it("no answer says nothing of it: it is not given up for another", async () => {
    const { session, tab } = await started("last");
    const first = only(session).id;
    tab.close();
    session.answers = false;
    const again = await session.open("last", { person: null });
    await answers(session, "state", null);
    session.answers = true;
    await session.settle();
    expect([again.ref, plans(session).length]).toEqual([first, 1]);
    expect(makings(session)).toEqual([first]);
  });
});

describe("on a computer that others use too", () => {
  it("whoever signs in is asked about the plan that was begun here with nobody signed in, and nothing is made or taken over by itself", async () => {
    const { session, tab } = await started("last");
    await setTable(session, tab);
    const nobodys = only(session).id;
    tab.close();
    await session.signIn(0, ANNA);
    const hers = await session.open("last");
    expect(card(hers)).toEqual([
      "begun-before", "A plan was begun here before you signed in",
      expect.stringMatching(/^It was begun today at [0-9]{2}:[0-9]{2}, with nobody signed in\. If it is yours, open it, and save it to your account\.$/u),
      ["Open that plan", "Start a new plan"],
    ]);
    expect([plans(session).length, only(session).owner]).toEqual([1, null]);
    await presses(session, hers, "open-begun");
    await follows(session, hers);
    expect([hers.ref, hers.offers.includes("to-account")]).toEqual([nobodys, true]);
    allIsWell(session);
  });

  it("nobody's plan is gone from the platform, and this device still has it: they are told so, and it opens as nobody's, to be kept as a new plan", async () => {
    const session = begins(), nobodys = await worked(session, "last", null, 1);
    isRemoved(session, nobodys);
    await session.signIn(0, ANNA);
    const hers = await session.open("last");
    expect(card(hers)).toEqual([
      "begun-before", "A plan was begun here before you signed in",
      expect.stringMatching(/^It was begun today at [0-9]{2}:[0-9]{2}, with nobody signed in\. It was not found on Venviewer, and this device still has it\. If it is yours, open it, and keep it as a new plan\.$/u),
      ["Open that plan", "Start a new plan"],
    ]);
    await presses(session, hers, "open-begun");
    await follows(session, hers);
    expect([hers.ref, tables(hers), hers.offers.includes("keep-as-new-plan")]).toEqual([nobodys, [1], true]);
    await hers.press("keep-as-new-plan");
    await follows(session, hers);
    expect([hers.ref, hers.plan?.store.read("room")?.includes(piece(1).positionZ.toString()), only(session).owner]).toEqual([only(session).id, true, null]);
  });

  it("nobody's plan is gone, and they sign in, as its page offers: they are told that this device still has it, and come back to it", async () => {
    const session = begins(), nobodys = await worked(session, "last", null, 1);
    isRemoved(session, nobodys);
    const page = await session.open("last", { person: null });
    expect(page.offers).toEqual(["sign-in", "keep-as-new-plan", "new-plan"]);
    page.close();
    await session.signIn(0, ANNA);
    const hers = await session.open(nobodys);
    expect(card(hers)).toEqual([
      "not-found", "We can’t find this plan", "This device still has what was laid out in it with nobody signed in. If it is yours, open it, and keep it as a new plan.",
      ["Open that plan", "Start a new plan"],
    ]);
    await presses(session, hers, "open-begun");
    await follows(session, hers);
    expect([hers.ref, tables(hers), hers.offers.includes("keep-as-new-plan")]).toEqual([nobodys, [1], true]);
  });

  it("somebody signed in keeps their own of nobody's plan as a new one, once it is gone: what nobody has in it is still come back to", async () => {
    const session = begins(), nobodys = await worked(session, "last", null, 1);
    await session.signIn(0, ANNA);
    const hers = await session.open(nobodys);
    await setTable(session, hers, 2);
    hers.close();
    isRemoved(session, nobodys);
    const kept = await session.open("last");
    await kept.press("keep-as-new-plan");
    await follows(session, kept);
    expect([kept.ref, plans(session).map(({ owner }) => owner)]).toEqual([only(session).id, ["anna"]]);
    kept.close();
    await session.signIn(0, { kind: "signed-out" });
    const back = await session.open("last", { person: null });
    expect([back.ref, tables(back)]).toEqual([nobodys, [1]]);
  });

  it("nobody's plan is gone, and nothing of it is here: they are not asked about it, now or later", async () => {
    const session = begins(), nobodys = await worked(session, "last", null, 1);
    isRemoved(session, nobodys);
    isTidied(session, nobodys);
    await session.signIn(0, ANNA);
    const hers = await session.open("last");
    expect([hers.outcome?.kind, only(session).owner, hers.offers]).toEqual(["empty", "anna", []]);
  });

  it("nobody can say whether nobody's plan is still there: Open that plan opens it from this device", async () => {
    const session = begins(), nobodys = await worked(session, "last", null, 1);
    await session.signIn(0, ANNA);
    session.answers = false;
    const hers = await session.open("last");
    await answers(session, "state", null);
    expect(hers.outcome?.kind).toBe("begun-before");
    await presses(session, hers, "open-begun");
    await follows(session, hers);
    while (hers.outcome === null) await answers(session, session.wire[0]?.asked.what ?? "", null);
    expect([hers.ref, tables(hers)]).toEqual([nobodys, [1]]);
  });

  it("they have a plan of their own here, and worked on another since with nobody signed in: theirs opens and names that one, which can go into their account", async () => {
    const session = begins(), own = await worked(session, "last", "anna", 1);
    await session.signIn(0, { kind: "signed-out" });
    const nobodys = await worked(session, "last", null, 2);
    await session.signIn(0, ANNA);
    const hers = await session.open("last");
    expect([hers.ref, tables(hers)]).toEqual([own, [1]]);
    expect(hers.shown.detail).toMatch(/Another plan was begun here today at [0-9]{2}:[0-9]{2}, with nobody signed in\./u);
    await hers.press("open-begun");
    await follows(session, hers);
    expect([hers.ref, tables(hers), hers.offers.includes("to-account")]).toEqual([nobodys, [2], true]);
    // They have gone on with their own since. It is named until the platform keeps such a plan no longer, or it is theirs.
    hers.close();
    const goesOn = async (): Promise<void> => {
      const again = await session.open(own);
      await again.change(moved(2));
      await session.pass(1500);
      again.close();
    };
    await goesOn();
    const next = await session.open("last");
    expect([next.ref, next.shown.detail?.includes("with nobody signed in")]).toEqual([own, true]);
    next.close();
    session.wall += 3 * 86_400_000;
    await goesOn();
    expect((await session.open("last")).shown.detail).not.toContain("Another plan");
    allIsWell(session);
  });

  it("they have two of their own here: the page they come back to names what was done with nobody signed in, before the other of theirs", async () => {
    const session = begins();
    await worked(session, "last", "anna", 1);
    const second = await worked(session, "new", "anna", 2);
    await session.signIn(0, { kind: "signed-out" });
    const nobodys = await worked(session, "last", null, 3);
    await session.signIn(0, ANNA);
    const hers = await session.open("last");
    expect([hers.ref, hers.shown.detail]).toEqual([second, expect.stringContaining("with nobody signed in")]);
    await hers.press("open-begun");
    await follows(session, hers);
    expect([hers.ref, tables(hers)]).toEqual([nobodys, [3]]);
  });

  it("the way to what was done with nobody signed in is asked for as the page opens: a press goes there at once, and only once", async () => {
    const session = begins(), own = await worked(session, "last", "anna", 1);
    await session.signIn(0, { kind: "signed-out" });
    const nobodys = await worked(session, "last", null, 2);
    await session.signIn(0, ANNA);
    const hers = await session.open("last");
    session.answers = false;
    await Promise.all([hers.press("open-begun"), hers.press("open-begun")]);
    expect(hers.went).toEqual([{ kind: "plan", ref: nobodys, afresh: true }]);
    // The browser has not gone there: they press once more.
    await hers.press("open-begun");
    expect(hers.went).toHaveLength(2);
    hers.close();
    // No answer has come yet, and they go on with what is before them: then that is where they stay.
    const stays = await session.open("last"), next = () => session.wire.find(({ asked }) => asked.what !== "state" || asked.ref !== nobodys);
    for (let one = next(); one !== undefined; one = next()) {
      session.arrive(one);
      const { answered } = one, there = session.wire.find((sent) => sent.answered === answered);
      if (there !== undefined) session.answer(there);
      await session.settle();
    }
    expect([stays.ref, stays.offers.includes("open-begun")]).toEqual([own, true]);
    await stays.press("open-begun");
    await stays.change(moved(3));
    // It says nothing, and is asked again: no answer to that either.
    for (let one = 0; one < 2; one += 1) await answers(session, "state", null);
    expect(stays.went).toEqual([]);
  });

  it("nobody could say as the page opened what has become of the one that it names: at the press it is asked again, and opens as the platform has it", async () => {
    const session = begins();
    await worked(session, "last", "anna", 1);
    await session.signIn(0, { kind: "signed-out" });
    const nobodys = await worked(session, "last", null, 2);
    await session.signIn(0, ANNA);
    session.answers = false;
    const hers = await session.open("last");
    while (session.wire.length > 0) {
      const [one] = session.wire;
      if (one === undefined) break;
      if (one.asked.what === "state" && one.asked.ref === nobodys) await answers(session, "state", null);
      else {
        session.arrive(one);
        const there = session.wire.find(({ answered }) => answered === one.answered);
        if (there !== undefined) session.answer(there);
        await session.settle();
      }
    }
    session.answers = true;
    await hers.press("open-begun");
    await session.settle();
    await follows(session, hers);
    expect([hers.ref, hers.person, tables(hers), hers.offers.includes("to-account")]).toEqual([nobodys, "anna", [2], true]);
  });

  it("a clock that was ahead for a while: they come back to what they have worked on since, and nobody's is named no longer than another", async () => {
    const session = begins(), now = session.wall, day = 86_400_000;
    session.wall = now + 30 * day;
    const nobodys = await worked(session, "last", null, 1);
    await session.signIn(0, ANNA);
    await worked(session, "new", "anna", 2);
    session.wall = now + 3_600_000;
    const since = await worked(session, "new", "anna", 3);
    const back = await session.open("last");
    expect([back.ref, back.offers.includes("open-begun")]).toEqual([since, true]);
    back.close();
    session.wall += 4 * day;
    await setTable(session, await session.open(since), 2);
    const later = await session.open("last"), met = [later.ref];
    for (let one = 0; one < 2; one += 1) {
      await later.press("open-begun");
      await follows(session, later);
      met.push(later.ref);
    }
    expect(met).not.toContain(nobodys);
  });

  it("the other one that their page names is somebody else's by now: its card leads back to their own, and it is not named again", async () => {
    const session = begins(), own = await worked(session, "last", "anna", 1), other = await worked(session, "new", "anna", 2);
    isTidied(session, own, other);
    const theirs = session.server.plans[own];
    if (theirs === undefined) throw new Error("It is gone");
    session.server = { ...session.server, plans: { ...session.server.plans, [own]: { ...theirs, owner: "ben" } } };
    const hers = await session.open("last");
    expect([hers.ref, hers.offers]).toEqual([other, ["open-begun", "new-plan"]]);
    await hers.press("open-begun");
    await follows(session, hers);
    expect(card(hers)).toEqual(["no-access", "This plan isn’t open to you", expect.any(String), ["Open the last plan", "Start a new plan"]]);
    await presses(session, hers, "open-begun");
    await follows(session, hers);
    expect([hers.ref, tables(hers), hers.offers]).toEqual([other, [2], ["new-plan"]]);
  });

  it("one that they went on with is somebody else's by now, and work that nobody had sent is still in it here: its card does not lead back to it, and nobody's list keeps it", async () => {
    const { session, tab } = await started("last"), { ref } = tab;
    session.answers = false;
    await setTable(session, tab);
    session.lose(asks(session, tab, "save"), "failed");
    tab.close();
    session.answers = true;
    await session.signIn(0, ANNA);
    const hers = await session.open(ref);
    hers.plan?.store.write("cards", JSON.stringify([{ name: "Ella" }]));
    await session.settle();
    hers.close();
    const theirs = only(session);
    session.server = { ...session.server, plans: { [ref]: { ...theirs, owner: "ben", secret: null } } };
    const begun = (person: string): unknown => JSON.parse(session.deviceAt(0).kept.get(`vv:bridge:1:begun/${person}`) ?? "[]");
    expect(begun("anna")).toEqual([expect.objectContaining({ planId: ref })]);
    // Her own copies have gone with a sign-out since.
    const { kept } = session.deviceAt(0);
    for (const key of [...kept.keys()]) if (key.includes(ref) && key.includes("anna")) kept.delete(key);
    const again = await session.open(ref);
    expect(card(again)).toEqual(["no-access", "This plan isn’t open to you", expect.any(String), ["Start a new plan"]]);
    expect(begun("anonymous")).toEqual([expect.objectContaining({ planId: ref })]);
  });

  it("the one of nobody's that their page names is gone from the platform: it opens from this device, with nobody signed in", async () => {
    const session = begins();
    await worked(session, "last", "anna", 1);
    await session.signIn(0, { kind: "signed-out" });
    const nobodys = await worked(session, "last", null, 2);
    isRemoved(session, nobodys);
    await session.signIn(0, ANNA);
    const hers = await session.open("last");
    await hers.press("open-begun");
    await follows(session, hers);
    expect([hers.ref, tables(hers), hers.offers.includes("keep-as-new-plan")]).toEqual([nobodys, [2], true]);
  });

  it("they open the work that nobody had sent, in a plan of nobody's: from then on they come back to it as to one of their own", async () => {
    const { session, tab } = await started("last");
    session.answers = false;
    await setTable(session, tab);
    session.lose(asks(session, tab, "save"), "failed");
    tab.close();
    session.answers = true;
    await session.signIn(0, ANNA);
    const theirs = await session.open(tab.ref);
    expect([tables(theirs), theirs.offers.includes("bring-along")]).toEqual([[], true]);
    await theirs.press("bring-along");
    await session.settle();
    theirs.close();
    const back = await session.open("last");
    expect([back.ref, back.person, tables(back)]).toEqual([tab.ref, "anna", [1]]);
    allIsWell(session);
  });

  it("somebody else signs in while a plan is being begun without the sign-in: it is theirs that is begun", async () => {
    const session = new Session(serverWith([]));
    await session.signIn(0, ANNA);
    session.answers = false;
    const tab = await session.open("new", { person: "anna" });
    // The token may only have been an old one: it is asked for once more.
    for (let asked = 0; asked < 2; asked += 1) {
      session.answer(asks(session, tab, "make"), { kind: "response", status: 401, isJson: true, json: { error: "Your sign-in has ended.", code: "SIGN_IN_ENDED" } });
      await session.settle();
    }
    expect(card(tab)[0]).toBe("not-begun");
    await tab.outcome?.act("open-without-sign-in");
    await session.settle();
    expect([tab.person, asks(session, tab, "make").asked.what]).toEqual(["anonymous", "make"]);
    await session.signIn(0, { kind: "signed-in", personId: "ben", name: "Ben" });
    session.answers = true;
    await session.settle();
    expect([tab.person, session.server.plans[tab.ref]?.owner]).toEqual(["ben", "ben"]);
    allIsWell(session);
  });

  it("they write a guest's name in a plan of nobody's, and nothing else: that is work of theirs too, though it never leaves this device", async () => {
    const { session, tab } = await started("last");
    await setTable(session, tab);
    tab.close();
    await session.signIn(0, ANNA);
    const theirs = await session.open(tab.ref);
    // Going from page to page in it is none, and leaves its trace in the tab all the same.
    theirs.plan?.store.write("visit", "[]");
    await session.settle();
    expect(card(await session.open("last"))[0]).toBe("begun-before");
    theirs.plan?.store.write("cards", "[]");
    await session.settle();
    expect((await session.open("last")).ref).toBe(tab.ref);
    allIsWell(session);
  });

  it("they sign out over work that has not been sent, in a plan that they had come back to: its page no longer speaks of what was begun here, nor offers another", async () => {
    const session = begins(), older = await worked(session, "last", "anna", 1), tab = await session.open("new", { person: "anna" });
    await setTable(session, tab, 2);
    session.answers = false;
    await tab.change(moved(5, 2));
    tab.close();
    const back = await session.open("last");
    await session.settle();
    session.answers = true;
    await session.settle();
    session.answers = false;
    expect([back.ref === tab.ref, back.ref === older, back.offers.includes("open-begun"), back.offers.includes("new-plan"), back.shown.detail?.includes("begun here")]).toEqual([true, false, true, true, true]);
    await session.signIn(0, { kind: "signed-out" });
    expect([back.person, back.offers.includes("open-begun"), back.offers.includes("new-plan"), back.shown.detail?.includes("begun here") ?? false]).toEqual(["anna", false, false, false]);
  });

  it("they only look at a plan of nobody's in two tabs: it is not counted as one that they worked on", async () => {
    const { session, tab } = await started("last");
    await setTable(session, tab);
    tab.close();
    await session.signIn(0, ANNA);
    const [first, second] = [await session.open(tab.ref), await session.open(tab.ref)];
    // What one of them has written to the device the other hears of, and nobody has laid anything out.
    session.server = { ...session.server, plans: { ...session.server.plans, [tab.ref]: { ...only(session), removals: only(session).removals + 1 } } };
    await second.reopen();
    await session.pass(120_000);
    for (const one of [first, second]) one.close();
    expect(card(await session.open("last"))[0]).toBe("begun-before");
    allIsWell(session);
  });

  it("somebody who has signed out had laid out nobody's plan, and it is seen empty before that is saved: it is still come back to", async () => {
    for (const isOffline of [true, false]) {
      const { session, tab } = await started("last");
      tab.close();
      await session.signIn(0, ANNA);
      const hers = await session.open(tab.ref);
      session.answers = false;
      await setTable(session, hers);
      const save = asks(session, hers, "save");
      hers.close();
      await session.signIn(0, { kind: "signed-out" });
      // The copy that this device has for whoever is here now is the empty one, and so is the platform's until her change arrives.
      const next = await session.open("last");
      for (let one = session.wire.find((sent) => sent.tab === next); one !== undefined && next.plan === null; one = session.wire.find((sent) => sent.tab === next)) {
        if (isOffline) session.lose(one, "failed");
        else {
          session.arrive(one);
          session.answer(session.wire.find((sent) => sent.tab === next) ?? one);
        }
        await session.settle();
      }
      expect([isOffline, next.ref, tables(next)]).toEqual([isOffline, tab.ref, []]);
      // Nobody could say more of it to the one, and to the other it is said that there is a newer version.
      if (isOffline) next.close();
      session.arrive(save);
      session.answers = true;
      await session.settle();
      await session.pass(70_000);
      next.close();
      const other = await session.open("new");
      expect([isOffline, other.offers.includes("open-begun")]).toEqual([isOffline, true]);
      await other.press("open-begun");
      await session.settle();
      await follows(session, other);
      expect([other.ref, tables(other)]).toEqual([tab.ref, [1]]);
      allIsWell(session);
    }
  });

  it("the connection comes back, and the page has nobody's plan empty still as somebody left it laid out: it is what whoever sits here comes back to, and not an empty one begun since", async () => {
    for (const windows of [1, 2]) {
      const session = begins(), first = await session.open("last", { person: null });
      first.close();
      const before = await worked(session, "new", null, 1);
      await session.signIn(0, ANNA);
      await worked(session, first.ref, "anna", 2);
      await session.signIn(0, { kind: "signed-out" });
      // Whoever is here now has it on this device as it was: empty.
      session.answers = false;
      const pages = [await session.open(first.ref)];
      if (windows > 1) pages.push(await session.open(first.ref));
      for (const page of pages) for (let one = session.wire.find((sent) => sent.tab === page); one !== undefined && page.plan === null; one = session.wire.find((sent) => sent.tab === page)) {
        session.lose(one, "failed");
        await session.settle();
      }
      expect([windows, pages.map(tables)]).toEqual([windows, pages.map(() => [])]);
      session.answers = true;
      await session.pass(70_000);
      const empty = await session.open("new");
      // The window that is left has the plan to itself from then on, and has not asked the platform anything itself.
      session.answers = false;
      for (const page of [...pages, empty]) {
        page.close();
        await session.settle();
      }
      for (const one of session.wire.filter(({ tab }) => tab.closed)) session.lose(one, "failed");
      session.answers = true;
      const next = await session.open("last");
      expect([windows, next.ref === before, next.ref === empty.ref, next.ref, tables(next)]).toEqual([windows, false, false, first.ref, [2]]);
      allIsWell(session);
    }
  });

  it("they start a new one instead: it is their account's, and from then on theirs is the one that opens", async () => {
    const { session, tab } = await started("last");
    await setTable(session, tab);
    const nobodys = only(session).id;
    tab.close();
    await session.signIn(0, ANNA);
    const hers = await session.open("last");
    await presses(session, hers, "new-plan");
    await follows(session, hers);
    const own = plans(session).find(({ owner }) => owner === "anna");
    expect([plans(session).length, hers.ref]).toEqual([2, own?.id]);
    hers.close();
    const again = await session.open("last");
    expect(again.ref).toBe(own?.id);
    // And with nobody signed in it is the other one again.
    again.close();
    await session.signIn(0, { kind: "signed-out" });
    expect((await session.open("last", { person: null })).ref).toBe(nobodys);
    allIsWell(session);
  });

  it("nobody is asked about one with nothing in it", async () => {
    const { session, tab } = await started("last");
    tab.close();
    await session.signIn(0, ANNA);
    const hers = await session.open("last");
    expect([hers.outcome?.kind, plans(session).map(({ owner }) => owner)]).toEqual(["empty", [null, "anna"]]);
  });

  it("the plan of the one before is not opened for the next, nor told of", async () => {
    const { session, tab } = await started("last", { person: "anna" });
    await setTable(session, tab);
    const annas = only(session).id;
    tab.close();
    await session.signIn(0, { kind: "signed-in", personId: "ben" });
    const bens = await session.open("last", { person: "ben" });
    expect(bens.ref).not.toBe(annas);
    expect(bens.shown.detail ?? "").not.toContain("begun");
    bens.close();
    await session.signIn(0, { kind: "signed-out" });
    const nobodys = await session.open("last", { person: null });
    expect([annas, bens.ref]).not.toContain(nobodys.ref);
    expect(plans(session)).toHaveLength(3);
    allIsWell(session);
  });

  it("saved to an account it is theirs to come back to, and no longer opens for whoever comes with nobody signed in", async () => {
    const { session, tab } = await started("last");
    await setTable(session, tab);
    const plan = only(session).id;
    await tab.press("to-account");
    tab.close();
    await session.signIn(0, ANNA);
    tab.start();
    await session.settle();
    expect(only(session).owner).toBe("anna");
    tab.close();
    expect((await session.open("last")).ref).toBe(plan);
    await session.signIn(0, { kind: "signed-out" });
    const next = await session.open("last", { person: null });
    expect(next.ref).not.toBe(plan);
    allIsWell(session);
  });
});

describe("the platform does not answer as it should", () => {
  it("the answer is lost on its way: it is asked again under the same id, and there is one plan", async () => {
    const { session, tab } = await asking("last");
    await answers(session, "make", null, true);
    session.answers = true;
    await session.pass(1100);
    expect(new Set(makings(session)).size).toBe(1);
    expect([makings(session).length, tab.ref, tab.shown.words]).toEqual([2, only(session).id, "Saved"]);
    allIsWell(session);
  });

  it("the page is loaded again halfway: it goes on with the plan it was asking for", async () => {
    for (const ref of ["last", "new"]) {
      const { session, tab } = await asking(ref);
      const one = session.wire.find(({ asked }) => asked.what === "make");
      if (one !== undefined) session.arrive(one);
      session.answers = true;
      await tab.reopen();
      expect([new Set(makings(session)).size, tab.ref]).toEqual([1, only(session).id]);
      allIsWell(session);
    }
  });

  it("the tab is closed halfway, or a second one is opened beside it: at the planner's own address there is one plan", async () => {
    for (const closes of [true, false]) {
      const { session, tab } = await asking("last");
      const one = session.wire.find(({ asked }) => asked.what === "make");
      if (one !== undefined) session.arrive(one);
      if (closes) tab.close();
      const second = await session.open("last", { person: null });
      session.answers = true;
      await session.settle();
      expect([new Set(makings(session)).size, second.ref, ...(closes ? [] : [tab.ref])]).toEqual([1, only(session).id, ...(closes ? [] : [only(session).id])]);
      allIsWell(session);
    }
  });

  it("a tab that hears late that the plan is there does not make it the one begun last, where another has been begun since", async () => {
    const { session, tab } = await asking("last");
    await answers(session, "make", null, true);
    session.answers = true;
    // The second tab asks under the same id and is told, while the first waits to ask again.
    const second = await session.open("last", { person: null });
    const newer = await session.open("new", { person: null });
    await session.pass(1100);
    expect([tab.ref === second.ref, newer.ref === tab.ref]).toEqual([true, false]);
    expect((await session.open("last", { person: null })).ref).toBe(newer.ref);
    allIsWell(session);
  });

  it("they sign out while another plan is being made: they come back to their work, not to an empty plan that they never saw", async () => {
    const { session, tab } = await started("last", { person: "anna" });
    await setTable(session, tab);
    const work = tab.ref;
    session.answers = false;
    await session.open("new");
    const one = session.wire.find(({ asked }) => asked.what === "make");
    if (one !== undefined) session.arrive(one);
    await session.signIn(0, { kind: "signed-out" });
    session.answers = true;
    await session.settle();
    session.tabs.forEach((each) => { each.close(); });
    await session.signIn(0, ANNA);
    expect((await session.open("last")).ref).toBe(work);
  });

  it("whoever asks for another in two tabs means two", async () => {
    const { session, tab } = await started("new");
    const second = await session.open("new", { person: null });
    expect([plans(session).length, tab.ref === second.ref]).toEqual([2, false]);
    // At the same moment too, while neither has been answered.
    session.answers = false;
    await session.open("new", { person: null });
    await session.open("new", { person: null });
    expect(new Set(makings(session).slice(-2)).size).toBe(2);
    session.answers = true;
    await session.settle();
    expect(plans(session)).toHaveLength(4);
  });

  it("whoever comes back finds the one that they asked for last", async () => {
    const { session } = await started("new");
    const second = await session.open("new", { person: null });
    expect((await session.open("last", { person: null })).ref).toBe(plans(session).length === 2 ? second.ref : "");
  });

  it("the page of another keeps nothing of how the one before was looked at, wherever it is asked for", async () => {
    const { session, tab } = await started("last");
    await setTable(session, tab);
    tab.close();
    const back = await session.open("last", { person: null });
    await back.press("new-plan");
    expect(back.went).toEqual([{ kind: "plan", ref: "new", afresh: true }]);
    // And from the card of one that is gone.
    isTidied(session, tab.ref);
    isRemoved(session, tab.ref);
    const gone = await session.open(tab.ref, { person: null });
    await presses(session, gone, "new-plan");
    expect(gone.went).toEqual([{ kind: "plan", ref: "new", afresh: true }]);
  });

  it("no answer comes three times: it says so, and Try again makes no second plan", async () => {
    const { session, tab } = await asking("new");
    await answers(session, "make", null, true);
    await session.pass(1100);
    await answers(session, "make", { kind: "none", why: "timeout" });
    await session.pass(2100);
    await answers(session, "make", { kind: "response", status: 502, isJson: false, json: null });
    expect(card(tab)).toEqual(["not-begun", "A new plan couldn’t be started", "Venviewer did not answer. Trying again doesn’t make a second plan.", ["Try again"]]);
    expect(tab.ref).toBe("new");
    session.answers = true;
    await presses(session, tab, "retry");
    expect([new Set(makings(session)).size, tab.ref, tab.shown.words]).toEqual([1, only(session).id, "Saved"]);
    allIsWell(session);
  });

  it("with no connection nothing is asked, and it says why", async () => {
    const { session, tab } = await started("last", { person: null, online: false });
    expect(card(tab)).toEqual(["not-begun", "A new plan couldn’t be started", "You’re offline. Try again when you’re back online.", ["Try again"]]);
    expect(makings(session)).toEqual([]);
    tab.online = true;
    await presses(session, tab, "retry");
    expect(tab.ref).toBe(only(session).id);
  });

  it("the platform cannot be reached while the browser is online: nobody is told that they are offline, for the plan may have been made", async () => {
    const { session, tab } = await asking("new");
    for (const wait of [1100, 2100, 0]) {
      await answers(session, "make", null, true);
      await session.pass(wait);
    }
    expect([card(tab)[2], plans(session).length]).toEqual(["Venviewer did not answer. Trying again doesn’t make a second plan.", 1]);
  });

  it("none can be begun, and they have one with something in it here: the card leads back to it", async () => {
    for (const how of ["closed", "too-many", "offline"]) {
      const session = begins(), first = await worked(session, "last", null, 1);
      if (how === "closed") session.server = { ...session.server, switches: { ...session.server.switches, newPlans: "closed" } };
      session.answers = how === "closed";
      const tab = await session.open("new", { person: null, online: how !== "offline" });
      if (how === "too-many") await answers(session, "make", refusal(429, "RATE_LIMITED", { details: { retryAfterSeconds: 1500 } }));
      expect([tab.outcome?.code, tab.outcome?.actions.map(({ label }) => label)]).toEqual([how, ["Try again", "Open the last plan"]]);
      session.answers = true;
      tab.online = true;
      await presses(session, tab, "open-begun");
      await follows(session, tab);
      expect([tab.ref, tables(tab)]).toEqual([first, [1]]);
      allIsWell(session);
    }
  });

  it("too many were asked for: a short wait passes by itself, and of a long one they are told until when", async () => {
    const { session, tab } = await asking("new");
    await answers(session, "make", refusal(429, "RATE_LIMITED", { details: { retryAfterSeconds: 4 } }));
    await session.pass(3900);
    expect(makings(session)).toHaveLength(1);
    await session.pass(200);
    expect(makings(session)).toHaveLength(2);
    await answers(session, "make", refusal(429, "RATE_LIMITED", { details: { retryAfterSeconds: 1500 } }));
    expect(card(tab)).toEqual(["not-begun", "A new plan couldn’t be started", expect.stringMatching(/^Too many were asked for from this network\. Try again after [0-9]{2}:[0-9]{2}\.$/u), ["Try again"]]);
    expect(plans(session)).toHaveLength(0);
  });

  it("no plan can be made now: whoever has an account is shown the way home", async () => {
    for (const [person, offers] of [[null, ["Try again"]], ["anna", ["Try again", "Go to your home page"]]] as const) {
      const session = begins();
      session.server = { ...session.server, switches: { ...session.server.switches, newPlans: "closed" } };
      const tab = await session.open("last", { person });
      expect(card(tab)).toEqual(["not-begun", "New plans can’t be started just now", "Try again later. Plans that were started before still open.", offers]);
      expect(makings(session)).toHaveLength(1);
    }
  });

  it("the sign-in has ended: a fresh token is tried once, then they sign in again or start without", async () => {
    const { session, tab } = await asking("new", "anna");
    await answers(session, "make", refusal(401, "UNAUTHORIZED"));
    expect([makings(session).length, session.askedAfresh]).toEqual([2, 1]);
    await answers(session, "make", refusal(401, "UNAUTHORIZED"));
    expect(card(tab)).toEqual(["not-begun", "Your sign-in has ended", "Sign in again, or start without signing in.", ["Sign in", "Start without signing in"]]);
    session.answers = true;
    await presses(session, tab, "open-without-sign-in");
    expect([only(session).owner, tab.ref]).toEqual([null, only(session).id]);
  });

  it("the sign-in has ended, and they come back to a plan with nothing in it: it is not given up for that", async () => {
    const { session, tab } = await started("last", { person: "anna" });
    tab.close();
    session.answers = false;
    const again = await session.open("last", { person: "anna" });
    for (let one = session.wire[0]; one !== undefined; one = session.wire[0]) await answers(session, one.asked.what, refusal(401, "SIGN_IN_ENDED"));
    // Their own plan is there, as this device has it, and its page asks them to sign in.
    expect([again.ref, again.outcome?.kind, again.offers.includes("sign-in")]).toEqual([only(session).id, "empty", true]);
    session.answers = true;
    again.close();
    expect((await session.open("last", { person: "anna" })).ref).toBe(only(session).id);
    expect(plans(session)).toHaveLength(1);
  });

  it("the sign-in cannot be checked just now: nobody is told that it has ended", async () => {
    const { session, tab } = await asking("new", "anna");
    for (const wait of [1100, 2100, 0]) {
      await answers(session, "make", refusal(503, "SIGN_IN_UNAVAILABLE"));
      await session.pass(wait);
    }
    expect(card(tab)).toEqual(["not-begun", "Your sign-in couldn’t be checked", "Try again in a moment, or start without signing in.", ["Try again", "Start without signing in"]]);
  });

  it("the id is another plan's: one more is tried, and no more than that", async () => {
    const { session, tab } = await asking("new");
    await answers(session, "make", refusal(409, "PLAN_ID_TAKEN"));
    expect(new Set(makings(session)).size).toBe(2);
    await answers(session, "make", refusal(409, "PLAN_ID_TAKEN"));
    expect([new Set(makings(session)).size, tab.outcome?.kind]).toEqual([2, "not-begun"]);
    // What was refused is not asked for again.
    session.answers = true;
    await presses(session, tab, "retry");
    expect([new Set(makings(session)).size, tab.ref]).toEqual([3, only(session).id]);
  });
});

describe("the browser, or whoever sits before it", () => {
  it("a browser that keeps nothing is given no plan that nobody could open again", async () => {
    const session = begins();
    Object.assign(session.deviceAt(0), { refusesSecrets: true });
    const tab = await session.open("last", { person: null });
    expect(card(tab)).toEqual(["not-begun", "A new plan couldn’t be started", "This browser keeps nothing for this page, so you couldn’t open the plan again. A private window can be the reason.", ["Try again"]]);
    expect(makings(session)).toEqual([]);
  });

  it("a full device: whoever is signed in is not given one more plan at each visit, and has their own on their home page", async () => {
    const session = begins();
    session.deviceAt(0).full = true;
    const tab = await session.open("last", { person: "anna" });
    expect(card(tab)).toEqual(["not-begun", "Your last plan couldn’t be found here", "This browser keeps nothing for this page. Your plans are on your home page.", ["Start a new plan", "Go to your home page"]]);
    expect(makings(session)).toEqual([]);
    // By their own press there is one, at its own address.
    await presses(session, tab, "new-plan");
    await follows(session, tab);
    expect([tab.ref, only(session).owner]).toEqual([only(session).id, "anna"]);
  });

  it("somebody signs in while the plan is being made: they get one of their own, and what was made for nobody stays nobody's", async () => {
    const { session, tab } = await asking("new");
    await session.signIn(0, ANNA);
    session.answers = true;
    await session.settle();
    const own = plans(session).find(({ owner }) => owner === "anna");
    expect([plans(session).map(({ owner }) => owner), tab.ref]).toEqual([[null, "anna"], own?.id]);
    allIsWell(session);
  });

  it("somebody else signs in before the platform has heard of it: they do not ask under the id of the one before", async () => {
    const { session, tab } = await asking("last", "anna");
    await answers(session, "make", null);
    tab.close();
    await session.signIn(0, { kind: "signed-in", personId: "ben" });
    session.answers = true;
    await session.open("last");
    expect([makings(session).length, new Set(makings(session)).size, only(session).owner]).toEqual([2, 2, "ben"]);
    allIsWell(session);
  });

  it("the browser forgets a plan's secret before the plan is made: another one is asked for, which it can open", async () => {
    const { session, tab } = await asking("last");
    await answers(session, "make", null);
    tab.close();
    session.deviceAt(0).secrets.clear();
    session.answers = true;
    const again = await session.open("last", { person: null });
    expect([again.outcome?.kind, only(session).id === makings(session)[0], session.deviceAt(0).secrets.has(again.ref)]).toEqual(["empty", false, true]);
    allIsWell(session);
  });

  it("two tabs are opened one after the other: both are on the one plan", async () => {
    const { session, tab } = await started("last");
    const second = await session.open("last", { person: null });
    expect(second.ref).toBe(tab.ref);
    allIsWell(session);
  });
});
