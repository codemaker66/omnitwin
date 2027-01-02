import { describe, expect, it } from "vitest";
import { deviceKey, scopeOf } from "../../core/records/scope.js";
import type { BridgeRecordV1 } from "../../core/records/types.js";
import { annasPlan, moved, piece, PLAN } from "../../model/protocol/made-up.js";
import { VENUE, type ServerPlan, type WorldAct } from "../../model/protocol/server.js";
import { Session, type Sending, type Tab } from "../../model/protocol/session.js";
import type { VenueAnswered } from "../../ports/studio-surface.js";
import { allIsWell, planAt, reads } from "./at-the-page.js";

// The venue asks for changes, or turns the plan down, and its mail leads the planner here (contract 6.1). They have to
// read what it asks where they mend it: the last answer and no earlier one, in every window, and in no other hands.

const OPEN = { saveRoute: "open", adoption: "open", newPlans: "open", sendRoute: "open" } as const;
const FIRE_DOOR = "Please leave the fire door clear.", TWO_TABLES = "Thank you. Two tables fewer, please.";
const UNREAD = "Their note has not loaded yet. It will show here.";
const asks = (note: string | null, status: Extract<WorldAct, { readonly type: "review" }>["status"] = "changes_requested"): WorldAct => ({ type: "review", planId: PLAN, status, note });
const said = (when: string, note: string | null, missing: string | null = null): VenueAnswered => ({ words: `The venue asked for changes today at ${when}.`, note, missing, approved: false, changed: null, see: null });

/** Sent at twelve, and answered a minute later. */
async function answered(note: string | null = FIRE_DOOR, more: Partial<ServerPlan> = {}): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const session = new Session(annasPlan(more, { staff: ["ben"], switches: OPEN }));
  const tab = await session.open(PLAN);
  await tab.opensForm();
  await tab.sendsIt();
  await session.pass(60_000);
  session.act(asks(note));
  await session.pass(61_000);
  return { session, tab };
}
/** Sent and answered within the minute: the page still says that the venue has it. */
async function sentAndAnswered(status: "changes_requested" | "rejected"): ReturnType<typeof answered> {
  const session = new Session(annasPlan({}, { switches: OPEN }));
  const tab = await session.open(PLAN);
  await tab.opensForm();
  await tab.sendsIt();
  await tab.shutsForm();
  session.act(asks(FIRE_DOOR, status));
  return { session, tab };
}
/** The same, and the page that was closed for changes meanwhile has been loaded again. */
async function answeredAndOpen(note?: string | null, more?: Partial<ServerPlan>): ReturnType<typeof answered> {
  const all = await answered(note, more);
  await all.tab.press("reload");
  return all;
}
/** Everything that this browser keeps of the site, and everything its tabs leave there for each other. */
const kept = (session: Session, tab: Tab): string => [...session.deviceOf(tab).kept.values()].join("\n");
const RECORD = deviceKey(scopeOf("anna", VENUE.id, PLAN), "bridge", "base");
const loads = (session: Session): number => session.sent("load").length;
/** The platform answers a question of this kind that the sign-in it came with is no good. */
async function isRefused(session: Session, what: "save" | "state" | "load"): Promise<void> {
  const one = session.wire.find(({ asked, alone }) => asked.what === what && !alone);
  if (one === undefined) throw new Error(`No ${what} is on its way`);
  session.arrive(one);
  const there = session.wire.find(({ asked, alone }) => asked.what === what && !alone);
  if (there === undefined) throw new Error(`No ${what} has come`);
  session.answer(there, { kind: "response", status: 401, isJson: true, json: { error: "Your sign-in has ended.", code: "SIGN_IN_ENDED" } });
  await session.settle();
}
/** The plan with the venue, in three windows. */
async function three(): Promise<{ readonly session: Session; readonly tabs: readonly [Tab, Tab, Tab] }> {
  const session = new Session(annasPlan({}, { switches: OPEN }));
  session.act({ type: "review", planId: PLAN, status: "submitted" });
  return { session, tabs: [await session.open(PLAN), await session.open(PLAN), await session.open(PLAN)] };
}

describe("the venue has asked for changes", () => {
  it("the page that is open says so within a minute, with what the venue wrote, and once it is loaded again the plan can be mended and sent", async () => {
    const { session, tab } = await answered();
    expect([tab.sending.answer, reads(tab)]).toEqual([said("12:01", FIRE_DOOR), "View only | This plan can be changed again. Reload to change it."]);
    await tab.press("reload");
    expect([tab.sending.answer, reads(tab), tab.sending.button]).toEqual([said("12:01", FIRE_DOOR), "Saved", "Send to The venue"]);
    allIsWell(session);
  });

  it("opened from the venue's mail on another device, the plan says it at once, and again after a reload", async () => {
    const { session } = await answered();
    const phone = await session.open(PLAN, { device: 1 });
    expect(phone.sending.answer).toEqual(said("12:01", FIRE_DOOR));
    await phone.reopen();
    expect(phone.sending.answer).toEqual(said("12:01", FIRE_DOOR));
    allIsWell(session);
  });

  it("a day later it says on which day", async () => {
    const { session, tab } = await answered();
    await session.pass(24 * 3_600_000);
    await tab.reopen();
    expect(tab.sending.answer?.words).toMatch(/^The venue asked for changes on \w+ at 12:01\.$/u);
    allIsWell(session);
  });

  it("turned down: that is said, with why", async () => {
    const { session } = await answered();
    session.act(asks("We have no room that night.", "rejected"));
    const phone = await session.open(PLAN, { device: 1 });
    expect(phone.sending.answer).toEqual({ words: "The venue turned this plan down today at 12:02.", note: "We have no room that night.", missing: null, approved: false, changed: null, see: null });
    allIsWell(session);
  });

  it("it stays while the plan is mended and saved, and goes when the plan is sent again", async () => {
    const { session, tab } = await answeredAndOpen();
    await tab.change(moved(3));
    await session.pass(5000);
    expect([tab.shown.words, tab.sending.answer]).toEqual(["Saved", said("12:01", FIRE_DOOR)]);
    await tab.opensForm();
    expect(tab.sending.answer).toEqual(said("12:01", FIRE_DOOR));
    // What they asked for is the first thing in the form, before what goes.
    expect([tab.form.title, tab.form.lines[0]]).toEqual(["Send it to The venue again?", `They wrote: “${FIRE_DOOR}”`]);
    await tab.sendsIt();
    expect([tab.form.title, tab.sending.answer]).toEqual(["Sent to The venue today at 12:02", null]);
    allIsWell(session);
  });

  it("the plan is taken back at another device instead: nothing is said of it any more", async () => {
    const { session, tab } = await answeredAndOpen();
    session.act({ type: "review", planId: PLAN, status: "withdrawn" });
    await session.pass(61_000);
    expect([planAt(session).review, tab.sending.answer]).toEqual(["withdrawn", null]);
    allIsWell(session);
  });

  it("they press Withdraw before they have heard of it: the plan is taken back, and nothing is said of an answer", async () => {
    const { session, tab } = await sentAndAnswered("changes_requested");
    await tab.press("withdraw");
    await session.pass(1000);
    expect([planAt(session).review, tab.sending.answer]).toEqual(["withdrawn", null]);
    allIsWell(session);
  });

  it("the venue has turned it down, and they press Withdraw before they have heard of it: that it was turned down is said at once, and why as soon as the plan can be read", async () => {
    const { session, tab } = await sentAndAnswered("rejected");
    session.answers = false;
    await tab.press("withdraw");
    const press = (): Sending => {
      const one = session.wire.find(({ asked }) => asked.what === "withdraw");
      if (one === undefined) throw new Error("It never left");
      return one;
    };
    session.arrive(press());
    session.answer(press());
    await session.settle();
    expect(tab.sending.answer).toEqual({ words: "The venue turned this plan down.", note: null, missing: UNREAD, approved: false, changed: null, see: null });
    session.answers = true;
    await session.pass(61_000);
    expect(tab.sending.answer).toEqual({ words: "The venue turned this plan down today at 12:00.", note: FIRE_DOOR, missing: null, approved: false, changed: null, see: null });
    allIsWell(session);
  });

  it("the browser freezes the page while it asks how the plan stands, and that question is gone: it asks again as it wakes, and hears of the answer", async () => {
    const { session, tab } = await sentAndAnswered("changes_requested");
    session.answers = false;
    await session.pass(61_000);
    expect(session.wire.filter(({ asked, alone }) => asked.what === "state" && !alone)).toHaveLength(1);
    tab.sleeps("kept");
    await session.pass(5000);
    session.answers = true;
    await tab.wakes("restored");
    await session.pass(2000);
    expect(tab.sending.answer).toEqual(said("12:00", FIRE_DOOR));
    allIsWell(session);
  });

  it("nothing was written with it: that they asked is said, and nothing is called missing", async () => {
    const { session, tab } = await answered(null);
    expect(tab.sending.answer).toEqual(said("12:01", null));
    await tab.press("reload");
    await tab.opensForm();
    expect([tab.form.title, tab.form.lines.join(" ").includes("They wrote")]).toEqual(["Send it to The venue again?", false]);
    allIsWell(session);
  });

  it("what the venue wrote is handed on as it wrote it", async () => {
    const note = `<b>Two</b> tables\nfewer & "no" candles.\n${"x".repeat(1950)}`;
    const { session, tab } = await answered(note);
    expect(tab.sending.answer?.note).toBe(note);
    allIsWell(session);
  });

  it("nobody recorded when the venue answered: it says that they asked, and no time", async () => {
    const session = new Session(annasPlan({ review: "changes_requested" }, { switches: OPEN }));
    const tab = await session.open(PLAN);
    expect(tab.sending.answer).toEqual({ words: "The venue asked for changes.", note: null, missing: null, approved: false, changed: null, see: null });
    await session.pass(180_000);
    expect(loads(session)).toBe(1);
    allIsWell(session);
  });
});

describe("a second round", () => {
  /** Sent again from the phone, and the venue asks for something else with the same word. */
  async function twice(): Promise<{ readonly session: Session; readonly desk: Tab }> {
    const { session, tab: desk } = await answered();
    const phone = await session.open(PLAN, { device: 1 });
    await phone.opensForm();
    await phone.sendsIt();
    session.act(asks(TWO_TABLES));
    phone.close();
    return { session, desk };
  }

  it("the desk had shown the first note, and heard nothing in between: within a minute it shows the second, and never the first one under the second one's time", async () => {
    const { session, desk } = await twice();
    await session.pass(61_000);
    expect(desk.sending.answer).toEqual(said("12:02", TWO_TABLES));
    allIsWell(session);
  });

  it("a second window knows of the second answer before it can read it: the first note is not shown under the second one's time", async () => {
    const { session, tab: first } = await answeredAndOpen();
    const second = await session.open(PLAN);
    expect(second.sending.answer).toEqual(said("12:01", FIRE_DOOR));
    await first.opensForm();
    await first.sendsIt();
    session.act(asks(TWO_TABLES));
    session.answers = false;
    await session.pass(61_000);
    for (const what of ["state", "load"] as const) {
      const of = (): Sending => {
        const one = session.wire.find(({ tab, asked }) => tab === first && asked.what === what);
        if (one === undefined) throw new Error(`No ${what} is on its way`);
        return one;
      };
      session.arrive(of());
      session.answer(of());
      await session.settle();
    }
    expect([first.sending.answer, second.sending.answer]).toEqual([said("12:02", TWO_TABLES), said("12:02", null, UNREAD)]);
    session.answers = true;
    await session.pass(61_000);
    expect(second.sending.answer).toEqual(said("12:02", TWO_TABLES));
    allIsWell(session);
  });

  it("it went once more and is approved, and a second window hears that of the first: nothing of the answer before it stands beside that", async () => {
    const { session, tab } = await answeredAndOpen();
    const beside = await session.open(PLAN), seenIn = ({ sending: { answer } }: Tab): boolean => answer?.words.includes("approved") === true;
    expect(beside.sending.answer?.note).toBe(FIRE_DOOR);
    for (const status of ["submitted", "approved"] as const) session.act({ type: "review", planId: PLAN, status });
    session.answers = false;
    // The first asks and reads the plan, and the second has no answer of its own.
    for (let turns = 0; turns < 30 && !seenIn(beside); turns += 1) {
      await session.pass(5000);
      for (const one of session.wire.filter((waits) => waits.tab === tab)) {
        session.arrive(one);
        session.answer(session.wire.find(({ answered: to }) => to === one.answered) ?? one);
      }
      await session.settle();
    }
    expect([tab, beside].map(({ sending: { answer } }) => [answer?.words, answer?.note])).toEqual([["The venue approved this plan.", null], ["The venue approved this plan.", null]]);
    session.answers = true;
    await session.pass(61_000);
    allIsWell(session);
  });

  it("a form that is open on the desk while the phone sends and the venue answers again: it always says what stands beside the plan", async () => {
    const { session, tab: desk } = await answeredAndOpen();
    await desk.opensForm();
    const both = (): readonly unknown[] => [desk.sending.answer?.note, desk.form.lines[0]];
    expect(both()).toEqual([FIRE_DOOR, `They wrote: “${FIRE_DOOR}”`]);
    const phone = await session.open(PLAN, { device: 1 });
    await phone.opensForm();
    await phone.sendsIt();
    session.act(asks(TWO_TABLES));
    phone.close();
    session.answers = false;
    const asksHow = (): Sending | undefined => session.wire.find(({ tab, asked, isClosed }) => tab === desk && asked.what === "state" && !isClosed);
    for (let second = 0; second < 61 && asksHow() === undefined; second += 1) await session.pass(1000);
    for (const step of [(one: Sending) => { session.arrive(one); }, (one: Sending) => { session.answer(one); }]) {
      const state = asksHow();
      if (state === undefined) throw new Error("It does not ask how the plan stands");
      step(state);
    }
    await session.settle();
    // It has heard that there is another answer, and is reading it.
    expect(both()).toEqual([FIRE_DOOR, `They wrote: “${FIRE_DOOR}”`]);
    session.answers = true;
    await session.settle();
    expect([desk.sending.answer, ...both()]).toEqual([said("12:02", TWO_TABLES), TWO_TABLES, `They wrote: “${TWO_TABLES}”`]);
    allIsWell(session);
  });

  it("sent again, and the plan cannot be read just then: nothing is left of the first answer, in the page or in its record", async () => {
    const { session, tab } = await answeredAndOpen();
    await tab.opensForm();
    session.answers = false;
    await tab.sendsIt();
    const send = (): Sending => {
      const one = session.wire.find(({ asked }) => asked.what === "send");
      if (one === undefined) throw new Error("It never left");
      return one;
    };
    session.arrive(send());
    session.answer(send());
    await session.settle();
    const { about } = JSON.parse(session.deviceOf(tab).kept.get(RECORD) ?? "null") as BridgeRecordV1;
    expect([tab.sending.answer, about.reviewStatus, about.answeredAt]).toEqual([null, "submitted", null]);
    allIsWell(session);
  });

  it("a send of theirs that nobody answered, and the same word from the venue since: the time tells that it went", async () => {
    const { session, tab } = await answeredAndOpen();
    await tab.opensForm();
    session.answers = false;
    await tab.sendsIt();
    const sent = session.wire.find((one) => one.asked.what === "send");
    if (sent === undefined) throw new Error("It never left");
    session.arrive(sent);
    tab.close();
    session.answers = true;
    await session.pass(3_600_000);
    session.act(asks(TWO_TABLES));
    const later = await session.open(PLAN);
    expect([later.form.lines[0], later.sending.answer]).toEqual(["This plan went to The venue, and they have asked for changes.", said("13:02", TWO_TABLES)]);
    allIsWell(session);
  });
});

describe("who reads it, and where it is kept", () => {
  it("it is in no record on the device, and in nothing that one window leaves there for another", async () => {
    const { session, tab } = await answeredAndOpen();
    await session.open(PLAN);
    await tab.change(moved(3));
    await session.pass(65_000);
    expect([tab.sending.answer?.note, kept(session, tab).includes("fire door"), kept(session, tab).includes("changes_requested")]).toEqual([FIRE_DOOR, false, true]);
    allIsWell(session);
  });

  it("a page that reads a second answer reads the plan for it once, and not a second time for what the venue wrote", async () => {
    const { session, tab } = await answeredAndOpen();
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    session.act(asks(TWO_TABLES));
    const before = loads(session);
    await session.pass(61_000);
    expect([tab.sending.answer, loads(session) - before]).toEqual([said("12:02", TWO_TABLES), 1]);
    allIsWell(session);
  });

  it("a choice between two versions waits, and the other one has a newer answer: the plan is not read again for it every minute", async () => {
    const { session, tab } = await answeredAndOpen();
    tab.online = false;
    await tab.page("offline");
    await tab.change(moved(3));
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    session.act(asks(TWO_TABLES));
    tab.online = true;
    await tab.page("online");
    await session.pass(5000);
    expect([tab.offers, tab.sending.answer]).toEqual([["mine", "theirs"], said("12:02", TWO_TABLES)]);
    const before = loads(session);
    await session.pass(300_000);
    expect(loads(session)).toBe(before);
    allIsWell(session);
  });

  it("a second window that was open before the venue answered reads it for itself, once", async () => {
    const session = new Session(annasPlan({}, { switches: OPEN }));
    const first = await session.open(PLAN), second = await session.open(PLAN);
    await first.opensForm();
    await first.sendsIt();
    await session.pass(60_000);
    session.act(asks(FIRE_DOOR));
    await session.pass(61_000);
    expect([first.sending.answer, second.sending.answer]).toEqual([said("12:01", FIRE_DOOR), said("12:01", FIRE_DOOR)]);
    const before = loads(session);
    await session.pass(300_000);
    expect(loads(session)).toBe(before);
    allIsWell(session);
  });

  it("the second window cannot reach the platform for a while: it says that the venue asked, and that the rest follows; and it does", async () => {
    const session = new Session(annasPlan({}, { switches: OPEN }));
    const first = await session.open(PLAN), second = await session.open(PLAN);
    await first.opensForm();
    await first.sendsIt();
    session.act(asks(FIRE_DOOR));
    session.answers = false;
    await session.pass(61_000);
    const of = (tab: Tab, what: "state" | "load"): Sending => {
      const one = session.wire.find(({ tab: whose, asked }) => whose === tab && asked.what === what);
      if (one === undefined) throw new Error(`No ${what} is on its way`);
      return one;
    };
    for (const what of ["state", "load"] as const) {
      session.arrive(of(first, what));
      session.answer(of(first, what));
      await session.settle();
    }
    session.lose(of(second, "load"));
    await session.settle();
    // And it does not ask again and again: a minute goes by first.
    expect([second.sending.answer, session.wire.filter(({ tab, alone }) => tab === second && !alone)]).toEqual([said("12:00", null, UNREAD), []]);
    session.answers = true;
    await session.pass(61_000);
    expect(second.sending.answer).toEqual(said("12:00", FIRE_DOOR));
    allIsWell(session);
  });

  it("opened with no connection: that they asked is known, and what they wrote comes with the connection", async () => {
    const { session, tab } = await answered();
    tab.close();
    const offline = await session.open(PLAN, { online: false });
    await session.pass(11_000);
    expect(offline.sending.answer).toEqual(said("12:01", null, UNREAD));
    const before = loads(session);
    await offline.page("online");
    await session.settle();
    // The plan is read, and what they wrote comes with it: it is not asked for beside that.
    expect([offline.sending.answer, loads(session)]).toEqual([said("12:01", FIRE_DOOR), before + 1]);
    allIsWell(session);
  });

  it("opened with no connection, and the plan is somebody else's by the time there is one: what the venue wrote is not asked for", async () => {
    const { session, tab } = await answered();
    tab.close();
    const offline = await session.open(PLAN, { online: false });
    await session.pass(11_000);
    session.act({ type: "claim", planId: PLAN, by: "clara" });
    await offline.page("online");
    await session.settle();
    const before = loads(session);
    await session.pass(180_000);
    expect([offline.sending.answer, loads(session)]).toEqual([null, before]);
  });

  it("the plan was saved by a newer planner meanwhile, and this page can not show it: what the venue wrote is read all the same", async () => {
    const session = new Session(annasPlan({}, { switches: OPEN }));
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.open(PLAN);
    const second = await session.open(PLAN);
    session.act(asks(FIRE_DOOR));
    session.answers = false;
    await session.pass(61_000);
    const next = async (tab: "first" | "second", what: "state" | "load", newer: boolean): Promise<void> => {
      const of = (): Sending => {
        const one = session.wire.find(({ tab: whose, asked }) => (whose === second) === (tab === "second") && asked.what === what);
        if (one === undefined) throw new Error(`No ${what} is on its way`);
        return one;
      };
      session.arrive(of());
      const { answer } = of();
      if (answer?.kind !== "response") throw new Error("There is no answer");
      const { data } = answer.json as { readonly data: { readonly document: object } };
      session.answer(of(), newer ? { ...answer, json: { data: { ...data, document: { ...data.document, schema: "venviewer.plan-document.v9", newThing: true } } } } : undefined);
      await session.settle();
    };
    await next("first", "state", false);
    await next("first", "load", false);
    await next("second", "load", true);
    expect(second.sending.answer).toEqual(said("12:00", FIRE_DOOR));
  });

  it("somebody who has only the link is told that the venue asked for changes, and neither when nor what", async () => {
    const session = new Session(annasPlan({ owner: null, code: "event2" }, { switches: OPEN }));
    session.act(asks(FIRE_DOOR));
    const guest = await session.open("event2", { person: null });
    const before = loads(session);
    await session.pass(180_000);
    expect([guest.sending.answer, loads(session)]).toEqual([{ words: "The venue asked for changes.", note: null, missing: null, approved: false, changed: null, see: null }, before]);
    // Nor is anything called missing where there is nothing more for them.
    guest.close();
    const offline = await session.open("event2", { person: null, online: false });
    await session.pass(11_000);
    expect(offline.sending.answer).toEqual({ words: "The venue asked for changes.", note: null, missing: null, approved: false, changed: null, see: null });
    allIsWell(session);
  });

  /** Everybody else who is given it: the venue's own people, the platform's, and somebody who made the plan with no account. */
  describe.each(["ben", "the platform's administrator", "maker"] as const)("%s", (who) => {
    const secret = "s".repeat(40);
    const theirs = async (...more: readonly Omit<NonNullable<Parameters<Session["open"]>[1]>, "person">[]): Promise<{ readonly session: Session; readonly tabs: readonly Tab[] }> => {
      const session = new Session(annasPlan(who === "maker" ? { owner: null, secret, code: "event2" } : {}, { [who === "ben" ? "staff" : "platform"]: ["ben"], switches: OPEN }));
      if (who === "maker") session.deviceAt(0).secrets.set(PLAN, secret);
      session.act({ type: "review", planId: PLAN, status: "submitted" });
      const tabs: Tab[] = [];
      for (const one of more) tabs.push(await session.open(PLAN, { ...one, person: who === "maker" ? null : "ben" }));
      return { session, tabs };
    };

    it("both windows show each answer with its own note, the one that does not send too", async () => {
      const { session, tabs } = await theirs({}, {});
      const both = async (): Promise<readonly unknown[]> => {
        await session.pass(61_000);
        return tabs.map((tab) => tab.sending.answer);
      };
      await session.pass(60_000);
      session.act(asks(FIRE_DOOR));
      expect(await both()).toEqual([said("12:01", FIRE_DOOR), said("12:01", FIRE_DOOR)]);
      session.act({ type: "review", planId: PLAN, status: "submitted" });
      session.act(asks(TWO_TABLES));
      expect(await both()).toEqual([said("12:02", TWO_TABLES), said("12:02", TWO_TABLES)]);
      allIsWell(session);
    });

    it("opened with no connection, it says that the rest follows", async () => {
      const { session, tabs: [first] } = await theirs({});
      session.act(asks(FIRE_DOOR));
      await session.pass(61_000);
      first?.close();
      const again = await session.open(PLAN, { person: who === "maker" ? null : "ben", online: false });
      await session.pass(11_000);
      expect(again.sending.answer).toEqual(said("12:00", null, UNREAD));
    });
  });

  it("the venue lets somebody of its team go: what was written is on none of their windows any more", async () => {
    const session = new Session(annasPlan({ owner: null, code: "event2" }, { staff: ["ben"], switches: OPEN }));
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    session.act(asks(FIRE_DOOR));
    const windows = [await session.open(PLAN, { person: "ben" }), await session.open(PLAN, { person: "ben" })];
    expect(windows.map(({ sending }) => sending.answer)).toEqual([said("12:00", FIRE_DOOR), said("12:00", FIRE_DOOR)]);
    session.server = { ...session.server, staff: [] };
    await session.pass(61_000);
    const little: VenueAnswered = { words: "The venue asked for changes.", note: null, missing: null, approved: false, changed: null, see: null };
    expect(windows.map(({ sending }) => sending.answer)).toEqual([little, little]);
    allIsWell(session);
  });

  it("a window that nobody looks at, or that has no connection, does not ask for it; it does as soon as it is looked at, or has one", async () => {
    const { session, tabs: [first, hidden, offline] } = await three();
    await hidden.page("hidden");
    await offline.page("offline");
    session.act(asks(FIRE_DOOR));
    const before = loads(session);
    await session.pass(61_000);
    // The one that sends has read it, and nobody else has asked.
    expect([first.sending.answer, loads(session)]).toEqual([said("12:00", FIRE_DOOR), before + 1]);
    await hidden.page("visible");
    await session.settle();
    expect([hidden.sending.answer, loads(session)]).toEqual([said("12:00", FIRE_DOOR), before + 2]);
    await offline.page("online");
    await session.settle();
    expect([offline.sending.answer, loads(session)]).toEqual([said("12:00", FIRE_DOOR), before + 3]);
    allIsWell(session);
  });

  it("the platform itself says that the sign-in has ended, and the library does not know yet: with work unsaved the page says so, and what the venue wrote goes at once", async () => {
    const { session, tab } = await answeredAndOpen();
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(3_000);
    // The save, and once more with a new token.
    for (const _ of [1, 2]) await isRefused(session, "save");
    expect([tab.shown.cause, tab.sending.answer]).toEqual(["signed-out", null]);
    const before = loads(session);
    await session.pass(180_000);
    expect(loads(session)).toBe(before);
  });

  it("the same with nothing unsaved: the words of the venue go, and are not asked for more than once a minute", async () => {
    const { session, tab } = await answeredAndOpen();
    session.answers = false;
    await session.pass(61_000);
    await isRefused(session, "state");
    expect([reads(tab), tab.sending.answer]).toEqual(["Saved", said("12:01", null, UNREAD)]);
    await isRefused(session, "load");
    expect([session.wire.filter(({ alone }) => !alone), tab.sending.answer]).toEqual([[], said("12:01", null, UNREAD)]);
    // It was the platform's mistake, say: the words are there again with the next answer.
    session.answers = true;
    await session.pass(61_000);
    expect(tab.sending.answer).toEqual(said("12:01", FIRE_DOOR));
  });

  it("their sign-in ends with work unsaved: the page stays, and what the venue wrote is not on it any more", async () => {
    const { session, tab } = await answeredAndOpen();
    session.answers = false;
    await tab.change(moved(3));
    await session.signIn(0, { kind: "signed-out" });
    await session.settle();
    expect(tab.sending.answer).toBeNull();
  });

  it("the form still says that the plan went, and the venue's answer is read as their sign-in ends: signed in again, no form says that the venue has it", async () => {
    const session = new Session(annasPlan({}, { switches: OPEN }));
    const tab = await session.open(PLAN);
    await tab.opensForm();
    session.answers = false;
    await tab.sendsIt();
    await tab.change(moved(3));
    const out = (what: "send" | "state" | "load"): Sending => {
      const one = session.wire.find(({ asked, alone }) => asked.what === what && !alone);
      if (one === undefined) throw new Error(`No ${what} is on its way`);
      return one;
    };
    session.arrive(out("send"));
    session.answer(out("send"));
    await session.settle();
    expect(tab.form?.title).toBe("Sent to The venue today at 12:00");
    session.act(asks(FIRE_DOOR, "rejected"));
    await tab.page("hidden");
    await tab.page("visible");
    await session.pass(61_000);
    session.arrive(out("load"));
    await session.signIn(0, { kind: "signed-out" });
    session.answer(out("load"));
    await session.settle();
    session.answers = true;
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    await session.pass(5_000);
    expect(tab.sending.form).toBeNull();
    expect(tab.sending.answer?.words).toBe("The venue turned this plan down today at 12:00.");
    allIsWell(session);
  });

  it("the plan is somebody else's now: nothing of it is shown to them any more", async () => {
    const { session, tab } = await answered();
    session.act({ type: "claim", planId: PLAN, by: "clara" });
    await session.pass(61_000);
    expect([tab.shown.cause, tab.sending.answer]).toEqual([null, null]);
  });

  it.each([["with nothing unsaved", false], ["with work unsaved", true]] as const)("the same in two windows, %s, and the one that asked the platform is closed: the other does not show it again", async (_, isUnsaved) => {
    const { session, tab } = await answeredAndOpen();
    const second = await session.open(PLAN);
    session.act({ type: "claim", planId: PLAN, by: "clara" });
    if (isUnsaved) await tab.change(moved(3));
    await session.pass(61_000);
    expect([tab.sending.answer, second.sending.answer]).toEqual([null, null]);
    // Nothing is answered for a while: what it knows is all it has.
    session.answers = false;
    tab.close();
    await session.settle();
    // It asks at once whether that still holds, and says nothing of the venue until it has heard.
    expect(session.wire.filter((one) => one.tab === second && !one.alone)).toHaveLength(1);
    for (const wait of [0, 5_000, 30_000]) {
      await session.pass(wait);
      await session.settle();
      expect(second.sending.answer).toBeNull();
    }
    // The plan is theirs after all, and it hears so.
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    session.answers = true;
    await session.pass(61_000);
    expect(second.sending.answer).toEqual(said("12:01", FIRE_DOOR));
  });
});

it("a record from before the time was kept is read, and the plan is read again for it once", async () => {
  const { session, tab } = await answered();
  tab.close();
  const device = session.deviceOf(tab).kept, record = JSON.parse(device.get(RECORD) ?? "null") as BridgeRecordV1;
  device.set(RECORD, JSON.stringify({ ...record, about: { ...record.about, answeredAt: null } }));
  const again = await session.open(PLAN, { online: false });
  await session.pass(11_000);
  expect(again.sending.answer).toEqual({ words: "The venue asked for changes.", note: null, missing: UNREAD, approved: false, changed: null, see: null });
  await again.page("online");
  await session.pass(61_000);
  expect(again.sending.answer).toEqual(said("12:01", FIRE_DOOR));
  allIsWell(session);
});

describe("an administrator, whom a review does not hold", () => {
  const review = (status: Extract<WorldAct, { readonly type: "review" }>["status"]): WorldAct => ({ type: "review", planId: PLAN, status });
  const over = (when: string): string => `Saved | Sent ${when}. Only an administrator can change it now, and what you change is not in the version being reviewed.`;
  const APPROVED = "Saved | Approved. Only an administrator can change it now, and the setup sheet stays as it was approved.";

  it("can go on, and is told before they change anything that nobody else can, and what their changes are not in", async () => {
    const session = new Session(annasPlan({}, { staff: ["ben"], switches: OPEN }));
    const anna = await session.open(PLAN), ben = await session.open(PLAN, { device: 1, person: "ben" });
    expect(reads(ben)).toBe("Saved");
    await anna.opensForm();
    await anna.sendsIt();
    await session.pass(61_000);
    expect([ben.shown.state, reads(ben)]).toEqual(["saved", over("today at 12:00")]);
    await ben.change(moved(3));
    await session.pass(10_000);
    expect([planAt(session).versions.length, reads(ben)]).toEqual([2, over("today at 12:00")]);
    session.act(review("under_review"));
    await session.pass(61_000);
    expect(reads(ben)).toBe(over("today at 12:00"));
    session.act(review("approved"));
    await session.pass(61_000);
    expect(reads(ben)).toBe(APPROVED);
    // The platform holds nobody back who may override a review, also once the plan is put away.
    session.act(review("archived"));
    await session.pass(61_000);
    expect([ben.shown.state, reads(ben)]).toEqual(["saved", "Saved | Archived. Only an administrator can change it now."]);
    // It is over, and anybody whose plan it is can change it.
    session.act(review("changes_requested"));
    await session.pass(61_000);
    expect(reads(ben)).toBe("Saved");
    allIsWell(session);
  });

  it("nobody else reads it: not the planner, and not one of the venue's people whom the review holds", async () => {
    for (const [held, isTold] of [[["ben"], false], [[], true]] as const) {
      const session = new Session(annasPlan({}, { staff: ["ben"], held, switches: OPEN }));
      session.act(review("approved"));
      expect(reads(await session.open(PLAN))).not.toContain("administrator");
      const ben = await session.open(PLAN, { device: 1, person: "ben" });
      expect([ben.shown.state, reads(ben) === APPROVED]).toEqual([isTold ? "saved" : "view-only", isTold]);
    }
  });

  it("a plan that went without a record of when: it is said all the same", async () => {
    const session = new Session(annasPlan({ review: "submitted", sentAt: null }, { staff: ["ben"], switches: OPEN }));
    expect(reads(await session.open(PLAN, { person: "ben" }))).toBe(over("for review"));
  });

  it("while a change of theirs has not arrived, that comes first", async () => {
    const session = new Session(annasPlan({ review: "submitted", sentAt: null }, { staff: ["ben"], switches: OPEN }));
    const ben = await session.open(PLAN, { person: "ben" });
    await ben.page("offline");
    await ben.change(moved(3));
    await session.pass(20_000);
    expect(reads(ben)).toMatch(/^Offline/u);
    expect(reads(ben)).not.toContain("administrator");
  });
});
