import { describe, expect, it } from "vitest";
import { PLAN_HISTORY_PAGE } from "@omnitwin/types/plan-earlier";
import { lookBack, NOT_LOOKING_BACK, type Sought } from "../../core/protocol/history.js";
import { HISTORY_WORDS, NOTICE_WORDS } from "../../core/protocol/words.js";
import { A_TABLE } from "../../model/protocol/history.js";
import { annasPlan, documentOf, moved, piece, PLAN } from "../../model/protocol/made-up.js";
import type { ServerPlan, ServerState, ServerVersion } from "../../model/protocol/server.js";
import { Session, type Sending, type Tab } from "../../model/protocol/session.js";
import type { NetworkAnswer } from "../../ports/index.js";
import { allIsWell, placeHere, planAt, standing } from "./at-the-page.js";

// ---------------------------------------------------------------------------
// The plan as it was sent, and as it was approved (contract 6.6): while the
// page shows another version than the venue has, one press opens "Earlier
// versions" at the one that went. The list is read as far back as it takes.
// ---------------------------------------------------------------------------

const OPEN = { saveRoute: "open", adoption: "open", newPlans: "open", sendRoute: "open" } as const, SECRET = "the secret of the browser that made it", WENT_AT = "2026-12-24T11:42:00.000Z";
const tables = (...at: readonly number[]): ServerVersion["document"] => documentOf(...at.map((positionX, count) => piece(count + 1, { assetDefinitionId: A_TABLE, positionX })));
const version = (revision: number, at: string, document: ServerVersion["document"], person = "anna"): ServerVersion => ({ revision, at, document, by: `${person}'s browser`, person, saveId: null });
const FIRST = version(1, "2026-12-24T09:00:00.000Z", tables(1)), THE_ONE = version(2, "2026-12-24T11:40:00.000Z", tables(1, 4)), SINCE = version(3, "2026-12-24T11:50:00.000Z", tables(1, 4, 8), "ben");
const went = (review: ServerPlan["review"], versions: readonly ServerVersion[] = [FIRST, THE_ONE, SINCE], revision = THE_ONE.revision): Partial<ServerPlan> => ({
  review, sentAt: WENT_AT, versions, sends: [{ key: "one", revision, version: 2, created: true, sentBy: "anna", sentAt: WENT_AT }],
  frozen: [{ version: 2, revision, document: THE_ONE.document, contentDigest: "", frozenAt: WENT_AT, name: "A made-up plan", approved: review === "approved" || review === "archived" }],
});
const theServer = (more: Partial<ServerPlan>, server: Partial<Omit<ServerState, "plans">> = {}): ServerState => annasPlan(more, { switches: OPEN, staff: ["ben"], ...server });
async function opened(more: Partial<ServerPlan>, person: string | null = "anna", server: Partial<Omit<ServerState, "plans">> = {}): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const session = new Session(theServer(more, server));
  if (person === null) session.deviceAt(0).secrets.set(PLAN, SECRET);
  return { session, tab: await session.open(PLAN, { person }) };
}

/** Beside the plan, or with the line that says that the venue approved it: in one of the two places, never in both. */
const button = (tab: Tab): string | null => {
  const beside = tab.shown.actions.filter(({ id }) => id === "see-what-went"), see = tab.sending.answer?.see ?? null;
  const all = see === null ? beside : [...beside, see];
  expect(all.length).toBeLessThanOrEqual(1);
  return all[0]?.label ?? null;
};
const placesIn = (room: string | undefined): readonly number[] => (JSON.parse(room ?? "{\"objects\":[]}") as { readonly objects: readonly { readonly positionX: number }[] }).objects.map(({ positionX }) => positionX);
/** Which version stands open in the sheet, and where its tables are. */
const looksAt = (tab: Tab): readonly unknown[] => [tab.earlier.version?.revision, placesIn(tab.earlier.version?.room)];
const does = (session: Session): readonly string[] => session.asked.flatMap((one) => (one.what === "history" ? [one.does.what === "list" ? `list ${String(one.does.before)}` : `${one.does.what} ${String(one.does.revision)}`] : []));
const LOST: NetworkAnswer = { kind: "none", why: "timeout" };
function onItsWay(session: Session): Sending {
  const one = session.wire.filter((sending) => sending.asked.what === "history" && !sending.alone).at(-1);
  if (one === undefined) throw new Error("Nothing of the sheet is on its way");
  return one;
}
async function answered(session: Session, by?: NetworkAnswer): Promise<void> {
  const one = onItsWay(session);
  if (by === undefined) {
    session.arrive(one);
    session.answer(onItsWay(session));
  } else one.answered(by);
  session.wire = session.wire.filter((other) => other.asked !== one.asked);
  await session.settle();
}
async function threeTimesLost(session: Session): Promise<void> {
  for (const wait of [1_000, 3_000, 0]) {
    await answered(session, LOST);
    if (wait > 0) await session.pass(wait);
  }
}
/** The one that went, and after it one save an hour. */
const longAgo = (count: number): readonly ServerVersion[] =>
  [FIRST, THE_ONE, ...Array.from({ length: count }, (_, at) => version(at + 3, new Date(Date.parse("2026-12-24T11:50:00.000Z") - (count - at) * 60_000 + count * 60_000).toISOString(), tables(at + 10), at % 2 === 0 ? "ben" : "anna"))];

describe("the plan as it was sent, and as it was approved", () => {
  it("while the page shows what was sent there is no such button; after the administrator's first change there is, at once", async () => {
    const { session, tab } = await opened(went("submitted", [FIRST, THE_ONE]), "ben");
    expect([tab.shown.state, button(tab)]).toEqual(["saved", null]);
    session.answers = false;
    await tab.change(moved(20));
    await session.pass(1_600);
    expect([tab.shown.state, button(tab)]).toEqual(["saving", "See what was sent"]);
    session.answers = true;
    await session.settle();
    expect([tab.shown.state, button(tab)]).toEqual(["saved", "See what was sent"]);
    await tab.press("see-what-went");
    expect(looksAt(tab)).toEqual([2, [1, 4]]);
    expect(tab.earlier.version?.lines).toContain("Sent to The venue today at 11:42 as version 2");
    expect(tab.earlier).toMatchObject({ problem: null, working: null });
    allIsWell(session);
  });

  it.each([
    ["the client", "anna", "submitted", "See what was sent"], ["the client", "anna", "under_review", "See what was sent"], ["the client", "anna", "approved", "See what was approved"],
    ["the client", "anna", "archived", "See what was approved"], ["a manager of the venue", "dora", "approved", "See what was approved"], ["the venue's administrator", "ben", "approved", "See what was approved"],
  ] as const)("%s (%s) over a plan that is %s and was changed since: \"%s\", and it opens at that version", async (_who, person, review, label) => {
    const { session, tab } = await opened(went(review), person, { staff: ["ben", "dora"], held: ["dora"], names: { anna: "Anna", ben: "Ben", dora: "Dora" } });
    expect([tab.shown.state, button(tab)]).toEqual([person === "ben" ? "saved" : "view-only", label]);
    await tab.press("see-what-went");
    expect(looksAt(tab)).toEqual([2, [1, 4]]);
    expect(tab.earlier.version?.lines.includes("Approved today at 11:42")).toBe(label === "See what was approved");
    expect(does(session)).toEqual(["list null", "version 2"]);
    // What stands on the page is the plan as it is, before and after.
    await tab.looksBack((history) => { history.close(); });
    expect([tab.history.sheet, placeHere(tab), standing(session).room.pieces.length]).toEqual([null, 1, 3]);
    allIsWell(session);
  });

  it.each([
    ["was not changed since", "anna", went("approved", [FIRST, THE_ONE])],
    ["is its planner's to change again", "ben", { ...went("changes_requested"), answers: [{ status: "changes_requested", at: "2026-12-24T11:45:00.000Z", note: "Move the bar" }] }],
    ["was taken back", "ben", went("withdrawn")], ["was never sent", "ben", { versions: [FIRST, THE_ONE] }],
    ["went before anybody kept which version it was", "ben", { ...went("approved"), sends: [], frozen: [] }],
  ] as const)("a plan that %s has no such button, for %s", async (_which, person, more) => {
    const { session, tab } = await opened(more, person);
    expect(await tab.change(moved(20))).toBe(person === "ben");
    await session.pass(2_000);
    expect([planAt(session).versions.length > (more.versions?.length ?? 0), button(tab)]).toEqual([person === "ben", null]);
  });

  it("a visitor who went on after the enquiry sees what went with it, from the page that sent it and after a reload", async () => {
    const { session, tab } = await opened({ owner: null, secret: SECRET, versions: [FIRST, THE_ONE] }, null);
    await tab.opensForm();
    await tab.sendsEnquiry({ email: "ella@example.com" });
    await tab.shutsForm();
    expect(button(tab)).toBeNull();
    await tab.change(moved(20));
    await session.pass(2_000);
    expect([tab.shown.detail?.includes("It has changed since then."), button(tab)]).toEqual([true, "See what was sent"]);
    await tab.press("see-what-went");
    expect(looksAt(tab)).toEqual([2, [1, 4]]);
    await tab.looksBack((history) => { history.close(); });
    await tab.reopen();
    expect(button(tab)).toBe("See what was sent");
    // The venue reads the same of it. Whoever has only the address is told of no enquiry, and offered nothing.
    const [theirs, link] = [await session.open(PLAN, { person: "ben", device: 1 }), await session.open(PLAN, { person: null, device: 2 })];
    expect([button(theirs), button(link)]).toEqual(["See what was sent", null]);
    await theirs.press("see-what-went");
    expect(looksAt(theirs)).toEqual([2, [1, 4]]);
    allIsWell(session);
  });

  it("the page that sent it knows which version went before the plan is read again", async () => {
    const { session, tab } = await opened({ owner: null, secret: SECRET, versions: [FIRST, THE_ONE] }, null);
    await tab.opensForm();
    session.answers = false;
    await tab.sendsEnquiry({ email: "ella@example.com" });
    const sent = (): Sending | undefined => session.wire.find(({ asked, alone }) => asked.what === "enquire" && !alone);
    const one = sent();
    if (one === undefined) throw new Error("The enquiry is not on its way");
    session.arrive(one);
    session.answer(sent() ?? one);
    await session.settle();
    await tab.shutsForm();
    await tab.change(moved(20));
    await session.pass(1_600);
    expect([tab.shown.state, button(tab)]).toEqual(["saving", "See what was sent"]);
    await tab.press("see-what-went");
    expect(does(session)).toEqual(["list null"]);
    session.answers = true;
    await session.settle();
    expect(looksAt(tab)).toEqual([2, [1, 4]]);
    allIsWell(session);
  });

  it("what the plan's line says of a room that was not brought back goes, as it does when the sheet is opened by its own button", async () => {
    const { session, tab } = await opened(went("submitted"), "ben");
    await tab.press("see-what-went");
    session.answers = false;
    await tab.looksBack((history) => { history.bringBack(); });
    await tab.looksBack((history) => { history.close(); });
    await answered(session, { kind: "response", status: 409, isJson: true, json: { error: "No.", code: "PLAN_VERSION_UNFIT" } });
    expect(tab.shown.detail).toContain(NOTICE_WORDS.notBroughtBack);
    session.answers = true;
    await session.settle();
    await tab.press("see-what-went");
    expect([looksAt(tab), tab.shown.detail?.includes(NOTICE_WORDS.notBroughtBack) ?? false]).toEqual([[2, [1, 4]], false]);
    allIsWell(session);
  });

  it.each([["refused", 1], ["without an answer", 3]] as const)("a room that was not brought back (%s) with the sheet shut: the sheet says why, by whichever button it is opened", async (how, tries) => {
    const said: unknown[] = [];
    for (const byThis of [true, false]) {
      const { session, tab } = await opened(went("submitted"), "ben");
      await tab.press("see-what-went");
      session.answers = false;
      await tab.looksBack((history) => { history.bringBack(); });
      await tab.looksBack((history) => { history.close(); });
      if (tries === 1) await answered(session, { kind: "response", status: 409, isJson: true, json: { error: "No.", code: "PLAN_VERSION_UNFIT" } });
      else await threeTimesLost(session);
      session.answers = true;
      await session.settle();
      expect([how, tab.shown.detail]).toEqual([how, expect.stringContaining(HISTORY_WORDS.title)]);
      if (byThis) await tab.press("see-what-went");
      else await tab.looksBack((history) => { history.open(); });
      said.push([tab.earlier.problem, tab.earlier.entries?.length]);
    }
    expect(said[0]).toEqual([expect.any(String), 2]);
    expect(said[0]).toEqual(said[1]);
  });

  it("the line and the press speak of one version: what the venue sent for review of a visitor's plan is not what the visitor sent", async () => {
    const { session, tab } = await opened({ owner: null, secret: SECRET, versions: [FIRST, THE_ONE] }, null);
    await tab.opensForm();
    await tab.sendsEnquiry({ email: "ella@example.com" });
    await tab.shutsForm();
    await session.pass(3_600_000);
    const theirs = await session.open(PLAN, { person: "ben", device: 1 });
    await theirs.change(moved(12));
    await session.pass(3_000);
    await theirs.opensForm();
    await theirs.sendsIt();
    // The version that they have sent themselves is the one that stands on their page.
    expect(button(theirs)).toBeNull();
    session.act({ type: "review", planId: PLAN, status: "changes_requested", note: "Move the bar" });
    await session.pass(61_000);
    for (const who of [{ person: null }, { person: "ben", device: 1 }] as const) {
      const again = await session.open(PLAN, who);
      expect([again.shown.detail?.includes("today at 12:00. It has changed since then."), button(again)]).toEqual([true, "See what was sent"]);
      await again.press("see-what-went");
      expect(looksAt(again)).toEqual([2, [1, 4]]);
      expect(again.earlier.version?.lines).toContain("Sent to The venue today at 12:00 as version 1");
    }
    allIsWell(session);
  });

  it("sent twice, it is the later one that the venue has; the one before is a line like any other", async () => {
    const third = version(3, "2026-12-24T11:50:00.000Z", tables(1, 4, 8)), fourth = version(4, "2026-12-24T11:55:00.000Z", tables(1, 4, 8, 12), "ben"), LATER = "2026-12-24T11:52:00.000Z";
    const one = went("submitted");
    const { session, tab } = await opened({
      ...one, versions: [FIRST, THE_ONE, third, fourth], sentAt: LATER, sends: [...one.sends ?? [], { key: "two", revision: 3, version: 3, created: true, sentBy: "anna", sentAt: LATER }],
      frozen: [...one.frozen ?? [], { version: 3, revision: 3, document: third.document, contentDigest: "", frozenAt: LATER, name: "A made-up plan", approved: false }],
    });
    await tab.press("see-what-went");
    expect(looksAt(tab)).toEqual([3, [1, 4, 8]]);
    allIsWell(session);
  });

  it("what they sent last was taken away at the platform while the page stood open: the sheet says that it isn't there, and opens no other in its place", async () => {
    const { session, tab } = await opened({ owner: null, secret: SECRET, versions: [FIRST, THE_ONE] }, null);
    const sends = async (): Promise<void> => {
      await tab.opensForm();
      await tab.sendsEnquiry({ email: "ella@example.com" });
      await tab.shutsForm();
      await session.pass(70_000);
    };
    await sends();
    for (const at of [12, 16]) {
      await tab.change(moved(at));
      await session.pass(3_000);
      if (at === 12) await sends();
    }
    const plan = planAt(session);
    session.server = { ...session.server, plans: { ...session.server.plans, [PLAN]: { ...plan, enquiries: (plan.enquiries ?? []).slice(0, 1), frozen: (plan.frozen ?? []).slice(0, 1) } } };
    expect(button(tab)).toBe("See what was sent");
    await tab.press("see-what-went");
    expect([tab.earlier.version, tab.earlier.problem, tab.earlier.entries?.length]).toEqual([null, HISTORY_WORDS.notThere, 3]);
  });

  it("a plan that was turned down, changed and then put away was approved by nobody, and isn't called so", async () => {
    const { session, tab } = await opened({ versions: [FIRST, THE_ONE] });
    await tab.opensForm();
    await tab.sendsIt();
    session.act({ type: "review", planId: PLAN, status: "rejected", note: "The hall is taken" });
    await session.pass(61_000);
    const back = await session.open(PLAN);
    await back.change(moved(17));
    await session.pass(3_000);
    session.act({ type: "review", planId: PLAN, status: "archived" });
    await session.pass(61_000);
    const away = await session.open(PLAN);
    expect(button(away)).toBe("See what was sent");
    await away.press("see-what-went");
    expect([looksAt(away), away.earlier.version?.lines.some((line) => line.startsWith("Approved"))]).toEqual([[2, [1, 4]], false]);
  });

  it("a page that waits to be loaded again for a newer version shows the very one that went, and offers it only once it has loaded that", async () => {
    const { session, tab } = await opened(went("submitted", [FIRST, THE_ONE]));
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await session.pass(61_000);
    expect([tab.offers.includes("reload"), button(tab)]).toEqual([true, null]);
    await tab.press("reload");
    expect([tab.offers.includes("reload"), button(tab)]).toEqual([false, "See what was sent"]);
    allIsWell(session);
  });

  it("the plan was taken back and sent again, and this page has not heard of it: the press shows the one that its line speaks of", async () => {
    const { session, tab } = await opened(went("submitted"));
    for (const status of ["withdrawn", "submitted"] as const) session.act({ type: "review", planId: PLAN, status });
    expect([planAt(session).sends?.length, tab.shown.detail?.includes("today at 11:42"), button(tab)]).toEqual([2, true, "See what was sent"]);
    await tab.press("see-what-went");
    expect(looksAt(tab)).toEqual([2, [1, 4]]);
    // Within the minute it hears of the second time, though the plan has the same word from the venue and the same version as before.
    await tab.looksBack((history) => { history.close(); });
    await session.pass(61_000);
    expect([tab.shown.detail?.includes("today at 11:42"), tab.shown.detail?.includes("today at 12:00"), button(tab)]).toEqual([false, true, null]);
  });

  it.each<readonly [what: string, which: Sought, numbers: readonly (number | null)[], opens: number | null]>([
    ["by the venue's number for it", { revision: null, version: 1 }, [2, 1], 3], ["by the plan's own version, as a page knows it that sent it itself", { revision: 3, version: null }, [2, 1], 3],
    ["the newest, where the plan names no number", { revision: null, version: null }, [2, 1], 5], ["the newest, where the list names none", { revision: null, version: 1 }, [null, null], 5],
    ["none, where the list has no such number", { revision: null, version: 7 }, [2, 1], null], ["none, where that version never went", { revision: 4, version: null }, [2, 1], null],
  ])("which one it is: %s", (_what, which, numbers, opens) => {
    const line = (revision: number, sentVersion: number | null, sentAt: string | null = WENT_AT): object =>
      ({ revision, first: revision, startedAt: WENT_AT, savedAt: WENT_AT, saves: 1, by: { who: "you", name: null }, pieces: 1, tables: 1, chairs: 0, plannedGuests: 0, sentAt, approvedAt: null, sentVersion, broughtBack: null, missingBefore: false });
    const entries = [line(6, null, null), line(5, numbers[0] ?? null), line(4, null, null), line(3, numbers[1] ?? null)];
    const { state } = lookBack(NOT_LOOKING_BACK, { type: "sought", which });
    const read = lookBack(state, { type: "answered", request: state.ask?.request ?? 0, answer: { kind: "response", status: 200, isJson: true, json: { data: { current: 6, entries, before: null, begins: "with-the-plan" } } } }).state;
    expect([read.list?.entries.length, read.ask?.does ?? null, read.trouble]).toEqual([4, opens === null ? null : { what: "version", revision: opens }, opens === null ? { why: "not-there" } : null]);
  });

  it("an older platform names no version: the list says when it went, and no number", () => {
    expect([HISTORY_WORDS.sent("The venue", "today at 11:42", null), HISTORY_WORDS.sent("The venue", "today at 11:42", 2)]).toEqual(["Sent to The venue today at 11:42", "Sent to The venue today at 11:42 as version 2"]);
  });

  it("further back than the first page of the list, it is read on until it stands there, and the sheet says what it is doing", async () => {
    const { session, tab } = await opened(went("approved", longAgo(PLAN_HISTORY_PAGE * 2 + 5)));
    session.answers = false;
    await tab.press("see-what-went");
    const working: (string | null)[] = [tab.earlier.working];
    for (let pages = 0; pages < 3; pages += 1) {
      await answered(session);
      working.push(tab.earlier.working);
    }
    expect(working).toEqual([HISTORY_WORDS.working.list, HISTORY_WORDS.working.more, HISTORY_WORDS.working.more, HISTORY_WORDS.working.version]);
    await answered(session);
    expect([looksAt(tab), tab.earlier.working, does(session).length]).toEqual([[2, [1, 4]], null, 4]);
    allIsWell(session);
  });

  it.each([["while the list is read", 0], ["further back", 1], ["at the version itself", 3]] as const)("the connection goes %s: the sheet says so, and \"Try again\" goes on to the same version", async (_where, answers) => {
    const { session, tab } = await opened(went("approved", longAgo(PLAN_HISTORY_PAGE * 2 + 5)));
    session.answers = false;
    await tab.press("see-what-went");
    for (let pages = 0; pages < answers; pages += 1) await answered(session);
    await threeTimesLost(session);
    expect([tab.earlier.version, tab.earlier.working, tab.earlier.againWords]).toEqual([null, null, "Try again"]);
    expect(tab.earlier.problem).toBe(answers === 3 ? HISTORY_WORDS.versionNotRead : HISTORY_WORDS.notRead);
    session.answers = true;
    await tab.looksBack((history) => { history.open(); });
    expect([looksAt(tab), tab.earlier.problem]).toEqual([[2, [1, 4]], null]);
    allIsWell(session);
  });

  it("where the list doesn't have it any more, the sheet says that and shows the list", async () => {
    const more = went("approved", [FIRST, THE_ONE, SINCE], 7), { session, tab } = await opened(more);
    expect(button(tab)).toBe("See what was approved");
    await tab.press("see-what-went");
    expect([tab.earlier.version, tab.earlier.problem, tab.earlier.working, tab.earlier.entries?.length]).toEqual([null, HISTORY_WORDS.notThere, null, 3]);
    // And that is no answer to whatever they do next.
    await tab.looksBack((history) => { history.look(1); });
    expect([tab.earlier.version?.revision, tab.earlier.problem]).toEqual([1, null]);
    allIsWell(session);
  });

  it("their sign-in is over as they press: nothing of the plan is shown, and nothing opens by itself after it", async () => {
    const { session, tab } = await opened(went("approved"));
    session.answers = false;
    await tab.press("see-what-went");
    for (let times = 0; times < 2; times += 1) await answered(session, { kind: "response", status: 401, isJson: true, json: { error: "Sign in.", code: "SIGN_IN_ENDED" } });
    expect([tab.earlier.entries, tab.earlier.version, tab.earlier.problem, tab.earlier.actions.map(({ id }) => id)]).toEqual([null, null, HISTORY_WORDS.signedOut, ["sign-in"]]);
    // The list may be read again before the page is left: it is the list, and nothing more.
    session.answers = true;
    await session.settle();
    await session.pass(61_000);
    expect(tab.earlier.version).toBeNull();
  });

  it("shut before it is there, nothing opens later; pressed again it starts afresh", async () => {
    const { session, tab } = await opened(went("approved", longAgo(PLAN_HISTORY_PAGE + 5)));
    session.answers = false;
    await tab.press("see-what-went");
    await tab.looksBack((history) => { history.close(); });
    await answered(session);
    expect([tab.history.sheet, does(session)]).toEqual([null, ["list null"]]);
    // Opened as ever, it is the list and nothing more.
    session.answers = true;
    await tab.looksBack((history) => { history.open(); });
    expect([tab.earlier.version, tab.earlier.entries?.length]).toEqual([null, PLAN_HISTORY_PAGE]);
    await tab.looksBack((history) => { history.close(); });
    await tab.press("see-what-went");
    expect(looksAt(tab)).toEqual([2, [1, 4]]);
    allIsWell(session);
  });

  it("pressed twice, it is asked for once; and a line that they press meanwhile is the one that opens", async () => {
    const { session, tab } = await opened(went("approved", longAgo(PLAN_HISTORY_PAGE + 5)));
    session.answers = false;
    await tab.press("see-what-went");
    await tab.press("see-what-went");
    expect(does(session)).toEqual(["list null"]);
    await answered(session);
    const line = tab.earlier.entries?.[3]?.revision ?? 0;
    await tab.looksBack((history) => { history.look(line); });
    session.answers = true;
    await session.settle();
    expect([tab.earlier.version?.revision, does(session).at(-1)]).toEqual([line, `version ${String(line)}`]);
    allIsWell(session);
  });

  it("a tab that waits for the other opens it for itself, and the other goes on as it was", async () => {
    const { session, tab } = await opened(went("approved"), "ben");
    const second = await session.open(PLAN, { person: "ben" });
    await second.press("see-what-went");
    expect([looksAt(second), tab.history.sheet]).toEqual([[2, [1, 4]], null]);
    allIsWell(session);
  });

  it("offline there is no such button: the sheet could show nothing", async () => {
    const { session, tab } = await opened(went("submitted"), "ben");
    expect(button(tab)).toBe("See what was sent");
    await tab.page("offline");
    expect(button(tab)).toBeNull();
    // A press that was on its way as the button went does nothing.
    await tab.press("see-what-went");
    expect([tab.history.sheet, does(session)]).toEqual([null, []]);
    await tab.change(moved(20));
    await session.pass(12_000);
    expect([tab.shown.state, button(tab)]).toEqual(["not-saved", null]);
    allIsWell(session);
  });

  it("a room can be brought back from there as from any other line, where the plan can be changed", async () => {
    const { session, tab } = await opened(went("submitted"), "ben");
    await tab.press("see-what-went");
    expect(tab.earlier.version?.bringWords).toBe(HISTORY_WORDS.bring);
    await tab.looksBack((history) => { history.bringBack(); });
    await session.pass(2_000);
    expect(planAt(session).versions.at(-1)?.document.room.pieces.map(({ positionX }) => positionX)).toEqual([1, 4]);
    // The room is the one that went, and the plan another version of it all the same: the venue has the one before.
    expect(button(tab)).toBe("See what was sent");
    allIsWell(session);
  });
});
