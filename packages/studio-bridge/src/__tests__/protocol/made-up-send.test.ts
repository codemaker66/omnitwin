import { PlanEnvelopeV1Schema, type ConfigurationReviewStatus, type PlanEnvelopeV1 } from "@omnitwin/types";
import { PlanStateAnswerSchema } from "@omnitwin/types/plan-save";
import { PlanMovedDetailsSchema, PlanSendAnswerSchema, PlanWithVenueDetailsSchema, type PlanSendRequest } from "@omnitwin/types/plan-send";
import { describe, expect, it } from "vitest";
import { annasPlan, documentOf, moved, piece, PLAN, planOf } from "../../model/protocol/made-up.js";
import { acted, currentOf, digestFor, handle, serverWith, tokenOf, type Asked, type ServerPlan, type ServerState, type WorldAct } from "../../model/protocol/server.js";
import type { NetworkAnswer } from "../../ports/index.js";

// The made-up platform sends a plan as the route and services/plan-send.ts do: the same questions in the same order, one
// answer for one key, and the same emails. Every session of a send is held over it, so what it says has to be so.

const KEY = "e0000000-0000-4000-8000-00000000000a";
const OTHER_KEY = "e0000000-0000-4000-8000-00000000000b";
const OPEN = { saveRoute: "open", adoption: "open", newPlans: "open", sendRoute: "open" } as const;
const at = (minute: number): string => `2026-12-24T14:${String(minute).padStart(2, "0")}:00.000Z`;

/** The platform, asked one thing after another, a minute apart. */
class Asking {
  minute = 0;
  constructor(public server: ServerState) {}
  private ask(asked: Asked): NetworkAnswer {
    this.minute += 1;
    const { server, answer } = handle(this.server, asked, "a test", at(this.minute));
    this.server = server;
    return answer;
  }
  act(act: WorldAct): void {
    this.minute += 1;
    this.server = acted(this.server, act, at(this.minute));
  }
  get plan(): ServerPlan {
    const plan = this.server.plans[PLAN];
    if (plan === undefined) throw new Error("The plan is gone");
    return plan;
  }
  /** What the person has on screen: the plan as it stands. */
  seen(more: Partial<PlanSendRequest> = {}): PlanSendRequest {
    const { revision, document } = currentOf(this.plan);
    return { revision, digest: digestFor(document, []), removals: this.plan.removals, ...more };
  }
  send(body: unknown = this.seen(), key = KEY, person: string | null = "anna", ref = PLAN): NetworkAnswer {
    return this.ask({ what: "send", ref, key, body, auth: { token: person === null ? null : tokenOf(person), claimSecret: null } });
  }
  withdraw(person = "anna"): NetworkAnswer {
    return this.ask({ what: "withdraw", ref: PLAN, auth: { token: tokenOf(person), claimSecret: null } });
  }
  load(person: string | null = "anna", claimSecret: string | null = null): PlanEnvelopeV1 {
    return PlanEnvelopeV1Schema.parse((jsonOf(this.ask({ what: "load", ref: PLAN, auth: { token: person === null ? null : tokenOf(person), claimSecret } })) as { readonly data: unknown }).data);
  }
  state(): unknown {
    return PlanStateAnswerSchema.parse(jsonOf(this.ask({ what: "state", ref: PLAN, auth: { token: tokenOf("anna"), claimSecret: null } }))).data;
  }
}
const jsonOf = (answer: NetworkAnswer): unknown => (answer.kind === "response" ? answer.json : null);
const statusOf = (answer: NetworkAnswer): number => (answer.kind === "response" ? answer.status : 0);
const codeOf = (answer: NetworkAnswer): string => `${String(statusOf(answer))} ${String((jsonOf(answer) as { readonly code?: unknown }).code)}`;
const dataOf = (answer: NetworkAnswer): ReturnType<typeof PlanSendAnswerSchema.parse>["data"] => {
  expect(statusOf(answer)).toBe(200);
  return PlanSendAnswerSchema.parse(jsonOf(answer)).data;
};
const open = (more: Partial<ServerPlan> = {}, server: Partial<Omit<ServerState, "plans">> = {}): Asking => new Asking(annasPlan(more, { switches: OPEN, ...server }));
const inState = (review: ConfigurationReviewStatus): Asking => open({ review, sentAt: at(0) });

describe("the made-up platform sends a plan as the real one does", () => {
  it("a send freezes the version on screen, moves the review, and tells the venue once", () => {
    const asking = open();
    expect(asking.load()).toMatchObject({ access: { can: { send: "review", withdraw: false } }, review: { status: "draft", sentAt: null, savedSinceSent: null, sentVersion: null } });
    const answer = dataOf(asking.send());
    expect(answer).toMatchObject({ snapshot: { version: 1, revision: 1, created: true, frozenAt: at(2) }, sentAt: at(2), name: "A made-up plan", reviewStatus: "submitted", replayed: false });
    expect([asking.plan.review, asking.plan.sentAt, asking.plan.frozen?.length, asking.plan.notices?.length]).toEqual(["submitted", at(2), 1, 1]);
    expect(asking.load()).toMatchObject({ access: { mode: "view", viewReason: "sent", can: { send: null, withdraw: true } }, review: { status: "submitted", sentAt: at(2), savedSinceSent: false, sentVersion: 1 } });
    expect(asking.state()).toMatchObject({ reviewStatus: "submitted", sentAt: at(2), savedSinceSent: false });
  });

  it("the same key again is given the first answer, whatever has become of the plan and of the switch since, and nobody is told twice", () => {
    const asking = open({}, { staff: ["ben"] });
    const body = asking.seen();
    const first = dataOf(asking.send(body));
    expect(dataOf(asking.send(body))).toEqual({ ...first, replayed: true });
    asking.act({ type: "switches", switches: { ...OPEN, sendRoute: "closed" } });
    asking.act({ type: "review", planId: PLAN, status: "approved" });
    asking.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    expect(dataOf(asking.send(body))).toEqual({ ...first, reviewStatus: "approved", replayed: true });
    // One for each person who decides at the venue.
    expect([asking.plan.frozen?.length, asking.plan.sends?.length, asking.plan.notices?.length]).toEqual([1, 1, 2]);
  });

  it("a plan that was taken back since is not announced by the key that sent it, and its answer says where the plan stands", () => {
    const asking = open();
    const body = asking.seen();
    dataOf(asking.send(body));
    expect(asking.withdraw()).toEqual({ kind: "response", status: 200, isJson: true, json: { data: { reviewStatus: "withdrawn" } } });
    expect(dataOf(asking.send(body))).toMatchObject({ reviewStatus: "withdrawn", replayed: true });
    expect([asking.plan.review, asking.plan.notices?.length]).toEqual(["withdrawn", 1]);
    expect(asking.load()).toMatchObject({ access: { mode: "edit", can: { send: "review", withdraw: false } }, review: { sentAt: null, savedSinceSent: null, sentVersion: null } });
  });

  it("a key belongs to the person who sent with it, and to that revision", () => {
    const asking = open({}, { staff: ["ben"] });
    const body = asking.seen();
    dataOf(asking.send(body));
    expect(codeOf(asking.send(body, KEY, "ben"))).toBe("409 IDEMPOTENCY_KEY_REUSED");
    expect(codeOf(asking.send({ ...body, revision: 2 }))).toBe("409 IDEMPOTENCY_KEY_REUSED");
  });

  it("each question comes before the next: what is wrong with the first is said, whatever else is", () => {
    const wrong = { revision: 9, digest: "b".repeat(64), removals: 9 };
    const closed = { ...OPEN, sendRoute: "closed" } as const;
    const said: string[] = [];
    const late = open({ review: "approved", sentAt: at(0) }, { switches: closed });
    said.push(codeOf(late.send(wrong, KEY, null)), codeOf(late.send(wrong, KEY, "ben", "b0000000-0000-4000-8000-00000000000f")), codeOf(late.send(wrong, KEY, "ben")));
    said.push(codeOf(late.send(wrong, "no key")), codeOf(late.send({ ...wrong, more: 1 })), codeOf(late.send(wrong)));
    late.act({ type: "switches", switches: OPEN });
    said.push(codeOf(late.send(wrong)));
    late.act({ type: "review", planId: PLAN, status: "withdrawn" });
    said.push(codeOf(late.send(wrong)), codeOf(late.send({ ...wrong, revision: 1 })), codeOf(late.send({ ...wrong, revision: 1, removals: 1 })), codeOf(late.send()));
    expect(said).toEqual([
      "401 UNAUTHORIZED", "404 NOT_FOUND", "403 FORBIDDEN", "400 VALIDATION_ERROR", "400 VALIDATION_ERROR", "409 SENDING_NOT_OPEN", "409 INVALID_TRANSITION",
      "409 PLAN_MOVED", "409 WORDS_REMOVED", "409 PLAN_MOVED", "200 undefined",
    ]);
  });

  it("what a refusal carries: the two revisions, the removals, and since when the venue has it", () => {
    const asking = open();
    const before = asking.seen();
    asking.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    const details = (answer: NetworkAnswer): unknown => (jsonOf(answer) as { readonly details?: unknown }).details;
    expect(PlanMovedDetailsSchema.parse(details(asking.send(before)))).toEqual({ expectedRevision: 1, currentRevision: 2 });
    expect(PlanMovedDetailsSchema.parse(details(asking.send(asking.seen({ digest: "b".repeat(64) }))))).toEqual({ expectedRevision: 2, currentRevision: 2 });
    asking.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
    expect(details(asking.send(asking.seen({ removals: 1 })))).toEqual({ removals: 2, notesRemovedAt: 0 });
    dataOf(asking.send());
    const again = asking.send(asking.seen(), OTHER_KEY);
    expect([codeOf(again), (jsonOf(again) as { readonly currentStatus: unknown }).currentStatus]).toEqual(["409 INVALID_TRANSITION", "submitted"]);
    expect(PlanWithVenueDetailsSchema.parse(details(again))).toEqual({ sentAt: asking.plan.sentAt });
  });

  it("sent again as it was it keeps its version, and goes all the same; under another name it is another version", () => {
    const asking = open();
    dataOf(asking.send());
    asking.withdraw();
    expect(dataOf(asking.send(asking.seen(), OTHER_KEY))).toMatchObject({ snapshot: { version: 1, created: false, frozenAt: at(1) }, sentAt: at(3), reviewStatus: "submitted" });
    expect(asking.plan.notices?.length).toBe(2);
    asking.withdraw();
    expect(dataOf(asking.send(asking.seen({ name: "  Autumn dinner " }), "e0000000-0000-4000-8000-00000000000c"))).toMatchObject({ snapshot: { version: 2, created: true }, name: "Autumn dinner" });
    expect(asking.load().plan.name).toBe("Autumn dinner");
  });

  it("saved again as it was since: the version that went before goes once more, and the answer names the revision that was sent", () => {
    const asking = open();
    dataOf(asking.send());
    asking.withdraw();
    asking.act({ type: "colleague-saves", planId: PLAN, document: currentOf(asking.plan).document });
    const sent = dataOf(asking.send(asking.seen(), OTHER_KEY));
    expect(sent.snapshot).toMatchObject({ version: 1, revision: 2, created: false, frozenAt: at(1) });
    expect(asking.load().review).toMatchObject({ savedSinceSent: false, sentVersion: 1 });
  });

  it("no version that was frozen holds a note, and an erasure takes a name out of what was sent too", () => {
    const start = serverWith([planOf(documentOf(piece(1, { notes: "Mary Smith sits here", label: "Mary Smith" })), { name: "Mary Smith's lunch" })], { switches: OPEN });
    const asking = new Asking(start);
    dataOf(asking.send());
    expect(JSON.stringify(asking.plan.frozen)).not.toContain("sits here");
    asking.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
    expect(JSON.stringify([asking.plan.frozen, asking.plan.name])).not.toContain("Mary");
  });

  it.each<[ConfigurationReviewStatus, boolean, boolean]>([
    ["draft", true, false], ["submitted", false, true], ["under_review", false, true], ["changes_requested", true, true], ["approved", false, false], ["rejected", true, false], ["withdrawn", true, false], ["archived", false, false],
  ])("%s: whether it can be sent is %s and whether it can be taken back is %s, for the load and for the route alike", (status, sends, takesBack) => {
    const can = inState(status).load().access.can;
    expect([can.send, can.withdraw]).toEqual([sends ? "review" : null, takesBack]);
    expect(codeOf(inState(status).send())).toBe(sends ? "200 undefined" : "409 INVALID_TRANSITION");
    const withdrawn = inState(status).withdraw();
    expect(codeOf(withdrawn)).toBe(takesBack ? "200 undefined" : "409 INVALID_TRANSITION");
    if (!takesBack) expect(jsonOf(withdrawn)).toMatchObject({ currentStatus: status });
  });

  it("nobody is offered it with sending closed, or of a plan that is its rows; somebody at the venue is, and whoever made it with no account sends it with an enquiry", () => {
    const send = (asking: Asking, person: string | null = "anna", secret: string | null = null): string | null => asking.load(person, secret).access.can.send;
    const secret = "a secret of this browser's";
    const preview = { owner: null, secret };
    expect([
      send(new Asking(annasPlan())), send(open({ format: 1 })), send(open(preview), null, secret), send(open(preview), null), send(open(preview), "anna"), send(open({}, { staff: ["ben"] }), "ben"),
    ]).toEqual([null, null, "enquiry", null, null, "review"]);
    expect(codeOf(open(preview).send(undefined, KEY, "anna"))).toBe("403 FORBIDDEN");
    expect(codeOf(open({ format: 1 }).send())).toBe("409 SENDING_NOT_OPEN");
  });

  it("saved again by the venue while it has it: the load and the state read say so, and a version that is approved keeps its number", () => {
    const asking = open();
    dataOf(asking.send());
    asking.act({ type: "colleague-saves", planId: PLAN, document: moved(4)(currentOf(asking.plan).document) });
    expect([asking.load().review, asking.state()]).toMatchObject([{ savedSinceSent: true, sentVersion: 1, approvedVersion: null }, { savedSinceSent: true }]);
    asking.act({ type: "review", planId: PLAN, status: "approved" });
    expect(asking.load().review).toMatchObject({ status: "approved", sentAt: asking.plan.sentAt, approvedVersion: 1 });
  });
});
