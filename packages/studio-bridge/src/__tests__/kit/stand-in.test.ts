import { PLAN_GUEST_NO_NEEDS } from "@omnitwin/types/plan-guests";
import { describe, expect, it } from "vitest";
import { control, forms, open, rows } from "../../kit/index.js";
import { watchPage } from "../../kit/raw-storage.js";
import type { OutcomeCode, OutcomeKind, ReadOnlyReason, SendingForm, Status } from "../../ports/studio-surface.js";
import { decode, FIRST_PLAN_NAMES, moved, pageAt, planNamed, REF, type Studio } from "./a-made-up-studio.js";

const nudge = (studio: Studio): boolean => studio.edit("a nudge", (now) => now.map((one, index) => (index === 0 ? moved(one) : one)));

describe("guests' names", () => {
  const CARD = { tableId: "10000000-0000-4000-8000-000000000001", seatId: "20000000-0000-4000-8000-000000000001", guestName: "Isla Munro", guestNeeds: PLAN_GUEST_NO_NEEDS };

  it("none are kept until it is said, and then those that the platform has come with the plan", async () => {
    const without = await pageAt("dinner");
    expect(without.plan.guests.get()).toBeNull();
    const first = await pageAt("dinner", { before: (kit) => { kit.guests("open"); } });
    expect(first.plan.guests.get()).toMatchObject({ where: "device", line: null, offer: null });
    const later = await pageAt("dinner", { before: (kit) => { kit.guests("open", { cards: [CARD], waiting: [] }); } });
    expect(later.plan.guests.get()).toMatchObject({ where: "plan", remove: { label: "Remove all names" } });
    expect(`${later.plan.store.read("cards") ?? ""}${later.plan.store.read("people") ?? ""}`).toContain("Isla Munro");
  });

  it("whoever sets out the room is told the seat, and a report holds no name", async () => {
    const page = await pageAt("dinner", { as: "platform", before: (kit) => { kit.guests("open", { cards: [CARD], waiting: [] }); } });
    expect(page.plan.guests.get()).toMatchObject({ where: "seats", taken: [{ tableId: CARD.tableId, seatId: CARD.seatId }] });
    expect(JSON.stringify(page.kit.report())).not.toMatch(/Isla|Munro/u);
  });
});

describe("each end that opening can come to", () => {
  it.each<[OutcomeKind, OutcomeCode | undefined, OutcomeCode, boolean]>([
    ["plan", undefined, "", true], ["empty", undefined, "", true], ["refused", undefined, "", true],
    ["no-access", undefined, "not-yours", false], ["no-access", "sign-in", "sign-in", false],
    ["not-found", undefined, "not-found", false], ["not-found", "sign-in-or-not-found", "sign-in-or-not-found", false],
    ["unreachable", undefined, "server", false], ["unreachable", "offline", "offline", false], ["unreachable", "device", "device", false],
    ["unreachable", "sign-in-unchecked", "sign-in-unchecked", false], ["unreachable", "too-many", "too-many", false],
    ["newer", undefined, "unsupported", false], ["other-planner", undefined, "room-not-furnished", false],
    ["begun-before", undefined, "", false], ["begun-before", "not-found", "not-found", false], ["not-begun", undefined, "server", false], ["not-begun", "offline", "offline", false], ["not-begun", "too-many", "too-many", false], ["not-begun", "sign-in", "sign-in", false],
    ["not-begun", "sign-in-unchecked", "sign-in-unchecked", false], ["not-begun", "closed", "closed", false], ["not-begun", "device", "device", false],
  ])("%s %s", async (kind, asked, code, hasPlan) => {
    const { outcome } = await pageAt("dinner", { before: (kit) => { kit.answer(kind, asked); } });
    expect({ kind: outcome.kind, code: outcome.code, hasPlan: outcome.plan !== null }).toEqual({ kind, code, hasPlan });
    if (!hasPlan) expect(outcome.words).not.toBe("");
  });

  it("where the address names no plan: the one that is served was begun here before, or a new one is", async () => {
    const kit = control();
    kit.serve(planNamed("dinner"));
    kit.readOnly(null);
    const before = await open({ ref: "last", page: "3d", decode });
    expect([before.kind, before.plan?.status.get().detail]).toEqual(["plan", expect.stringContaining("This plan was begun here on ")]);
    kit.reload();
    const anew = await open({ ref: "new", page: "3d", decode });
    // And that says how to come back to the one before it.
    expect([anew.kind, anew.plan?.status.get().words, anew.plan?.about.id === before.plan?.about.id]).toEqual(["empty", "Saved", false]);
    expect([anew.plan?.status.get().detail, anew.plan?.status.get().actions.map(({ label }) => label)]).toEqual([expect.stringMatching(/^Another plan was begun here on /u), ["Open the other plan"]]);
  });

  it("where none was begun here before: the planner's own address begins one, and leads nobody back", async () => {
    const led: string[] = [], comesBack = (): void => { led.push("back"); };
    const first = await pageAt("empty", { before: (kit) => { kit.begun(0); }, request: { ref: "last", comesBack } });
    expect([first.outcome.kind, first.plan.status.get().detail, led]).toEqual(["empty", null, []]);
    await pageAt("dinner", { request: { ref: "last", comesBack } });
    expect(led).toEqual(["back"]);
  });

  it("where another was begun here before: the page of the last one names it, and a card that can begin none leads back", async () => {
    const { plan } = await pageAt("dinner", { before: (kit) => { kit.begun(2); }, request: { ref: "last" } });
    expect(plan.status.get().detail).toMatch(/This plan was begun here on .+\. Another plan was begun here on /u);
    expect(plan.status.get().actions.map(({ label }) => label)).toEqual(expect.arrayContaining(["Open the other plan", "Start a new plan"]));
    for (const [begun, labels] of [[0, ["Try again"]], [1, ["Try again", "Open the last plan"]]] as const) {
      const { outcome } = await pageAt("dinner", { as: "maker", before: (kit) => { kit.begun(begun); kit.answer("not-begun", "closed"); } });
      expect(outcome.actions.map(({ label }) => label)).toEqual(labels);
    }
  });

  it("where the browser keeps nothing: whoever is signed in is shown the way home, and a visitor why", async () => {
    const card = async (as: "owner" | "maker"): Promise<readonly string[]> => {
      const { outcome } = await pageAt("dinner", { as, before: (kit) => { kit.answer("not-begun", "device"); } });
      return [outcome.words, ...outcome.actions.map(({ label }) => label)];
    };
    expect([await card("owner"), await card("maker")]).toEqual([["Your last plan couldn’t be found here", "Start a new plan", "Go to your home page"], ["A new plan couldn’t be started", "Try again"]]);
  });

  it("a page that nobody served a plan to finds none, and an end there is none of is refused in words", async () => {
    expect((await pageAt(null)).outcome.kind).toBe("not-found");
    expect(() => { control().answer("plan", "offline"); }).toThrow("No page comes to \"plan offline\"");
  });

  it("a second call for the same plan has the same answer, and one for another plan is refused", async () => {
    const kit = control();
    kit.serve(planNamed("dinner"));
    const first = open({ ref: REF, page: "3d", decode });
    expect(open({ ref: REF, page: "2d", decode })).toBe(first);
    await expect(open({ ref: "another", page: "3d", decode })).rejects.toThrow("This page has a plan open already");
  });

  it.each(["owner", "venue", "platform", "maker", "link"] as const)("read by %s", async (as) => {
    const { plan } = await pageAt("held-member", { as });
    expect(plan.reader).toBe(as);
    expect(plan.held.ids().length).toBe(as === "link" ? 1 : 0);
  });
});

describe("whether the plan can be changed", () => {
  it("not until it is said: no real platform gives an open plan before saving is open", async () => {
    const kit = control();
    kit.serve(planNamed("dinner"));
    const { plan } = await open({ ref: REF, page: "3d", decode });
    expect(plan?.status.get().readOnly?.reason).toBe("saving-not-open");
  });

  it.each<ReadOnlyReason>(["sent", "in-review", "approved", "archived", "snapshot", "saving-not-open"])("%s, at opening and while the page is open", async (reason) => {
    expect((await pageAt("dinner", { readOnly: reason })).plan.status.get().readOnly?.reason).toBe(reason);
    const page = await pageAt("dinner");
    expect(page.plan.status.get().readOnly).toBeNull();
    page.kit.readOnly(reason);
    await page.kit.tick(1_000);
    expect(page.plan.status.get().readOnly?.reason).toBe(reason);
    expect(nudge(page)).toBe(false);
    expect(page.kit.report()).toMatchObject({ triedWhileViewOnly: 1, notices: [] });
  });

  it("a reason that lies in the plan is not set by hand", () => {
    expect(() => { control().readOnly("too-many-pieces"); }).toThrow("serve(plans['over-ceiling'])");
  });
});

describe("saving, on the kit's own clock", () => {
  it("a change is saved after the pause that the bridge waits, and not before time goes by", async () => {
    const page = await pageAt("dinner");
    expect(nudge(page)).toBe(true);
    expect(page.plan.status.get().state).toBe("saving");
    await page.kit.tick(0);
    expect(page.plan.status.get().state).toBe("saving");
    await page.kit.tick(5_000);
    expect(page.plan.status.get().words).toBe("Saved");
  });

  it("a page loaded again with no connection has the work that the device kept", async () => {
    const page = await pageAt("dinner");
    nudge(page);
    const was = page.room().objects;
    page.kit.reload();
    page.kit.answer("unreachable", "offline");
    const { plan, kind } = await open({ ref: REF, page: "3d", decode });
    expect([kind, plan?.status.get().words, (JSON.parse(plan?.store.read("room") ?? "null") as { objects: unknown } | null)?.objects]).toEqual(["plan", "Offline: kept on this device", was]);
  });

  it("a page loaded again on the same device has the work that was saved", async () => {
    const page = await pageAt("dinner");
    nudge(page);
    await page.kit.tick(5_000);
    const was = page.room().objects;
    page.kit.reload();
    const { plan, kind } = await open({ ref: REF, page: "3d", decode });
    expect(kind).toBe("plan");
    expect((JSON.parse(plan?.store.read("room") ?? "null") as { objects: unknown }).objects).toEqual(was);
  });
});

describe("a device that fails", () => {
  it.each([["drop-next-write", 1], ["drop-next-write", 2], ["full", 1], ["full", 2]] as const)("%s at write %i: the plan is whole, and the fault was met", async (fault, write) => {
    const page = await pageAt("dinner");
    const before = page.room();
    page.kit.device(fault, write);
    const took = page.change("a group", (tx) => { page.group(tx); });
    const { faultsMet, notices } = page.kit.report();
    expect(faultsMet).toBe(1);
    // Kept in this tab, or not taken at all: never a part of it.
    expect(page.room().rev).toBe(took ? before.rev + 1 : before.rev);
    expect(page.groups().current.length).toBe(took ? 1 : 0);
    expect(notices.length).toBe(took ? 1 : 0);
  });

  it("one that keeps nothing: the work is in this tab, and the status says so", async () => {
    const page = await pageAt("dinner");
    page.kit.device("refuse");
    expect(nudge(page)).toBe(true);
    expect([page.plan.store.keptOn, page.plan.status.get().keptOn]).toEqual(["tab", "tab"]);
  });

  it("one that is cleared under the page: the store refuses, and the page starts again", async () => {
    const page = await pageAt("dinner");
    page.kit.device("clear");
    await page.kit.tick(20_000);
    expect(nudge(page)).toBe(false);
    expect(page.kit.report().left.length + Number(page.plan.status.get().reloadOffered)).toBeGreaterThan(0);
  });

  it("another tab's change is told to this one, and its load ends this one's hold", async () => {
    const told: (readonly string[])[] = [];
    const page = await pageAt("held-member", { as: "link" });
    page.plan.store.subscribe(({ names }) => { told.push(names); });
    page.kit.device("other-tab-commit");
    await page.kit.tick(100);
    expect(told.flat()).toContain("room");
    page.kit.device("other-tab-load");
    expect(nudge(page)).toBe(false);
    expect(page.kit.report().calls.some(({ refused }) => refused === "stale-sidecar")).toBe(true);
  });

  it("a colleague's newer version comes in once nothing is under way, and Studio is told of it as of another tab's", async () => {
    // Only a plan that is kept as one document already stays the same page: one of the older planner's is another from then on.
    const page = await pageAt("dinner", { before: (kit) => { kit.sending("open"); } });
    let isBusy = true;
    const told: (readonly string[])[] = [], first = (): number => (JSON.parse(page.plan.store.read("room") ?? "") as { readonly objects: readonly { readonly positionX: number }[] }).objects[0]?.positionX ?? Number.NaN;
    page.plan.store.subscribe(({ names }) => { told.push(names); });
    page.plan.registerBusy(() => isBusy);
    const before = first();
    page.kit.colleague();
    await page.kit.tick(5_000);
    expect([first() - before, told]).toEqual([0, []]);
    isBusy = false;
    page.plan.atRest();
    await page.kit.tick(5_000);
    expect([(first() - before).toFixed(2), told.flat().includes("room"), page.plan.status.get().detail]).toEqual(["0.05", true, "Changed elsewhere. The newer version is on your screen."]);
  });

  it("who else has the plan open is shown to the venue's own people, whoever is named, and to nobody else", async () => {
    const page = await pageAt("dinner", { as: "venue", before: (kit) => { kit.company(["Cora Lund"]); } }), heard: (string | null)[] = [];
    page.plan.company.subscribe(({ line }) => { heard.push(line); });
    await page.kit.tick(200_000);
    page.kit.company(["Cora Lund", "Dora Mills"]);
    await page.kit.tick(0);
    page.kit.company([]);
    await page.kit.tick(11_000);
    expect(heard).toEqual(["Cora Lund is also in this plan.", "Cora Lund and Dora Mills are also in this plan.", null]);
    const owners = await pageAt("dinner", { before: (kit) => { kit.company(["Cora Lund"]); } });
    await owners.kit.tick(200_000);
    expect(owners.plan.company.get()).toEqual({ people: [], line: null });
  });
});

/** Every time of day read as one. Shortly before midnight a time to come has its day before it ("after Friday 00:20"): that is taken off. */
const at1431 = (text: string): string => text.replace(/(?<=\bafter )(?:[A-Z][a-z]+day )?[0-9]{2}:[0-9]{2}\b|\b[0-9]{2}:[0-9]{2}\b/gu, "14:31");

describe("sending the plan to its venue", () => {
  const sendable = (more: (kit: Studio["kit"]) => void = () => undefined) => pageAt("dinner", { before: (kit) => { kit.sending("open"); more(kit); } });
  const formOf = ({ plan }: Studio): SendingForm | null => plan.sending.get().form;
  /** The page once more on the same device, as Studio's own would be. */
  const again = async (kit: Studio["kit"]): Promise<Studio["plan"]> => {
    kit.reload();
    const { plan } = await open({ ref: REF, page: "3d", decode });
    if (plan === null) throw new Error("No plan is open on this page");
    return plan;
  };

  it("not until it is said: there is no button, and nothing opens a form", async () => {
    const page = await pageAt("dinner");
    page.plan.sending.open();
    expect(page.plan.sending.get()).toEqual({ button: null, isThere: false, form: null, answer: null });
  });

  it("it goes, it can only be looked at, it is withdrawn, and it can be changed and sent again", async () => {
    const page = await sendable();
    const heard: string[] = [];
    page.plan.sending.subscribe(({ form }) => { if (form !== null) heard.push(form.working ?? form.title); });
    expect(page.plan.sending.get()).toEqual({ button: "Send to The venue", isThere: false, form: null, answer: null });
    page.plan.sending.open();
    const name = formOf(page)?.name?.value ?? "";
    expect(name).toBe(planNamed("dinner").plan.name);
    await page.plan.sending.send({ name });
    await page.kit.tick(1_000);
    expect(heard.map(at1431)).toEqual(["Send this plan to The venue?", "The plan is on its way\u2026", "Sent to The venue today at 14:31"]);
    // It went under the name it has, so nothing is said of another.
    expect(formOf(page)?.lines).toEqual(["Their answer comes to you by email, and shows on this page.", "Until then you can look at it here. To change it, withdraw it first."]);
    expect([page.plan.status.get().readOnly?.reason, nudge(page)]).toEqual(["sent", false]);
    page.plan.sending.close();
    expect(page.plan.sending.get()).toEqual({ button: null, isThere: false, form: null, answer: null });
    expect(page.kit.report().sendCalls).toEqual(["open", "send", "close"]);

    const sent = await again(page.kit);
    expect(sent.status.get().actions.map(({ id }) => id)).toEqual(["withdraw"]);
    await sent.choose("withdraw");
    await page.kit.tick(1_000);
    const open = await again(page.kit);
    expect([open.status.get().words, open.status.get().readOnly, open.sending.get().button]).toEqual(["Saved", null, "Send to The venue"]);
  });

  it("another name goes with it, and is the plan's from then on", async () => {
    const page = await sendable();
    page.plan.sending.open();
    await page.plan.sending.send({ name: "The board's dinner" });
    await page.kit.tick(1_000);
    page.kit.readOnly(null);
    const plan = await again(page.kit);
    plan.sending.open();
    expect(plan.sending.get().form?.name?.value).toBe("The board's dinner");
  });

  it("the answer is lost on the way back: nobody says that it went before the second answer does", async () => {
    const page = await sendable((kit) => { kit.sending("answer-lost"); });
    nudge(page);
    await page.kit.tick(5_000);
    page.plan.sending.open();
    await page.plan.sending.send({ name: formOf(page)?.name?.value ?? "" });
    await page.kit.tick(0);
    expect(formOf(page)?.working).toBe("No answer yet. The plan may have gone. Checking again.");
    expect(page.kit.report().said.filter((line) => /\bSent\b/u.test(line))).toEqual([]);
    await page.kit.tick(20_000);
    expect(at1431(formOf(page)?.title ?? "")).toBe("Sent to The venue today at 14:31");
    expect(page.plan.status.get().readOnly?.reason).toBe("sent");
  });

  it("a report says what stands and what was passed on, and not the name in the field", async () => {
    const page = await sendable();
    page.plan.sending.open();
    const { sending, isNameGiven, said } = page.kit.report();
    expect(sending).toMatchObject({ button: "Send to The venue", form: { title: "Send this plan to The venue?", name: { label: "The plan’s name", maxLength: 200, problem: null } } });
    expect(JSON.stringify([sending, said])).not.toContain(planNamed("dinner").plan.name);
    expect([isNameGiven(planNamed("dinner").plan.name), isNameGiven("Untitled")]).toEqual([true, false]);
  });
});

describe("any state of the button and the form of a send", () => {
  const BUTTON = "Send to The venue";
  const ASKS = "Send this plan to The venue?";
  const NEXT = "They look at it and answer you by email, and on this page. Sending it does not book the room.";
  const LOCKS = "While they have it, you can only look at it or withdraw it.";
  const DETAILS = "This plan gives no date yet. You can add one in Event details.";
  const ASKED = [DETAILS, `${NEXT} ${LOCKS}`];
  const ANEW = "Send it to The venue again?";
  const NOT_SENT = "Not sent to The venue";
  const WHETHER = "Did it reach The venue?";
  const CARRIES_ON = "You can close this. It carries on, and this opens again when there is something to tell you.";
  const GONE = ["Their answer comes to you by email, and shows on this page.", "Until then you can look at it here. To change it, withdraw it first."];
  const APPROVED = ["The venue approved this plan.", null] as const;
  const CHANGES = "The venue asked for changes today at 14:31.";
  type Form = readonly [name: string, button: string | null, title: string | null, lines: readonly string[], ends: { readonly field?: true | string; readonly working?: string; readonly can?: "send" | "again"; readonly actions?: readonly string[]; readonly answer?: readonly [words: string, note: RegExp | null, missing?: string | null, changed?: string] }];
  const TABLE: readonly Form[] = [
    ["button", BUTTON, null, [], {}],
    ["asking", BUTTON, ASKS, ASKED, { field: true, can: "send" }],
    ["asking unsaved", null, ASKS, [DETAILS, "Your last changes are saved first, and go with it.", `${NEXT} ${LOCKS}`], { field: true, can: "send" }],
    ["asking no-name", BUTTON, ASKS, ASKED, { field: "Give the plan a name first.", can: "send" }],
    ["asking unnamed", BUTTON, ASKS, ASKED, { field: true, can: "send" }],
    ["asking long-name", BUTTON, ASKS, ASKED, { field: "A name can have up to 200 characters.", can: "send" }],
    ["saving-first", null, "Sending to The venue", [CARRIES_ON], { working: "Saving your last changes first\u2026" }],
    ["sending", null, "Sending to The venue", [CARRIES_ON], { working: "The plan is on its way\u2026" }],
    ["sending shut", "Sending to The venue\u2026", null, [], {}],
    ["sending no-answer", null, "Sending to The venue", [CARRIES_ON], { working: "No answer yet. The plan may have gone. Checking again." }],
    ["sent", null, "Sent to The venue today at 14:31", GONE, {}],
    ["sent another-name", null, "Sent to The venue today at 14:31", ["It went under the name it has now: The board's dinner.", ...GONE], {}],
    ["stopped not-saved", null, NOT_SENT, ["Your last changes were not saved in time."], {}],
    ["stopped empty", null, NOT_SENT, ["There is nothing in the room yet."], {}],
    ["stopped moved", null, NOT_SENT, ["The plan changed. Check it and send again."], { actions: ["Reload"] }],
    ["stopped moved-here", BUTTON, NOT_SENT, ["The plan changed. Check it and send again.", ...ASKED], { field: true, can: "send" }],
    ["stopped words-removed", null, NOT_SENT, ["Some words were taken out of this plan for privacy. Look at it and send again."], { actions: ["Reload"] }],
    ["stopped words-in-doubt", null, NOT_SENT, ["Words may have been removed from this plan for privacy. Say first whether they stay."], {}],
    ["stopped already-there", null, "Sent to The venue today at 14:31", ["It was with them already, so it was not sent again.", ...GONE], {}],
    ["stopped approved", null, "Not sent again", ["The venue has approved this plan already."], { answer: APPROVED }],
    ["stopped archived", null, NOT_SENT, ["This plan is archived."], {}],
    ["stopped not-open", null, NOT_SENT, ["Plans can’t be sent from this page yet."], {}],
    ["stopped signed-out", null, NOT_SENT, ["Sign in to send this plan."], { actions: ["Sign in"] }],
    ["stopped no-access", null, NOT_SENT, ["You can no longer send this plan."], {}],
    ["stopped gone", null, NOT_SENT, ["This plan is no longer on Venviewer."], {}],
    ["stopped busy", BUTTON, NOT_SENT, ["Venviewer was busy. Try again."], { field: true, can: "again" }],
    ["stopped failed", BUTTON, NOT_SENT, ["Nothing was sent. Something went wrong on our side. Try again, or come back to it later."], { field: true, can: "again" }],
    ["stopped not-finished", BUTTON, ASKS, ["This plan is not with The venue. A send today at 14:31 was not finished.", ...ASKED], { field: true, can: "send" }],
    ["stopped taken-back", BUTTON, ASKS, ["This plan went to The venue, and it is not with them any more.", ...ASKED], { field: true, can: "send" }],
    ["stopped not-known", BUTTON, "The send today at 14:31 got no answer", ["The plan is not with The venue now, so you can send it again."], { field: true, can: "send" }],
    ["stopped changes-asked", BUTTON, ANEW, ["This plan went to The venue, and they have asked for changes.", "They wrote: “Please keep the fire door by the stage clear. Two tables fewer would do it.”", ...ASKED], { field: true, can: "send", answer: [CHANGES, /^Please keep the fire door/u] }],
    ["stopped turned-down", BUTTON, ANEW, ["This plan went to The venue, and they have turned it down.", "They wrote: “We are closed for repairs that week. Could it be the week after?”", ...ASKED], { field: true, can: "send", answer: ["The venue turned this plan down today at 14:31.", /^We are closed for repairs/u] }],
    ["stopped withdrawn", BUTTON, ANEW, ["This plan went to The venue, and has been withdrawn since.", ...ASKED], { field: true, can: "send" }],
    ["unknown signed-out", null, WHETHER, ["Sign in to see whether this plan has gone."], { actions: ["Sign in"] }],
    ["unknown no-access", null, WHETHER, ["You can no longer change this plan, and it is not known whether it was sent."], {}],
    ["unknown gone", null, WHETHER, ["This plan is no longer on Venviewer, and it is not known whether it was sent."], {}],
    ["unknown failed", null, WHETHER, ["It is not known whether this plan has gone. Reload to see."], { actions: ["Reload"] }],
    ["answer changes-asked", BUTTON, null, [], { answer: [CHANGES, /^Please keep the fire door by the stage clear\.\nTwo tables fewer would do it\.$/u] }],
    ["answer turned-down", BUTTON, null, [], { answer: ["The venue turned this plan down today at 14:31.", /^We are closed for repairs/u] }],
    ["answer approved", null, null, [], { answer: APPROVED }],
    ["answer approved and-changed", null, null, [], { answer: [...APPROVED, null, "It has been changed since, so what you see may not be what they approved."] }],
    ["answer without-a-note", BUTTON, null, [], { answer: [CHANGES, null] }],
    // As long as the platform takes one.
    ["answer long", BUTTON, null, [], { answer: [CHANGES, /^The tables by the windows[^]{1895} Thank you\.$/u] }],
    ["answer unread", null, null, [], { answer: [CHANGES, null, "Their note has not loaded yet. It will show here."] }],
    ["answer asking", BUTTON, ANEW, ["They wrote: “Please keep the fire door by the stage clear. Two tables fewer would do it.”", ...ASKED], { field: true, can: "send", answer: [CHANGES, /^Please keep the fire door/u] }],
  ];

  /** Nothing of these is a fault, and none is drawn as one. */
  const NEWS: ReadonlySet<string> = new Set(["stopped approved", "stopped taken-back", "stopped changes-asked", "stopped turned-down", "stopped withdrawn"]);

  it("the table has every state that can be asked for", () => {
    expect(TABLE.map(([name]) => name).sort()).toEqual(forms.filter((name) => !name.startsWith("enquiry ")).sort());
  });

  it.each(TABLE)("%s", async (name, button, title, lines, { field, working = null, can, actions = [], answer }) => {
    const page = await pageAt("dinner");
    const heard: (string | null)[] = [];
    page.plan.sending.subscribe(({ form }) => { heard.push(form?.title ?? null); });
    page.kit.form(name);
    const { button: shown, form, answer: told } = page.plan.sending.get();
    expect(shown).toBe(button);
    if (answer === undefined) expect(told).toBeNull();
    else {
      const [words, note, missing = null, changed = null] = answer;
      expect([at1431(told?.words ?? ""), told?.missing, told?.changed]).toEqual([words, missing, changed]);
      expect([told?.approved, told?.see?.label ?? null]).toEqual([/approved/u.test(words) && changed === null, changed === null ? null : "See what was approved"]);
      if (note === null) expect(told?.note).toBeNull();
      else expect(told?.note).toMatch(note);
    }
    if (title === null) expect(form).toBeNull();
    else {
      expect({ title: at1431(form?.title ?? ""), lines: form?.lines.map(at1431), working: form?.working, actions: form?.actions.map(({ label }) => label) }).toEqual({ title, lines, working, actions });
      expect([form?.name === null, form?.name?.problem ?? null]).toEqual([field === undefined, typeof field === "string" ? field : null]);
      expect(form?.first).toBe(NEWS.has(name) ? "news" : /^(?:stopped (?!already-there)|unknown)/u.test(name) ? "stopped" : null);
      expect([form?.sendWords ?? null, form?.closeWords]).toEqual(can === undefined ? [null, "Close"] : [can === "again" ? "Try again" : name === "stopped not-known" ? "Send it again" : "Send it now", "Not now"]);
      // Where nothing can be sent for now, the page gives the venue's number.
      expect([form?.sendsNow, form?.isForACall, form?.isEarly]).toEqual([can === "send" && name !== "stopped not-known", name === "stopped not-open", false]);
      expect(heard.map((one) => (one === null ? null : at1431(one)))).toEqual([null, title]);
    }
    page.kit.form();
    expect(page.plan.sending.get()).toEqual({ button: null, isThere: false, form: null, answer: null });
  });

  it("the venue's own people go on changing a plan that it has, and are told of no lock", async () => {
    const page = await pageAt("dinner", { as: "venue" });
    page.kit.form("asking");
    expect(page.plan.sending.get().form?.lines.map(at1431)).toEqual([DETAILS, "Colleagues who review plans get an email. Their answer shows on this page."]);
    page.kit.form("sent");
    expect(page.plan.sending.get().form?.lines).toEqual(["Their answer shows on this page."]);
  });

  it("a reader who is not shown the event is told of no date that is missing", async () => {
    const page = await pageAt("dinner", { as: "link" });
    page.kit.form("asking");
    expect(page.plan.sending.get().form?.lines).toContain("Event details saved with the plan go too.");
  });

  it("a state there is none of is refused in words, and so is any with no plan open", async () => {
    const page = await pageAt("dinner");
    expect(() => { page.kit.form("stopped somewhere"); }).toThrow("The form of a send has no state \"stopped somewhere\"");
    expect(() => { control().form("asking"); }).toThrow("No plan is open");
  });

  it("the page loaded again is the bridge's own again", async () => {
    const page = await pageAt("dinner");
    page.kit.form("sent");
    page.kit.status("not-saved", "paused");
    page.kit.reload();
    const { plan } = await open({ ref: REF, page: "3d", decode });
    expect([plan?.sending.get(), plan?.status.get().words]).toEqual([{ button: null, isThere: false, form: null, answer: null }, "Saved"]);
  });
});

describe("any state of a visitor's button and form", () => {
  const BUTTON = "Send to The venue";
  const ASKS = "Send this plan to The venue?";
  const ANEW = "Send it to The venue again?";
  const NOT_SENT = "Not sent to The venue";
  const WHETHER = "Did it reach The venue?";
  const GOES = "Sending to The venue";
  const CARRIES_ON = "You can close this. It carries on, and this opens again when there is something to tell you.";
  const ASKED = ["This plan gives no date yet. You can add one in Event details.", "Their events team gets an email and answers you by email. Sending it does not book the room, and you can go on changing the plan here."];
  const SAVED_FIRST = "Your last changes are saved first, and go with it.";
  const HELD = "You can close this. If you change the plan before it has left, it is not sent, and this opens again to tell you.";
  const ARRIVED = "You also get an email to say that it arrived, unless you had one in the last 24 hours.";
  const KEEP = "They keep the plan as you sent it. If you change it, you can send it again.";
  const MOVED = "The plan changed. Check it and send again.";
  const IN_ACCOUNT = "This plan is in an account now, and goes to them from there.";
  const WRITTEN = "You had written: \u201cCan we visit before we decide?\u201d";
  type Form = readonly [name: string, button: string | null, title: string | null, lines: readonly string[], ends: { readonly asks?: true | readonly [field: string, problem: string]; readonly working?: string; readonly actions?: readonly string[]; readonly send?: string; readonly again?: true }];
  const TABLE: readonly Form[] = [
    ["button", BUTTON, null, [], {}],
    ["asking", BUTTON, ASKS, ASKED, { asks: true }],
    ["asking filled-in", BUTTON, ASKS, ASKED, { asks: true }],
    ["asking no-email", BUTTON, ASKS, ASKED, { asks: ["email", "Enter your email address, so that they can answer you."] }],
    ["asking wrong-email", BUTTON, ASKS, ASKED, { asks: ["email", "Check this address. It should look like name@example.com."] }],
    ["asking long-message", BUTTON, ASKS, ASKED, { asks: ["message", "This can have up to 2,000 characters. Take out 80."] }],
    ["asking unsaved", null, ASKS, [ASKED[0] ?? "", SAVED_FIRST, ASKED[1] ?? ""], { asks: true }],
    ["asking the-same", "Send it again", ANEW, ["They have it as it is now: you sent it today at 14:31.", ...ASKED], { asks: true }],
    ["asking changed-since", "Send the changes", ANEW, ["You last sent it today at 14:31. This sends it as it is now.", ...ASKED], { asks: true }],
    ["saving-first", null, GOES, [HELD], { working: "Saving your last changes first\u2026" }],
    ["sending", null, GOES, [CARRIES_ON], { working: "The plan is on its way\u2026" }],
    ["sending shut", "Sending to The venue\u2026", null, [], {}],
    ["sending no-answer", null, GOES, [CARRIES_ON], { working: "No answer yet. It may have arrived. Checking again." }],
    ["sent", "Send it again", "Sent to The venue today at 14:31", ["They will answer you at ella@example.com.", ARRIVED, KEEP], {}],
    ["sent without-the-plan", BUTTON, "Sent to The venue today at 14:31", ["They will answer you at ella@example.com.", ARRIVED, "They open the plan as it was last saved."], {}],
    ["sent from-an-account", BUTTON, "Sent to The venue today at 14:31", ["They will answer you at ella@example.com.", ARRIVED, KEEP], {}],
    ["sent signed-out-since", "Send it again", "Sent to The venue today at 14:31", [ARRIVED, KEEP], {}],
    ["went the-same", "Send it again", null, [], {}],
    ["went changed-since", "Send the changes", null, [], {}],
    ["stopped offline", BUTTON, NOT_SENT, ["You\u2019re offline. What you wrote stays in this tab. Try again when you\u2019re back online."], { asks: true, again: true }],
    ["stopped not-saved", null, NOT_SENT, ["Your last changes were not saved in time."], { asks: true, again: true }],
    ["stopped empty", null, NOT_SENT, ["There is nothing in the room yet.", WRITTEN], {}],
    ["stopped moved", null, NOT_SENT, [MOVED, WRITTEN], { actions: ["Reload"] }],
    ["stopped moved-here", BUTTON, NOT_SENT, [MOVED, ...ASKED], { asks: true }],
    ["stopped words-removed", null, NOT_SENT, ["Some words were taken out of this plan for privacy. Look at it and send again.", WRITTEN], { actions: ["Reload"] }],
    ["stopped words-in-doubt", null, NOT_SENT, ["Words may have been removed from this plan for privacy. Say first whether they stay.", WRITTEN], {}],
    ["stopped already-there", null, NOT_SENT, ["They are working with this plan already, so it was not sent again.", WRITTEN], {}],
    ["stopped not-open", null, NOT_SENT, ["Plans can’t be sent from this page yet.", WRITTEN], {}],
    // The platform has just said so, and the plan has not been read again yet.
    ["stopped not-open just-now", BUTTON, NOT_SENT, ["Plans can’t be sent from this page yet.", WRITTEN], {}],
    ["stopped no-access", null, NOT_SENT, ["This plan can no longer be sent from this browser.", WRITTEN], {}],
    ["stopped gone", null, NOT_SENT, ["This plan could not be sent from here.", WRITTEN], {}],
    ["stopped busy", BUTTON, NOT_SENT, ["Venviewer was busy. Try again."], { asks: true, again: true }],
    ["stopped busy-until", BUTTON, NOT_SENT, ["Too many enquiries have been sent in the last hour. Try again after 14:31."], { asks: true, again: true }],
    ["stopped busy-with-a-flood", BUTTON, NOT_SENT, ["Too much came from this network at once. Try again after 14:31."], { asks: true, again: true }],
    ["stopped busy-after-another", WHETHER, NOT_SENT, ["Too many enquiries have been sent in the last hour. Try again after 14:31.", "We could not find out whether what you sent today at 14:31 arrived."], { asks: true, again: true }],
    ["stopped failed", BUTTON, NOT_SENT, ["Nothing was sent. Something went wrong on our side. Try again, or come back to it later."], { asks: true, again: true }],
    ["stopped not-finished", BUTTON, NOT_SENT, ["The page was loaded again before it could leave. Check it and send it.", ...ASKED], { asks: true }],
    ["stopped not-known", WHETHER, WHETHER, ["We could not find out whether what you sent today at 14:31 arrived. Trying again does not send it twice."], { asks: true, send: "Try again" }],
    ["stopped not-known and-changed", WHETHER, WHETHER, ["We could not find out whether what you sent today at 14:31 arrived. You have changed it since, so this goes as another enquiry, and they may then have both.", ...ASKED], { asks: true }],
    ["stopped in-account", BUTTON, NOT_SENT, [IN_ACCOUNT], {}],
    ["stopped in-account with-a-message", BUTTON, NOT_SENT, [IN_ACCOUNT, WRITTEN], {}],
    ["stopped in-account-since", BUTTON, "Sent to The venue today at 14:31", [`Nothing has gone to them since then. ${IN_ACCOUNT}`, WRITTEN], {}],
    ["stopped in-account-unsaid", BUTTON, WHETHER, [`We could not find out whether it arrived. ${IN_ACCOUNT}`, WRITTEN], {}],
    ["stopped signed-out", null, NOT_SENT, ["Your sign-in ended before it could leave."], {}],
    ["stopped signed-out-since", null, WHETHER, ["Your sign-in ended before an answer came. Sign in to see whether this plan has gone."], { actions: ["Sign in"] }],
  ];

  it("the table has every state that can be asked for", () => {
    expect(TABLE.map(([name]) => `enquiry ${name}`).sort()).toEqual(forms.filter((name) => name.startsWith("enquiry ")).sort());
  });

  it.each(TABLE)("%s", async (name, button, title, lines, { asks, working = null, actions = [], again, send = again === true ? "Try again" : "Send it now" }) => {
    const page = await pageAt("dinner", { as: "maker" });
    page.kit.form(`enquiry ${name}`);
    const { button: shown, isThere, form, answer } = page.plan.sending.get();
    expect([shown, isThere, answer]).toEqual([button, button === "Send it again", null]);
    if (title === null) expect(form).toBeNull();
    else {
      expect({ title: at1431(form?.title ?? ""), lines: form?.lines.map(at1431), working: form?.working, actions: form?.actions.map(({ label }) => label), name: form?.name }).toEqual({ title, lines, working, actions, name: null });
      expect(form?.ask?.map(({ field, isNeeded, problem }) => [field, isNeeded, problem]) ?? null).toEqual(asks === undefined ? null : ["email", "name", "phone", "message"].map((field) => [field, field === "email", asks !== true && asks[0] === field ? asks[1] : null]));
      expect(form?.first).toBe(name.startsWith("stopped") ? "stopped" : null);
      expect([form?.sendWords ?? null, form?.closeWords]).toEqual(asks === undefined ? [null, "Close"] : [send, again === true || send === "Send it now" ? "Not now" : "Close"]);
      // What goes now is said beside a press that sends something, and nowhere else.
      expect(form?.sendsNow).toBe(asks !== undefined && send === "Send it now");
      // Nothing can be sent for now: their venue's number. Too early: the press is there, and not what the form asks for.
      expect([form?.isForACall, form?.isEarly]).toEqual([name.startsWith("stopped not-open"), name.startsWith("stopped busy-")]);
      expect(form?.putRight).toBe(name === "sent" || name === "sent without-the-plan" ? "Use another email address" : null);
    }
  });

  it("a report holds none of what they typed", async () => {
    const page = await pageAt("dinner", { as: "maker" });
    page.kit.form("enquiry asking filled-in");
    const { sending, isAnswerGiven } = page.kit.report();
    expect(sending?.form?.ask?.[0]).toEqual({ field: "email", label: "Your email address", maxLength: 255, isNeeded: true, problem: null });
    expect(JSON.stringify(sending)).not.toMatch(/ella/iu);
    expect([isAnswerGiven("Your email address", "ella@example.com"), isAnswerGiven("Your email address", "Ella Reid"), isAnswerGiven("Your name (optional)", "Ella Reid")]).toEqual([true, false, true]);
  });
});

describe("a visitor sends the plan with an enquiry", () => {
  const visitor = (more: (kit: Studio["kit"]) => void = () => undefined) => pageAt("dinner", { as: "maker", before: (kit) => { kit.sending("open"); more(kit); } });
  const ELLA = { email: "ella@example.com", name: "", phone: "", message: "Can we visit?" };

  it("it goes, the plan stays open, and the button says that it can go again", async () => {
    const page = await visitor();
    page.plan.sending.open("Can we visit?");
    expect(page.plan.sending.get().form?.ask?.map(({ value }) => value)).toEqual(["", "", "", "Can we visit?"]);
    await page.plan.sending.send({ ask: ELLA });
    // The venue is told by email of what somebody took three seconds over at least.
    await page.kit.tick(1_000);
    expect(page.plan.sending.get().form?.working).toBe("The plan is on its way\u2026");
    await page.kit.tick(3_000);
    expect(at1431(page.plan.sending.get().form?.title ?? "")).toBe("Sent to The venue today at 14:31");
    page.plan.sending.close();
    expect([page.plan.sending.get().button, page.plan.status.get().readOnly, nudge(page)]).toEqual(["Send it again", null, true]);
  });

  it("a wrong address is put right on the page that says where the answer goes, and it goes as another one", async () => {
    const page = await visitor();
    page.plan.sending.open();
    await page.kit.tick(4_000);
    await page.plan.sending.send({ ask: { ...ELLA, email: "ela@example.com" } });
    await page.kit.tick(1_000);
    expect(page.plan.sending.get().form?.putRight).toBe("Use another email address");
    page.plan.sending.putRight();
    expect(page.plan.sending.get().form?.ask?.map(({ value }) => value)).toEqual(["ela@example.com", "", "", "Can we visit?"]);
    await page.plan.sending.send({ ask: ELLA });
    await page.kit.tick(1_000);
    expect(page.plan.sending.get().form?.lines[0]).toBe("They will answer you at ella@example.com.");
  });

  it("the answer is lost on the way back: nobody says that it went before the second answer does", async () => {
    const page = await visitor((kit) => { kit.sending("answer-lost"); });
    page.plan.sending.open();
    await page.kit.tick(4_000);
    await page.plan.sending.send({ ask: ELLA });
    await page.kit.tick(0);
    expect(page.plan.sending.get().form?.working).toBe("No answer yet. It may have arrived. Checking again.");
    await page.kit.tick(20_000);
    expect(at1431(page.plan.sending.get().form?.title ?? "")).toBe("Sent to The venue today at 14:31");
  });
});

describe("any row of the interface's table of words", () => {
  type Row = readonly [state: Status["state"], cause: string, words: string, detail: string | null, actions: readonly string[]];
  const TABLE: readonly Row[] = [
    ["opening", "", "Opening", null, []],
    ["saved", "", "Saved", null, []],
    ["saving", "", "Saving", null, []],
    ["not-saved", "offline", "Offline: kept on this device", null, ["Try again"]],
    ["not-saved", "unreachable", "Offline: kept on this device", null, ["Try again"]],
    ["not-saved", "paused", "Saving is paused for a moment. Kept on this device.", null, []],
    ["not-saved", "saving-not-open", "Not saved: kept on this device", "Changes stay on this device", []],
    ["not-saved", "signed-out", "Not saved: kept on this device", "Your sign-in has ended. Changes save when you sign in.", ["Sign in"]],
    ["not-saved", "no-access", "Not saved: kept on this device", "You can no longer change this plan.", ["Keep it as a new plan"]],
    ["not-saved", "gone", "Not saved: kept on this device", "This plan is no longer on Venviewer.", ["Keep it as a new plan"]],
    ["not-saved", "sign-in-or-not-found", "Not saved: kept on this device", "This plan was not found. If it is saved to an account, sign in to save these changes.", ["Sign in", "Keep it as a new plan"]],
    ["not-saved", "too-large", "Not saved: kept on this device", "This plan has 1,012 pieces. Venviewer keeps up to 1,000. Remove 12 to save.", []],
    ["not-saved", "refused", "Not saved", "3 pieces are outside the room as Venviewer has it. Move them in to save.", []],
    ["not-saved", "words-in-doubt", "Not saved: kept on this device", "Words on 2 pieces may have been removed from this plan for privacy: “A note, one”, “A note, another”. Do they stay? The plan can be changed again once you have answered.", ["They stay", "Take them out"]],
    ["changed-elsewhere", "newer", "Changed elsewhere", null, ["Keep mine", "Show Ben’s version"]],
    ["changed-elsewhere", "sent", "Changed elsewhere", "This plan was sent to the venue, so it cannot be changed now. Your changes since then are kept on this device.", ["Withdraw and keep my changes", "Show the sent plan", "Keep it as a new plan"]],
    ["view-only", "sent", "With The venue · view only", "Sent today at 14:31.", ["Withdraw it to change it"]],
    ["view-only", "in-review", "With The venue · view only", "Sent today at 14:31.", ["Withdraw it to change it"]],
    ["view-only", "approved", "Approved · view only", "Sent to The venue today at 14:31.", []],
    ["view-only", "archived", "Archived · view only", null, []],
    ["view-only", "snapshot", "The version that was sent · view only", null, []],
    ["view-only", "saving-not-open", "View only: saving is not open yet", null, []],
    ["view-only", "refused-layout", "View only: this plan cannot be shown exactly", null, []],
    ["view-only", "newer-document", "View only", null, []],
    ["view-only", "too-many-pieces", "View only: this plan has 1,012 pieces. Venviewer keeps up to 1,000.", null, []],
    ["view-only", "older-table-numbers", "View only: this plan’s tables would be numbered differently", null, []],
  ];

  it("the table has every row that can be asked for", () => {
    expect(TABLE.map(([state, cause]) => (cause === "" ? state : `${state} ${cause}`)).sort()).toEqual([...rows].sort());
  });

  it.each(TABLE)("%s %s", async (state, cause, words, detail, actions) => {
    const page = await pageAt("dinner");
    const heard: string[] = [];
    page.plan.status.subscribe((status) => { heard.push(status.words); });
    page.kit.status(state, cause);
    const shown = page.plan.status.get();
    expect({ state: shown.state, cause: shown.cause, words: shown.words }).toEqual({ state, cause: state === "view-only" || cause === "" ? null : cause, words });
    if (detail !== null) expect(shown.detail === null ? null : at1431(shown.detail)).toBe(detail);
    expect(shown.actions.map(({ label }) => label)).toEqual(actions);
    expect(heard.at(-1)).toBe(words);
    expect(page.kit.report().said).toContain(words);
    page.kit.status();
    expect(page.plan.status.get().words).toBe("Saved");
    expect(heard.at(-1)).toBe("Saved");
  });

  it("a row there is none of is refused in words", async () => {
    const page = await pageAt("dinner");
    expect(() => { page.kit.status("saved", "offline"); }).toThrow("The table has no row \"saved offline\"");
  });
});

describe("what the report holds", () => {
  it("a call on the browser's own storage for a plan's record, and none for a preference", async () => {
    const page = await pageAt("dinner");
    localStorage.setItem("vv:hall-review:06:2:room/somebody", "x");
    localStorage.getItem("vv:studio:motion");
    sessionStorage.removeItem("vv:studio:layout-trial");
    page.kit.watch(localStorage).clear();
    const { rawStorage, entryBeforeOpen } = page.kit.report();
    expect(rawStorage.slice(0, 2)).toEqual([{ key: "vv:hall-review:06:2:", call: "write" }, { key: "vv:studio:layout-trial", call: "remove" }]);
    expect(rawStorage.slice(2).every(({ call }) => call === "clear")).toBe(true);
    expect(rawStorage.length).toBeGreaterThan(2);
    expect(entryBeforeOpen).toBe(false);
  });

  it("a plain property on the browser's own storage is a call like the others, until the ear is taken away", () => {
    const own: Record<string, unknown> = { "vv:hall-review:06:2:room/somebody": "x" };
    const page = { localStorage: own };
    const heard: string[][] = [];
    const away = watchPage(page, (key, call) => { heard.push([key, call]); });
    page.localStorage["vv:hall-review:06:2:room/somebody"] = "y";
    delete page.localStorage["vv:bridge:1:somebody"];
    page.localStorage["vv:studio:motion"] = "calm";
    expect(heard).toEqual([["vv:hall-review:06:2:", "write"], ["vv:bridge:1:", "remove"]]);
    away();
    expect(page.localStorage).toBe(own);
    page.localStorage["vv:hall-review:06:2:room/somebody"] = "z";
    expect(heard).toHaveLength(2);
  });

  it("a change within another is told once, with the one it is in, and a refusal once however far out it is thrown on", async () => {
    const page = await pageAt("dinner");
    page.kit.forget();
    page.change("two at once", (tx) => {
      page.put(tx, (now) => now.map((one, index) => (index === 0 ? moved(one) : one)));
      page.change("the one within", () => { page.plan.store.write("count", "9"); });
    });
    expect(page.kit.report().notices.map(({ label }) => label)).toEqual(["two at once"]);
    page.kit.forget();
    page.change("a name nobody agreed", (tx) => { tx.write("something else", "x"); });
    expect(page.kit.report().calls.filter(({ refused }) => refused !== null)).toEqual([{ name: "something else", call: "write", refused: "unknown-name" }]);
  });

  it("a call before open has answered is told apart", async () => {
    const page = await pageAt("dinner", { before: () => { localStorage.getItem("vv:trades-hall:06:event:anything"); } });
    expect(page.kit.report().entryBeforeOpen).toBe(true);
  });

  it("names and counts, and no word that a person wrote", async () => {
    const page = await pageAt("dinner");
    page.change("cards", page.save('{"cards":["Morag at the top table"]}'));
    const report = page.kit.report();
    const written = JSON.stringify(report);
    for (const text of ["Speeches from here", "Top table", "Low winter greens", "Morag"]) expect(written).not.toContain(text);
    expect(report.notes).toBe(2);
    expect([report.holdsWords("Speeches from here. Keep the view to the fireplace clear."), report.holdsWords("2 notes will go")]).toEqual([true, false]);
  });

  it("what was done before it was told to forget is left out, and what has changed since is told against then", async () => {
    const page = await pageAt("dinner");
    nudge(page);
    expect(page.kit.report().records.filter(({ same }) => !same).map(({ name }) => name)).toEqual(["room"]);
    page.kit.forget();
    expect(page.kit.report()).toMatchObject({ calls: [], notices: [], rawStorage: [] });
    expect(page.kit.report().records.every(({ same }) => same)).toBe(true);
  });

  it("what Studio keeps for one tab is counted, and is no change of the plan", async () => {
    const page = await pageAt("dinner");
    page.plan.tab.write("undo/room", "[]");
    expect(page.kit.report()).toMatchObject({ notices: [], calls: [{ name: "undo/room", call: "write", refused: null }] });
  });

  it("a button that was pressed, and where it led", async () => {
    const { outcome, kit } = await pageAt("dinner", { before: (kit) => { kit.answer("no-access", "sign-in"); } });
    const [first] = outcome.actions;
    await outcome.act(first?.id ?? "");
    await kit.tick(0);
    expect(kit.report().chosen).toEqual([first?.id]);
    expect(kit.report().left[0]).toMatch(/^\/login\?returnTo=/u);
  });
});

describe("what Studio is handed is the bridge's own", () => {
  it("the plan's facts are read again each time, through the kit's ear as well", async () => {
    const page = await pageAt("older-table-2");
    expect([page.plan.about.format, page.plan.tableNumbering]).toEqual([1, "differs"]);
    // The first plan of the older planner's whose signs say what the bridge counts.
    let [agrees, named] = [page, ""];
    for (const name of FIRST_PLAN_NAMES) if (agrees.plan.tableNumbering !== "agrees") {
      const next = await pageAt(name);
      if (next.outcome.plan !== null) [agrees, named] = [next, name];
    }
    expect([agrees.plan.tableNumbering, agrees.plan.about.format]).toEqual(["agrees", 1]);
    expect(agrees.kit.report().signs).toBeNull();
    agrees.plan.signs([]);
    expect([agrees.plan.tableNumbering, agrees.plan.status.get().readOnly?.reason, agrees.kit.report().signs]).toEqual(["differs", "older-table-numbers", []]);
    // Once a change of it is saved, it is no longer a plan of the older planner's.
    const saved = await pageAt(named);
    expect([nudge(saved), saved.plan.about.format]).toEqual([true, 1]);
    await saved.kit.tick(5_000);
    expect([saved.plan.status.get().words, saved.plan.about.format]).toEqual(["Saved", 2]);
  });

  it("a row that is called up says where the work is: in this tab, once the device is full", async () => {
    const page = await pageAt("dinner");
    page.kit.status("not-saved", "offline");
    expect(page.plan.status.get()).toMatchObject({ words: "Offline: kept on this device", keptOn: "device" });
    page.kit.status();
    page.kit.device("full", 1);
    page.plan.store.write("list", "[]");
    page.kit.status("not-saved", "offline");
    expect(page.plan.status.get()).toMatchObject({ words: "Offline: kept in this tab", keptOn: "tab", deviceOnly: ["Guest names stay in this tab"] });
  });

  it("what the device has and what only this tab has are two sentences, each for all of its kinds", async () => {
    const page = await pageAt("dinner");
    page.plan.store.write("lighting", "warm");
    page.plan.store.write("setups", "early");
    expect(page.plan.status.get().deviceOnly).toEqual(["Activity set-ups and light scenes stay on this device"]);
    page.kit.device("full", 1);
    page.plan.store.write("list", "[]");
    expect(page.plan.status.get().deviceOnly).toEqual(["Activity set-ups and light scenes stay on this device", "Guest names stay in this tab"]);
  });

  it("an address that can be no plan's is not found, whatever is served", async () => {
    for (const ref of ["", "event22", "EVENT2"]) {
      const page = await pageAt("dinner", { request: { ref } });
      expect([page.outcome.kind, page.outcome.code, page.outcome.plan]).toEqual(["not-found", "not-found", null]);
    }
  });
});
