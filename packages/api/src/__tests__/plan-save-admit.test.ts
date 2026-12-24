import { PLAN_BODY_LIMIT_BYTES, PLAN_DOCUMENT_FRAME, PLAN_DOCUMENT_SCHEMA, planDocumentDigest, type PlanReader } from "@omnitwin/types";
import { PLAN_SAVE_LIMITS, type PlanSaveRequest, type PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { planSaveId } from "@omnitwin/types/plan-save-id";
import { describe, expect, it, vi } from "vitest";
import type { JwtUser } from "../middleware/auth.js";
import { SIGN_IN_ENDED, type OptionalSignIn } from "../middleware/optional-sign-in.js";
import type { PlanOpening, PlanRecord } from "../services/plan-access.js";
import {
  BODY_TOO_LARGE,
  admitNewPlanWith,
  admitPlanSaveWith,
  planCarriesNote,
  type AdmissionReads,
  type AdmittedSave,
  type SaveRequestParts,
} from "../services/plan-save-admit.js";

// ---------------------------------------------------------------------------
// Whether a save is taken up at all (T-926). No database, no server.
//
// The checks run in the contract's order (docs/engineering/studio-bridge.md,
// 4.3, steps 1 to 3), and a request that fails two of them gets the earlier
// answer. Each check has one way of failing it written below; the cases break
// a valid save in one way, and in each two neighbouring ways at once.
// ---------------------------------------------------------------------------

const PLAN = "5e4f0a2c-7b1d-4c3e-9f20-6a8b1c2d3e4f";
const TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";
const CHAIR = "ea8b110e-b4a6-5185-8ee3-932d77508721";
const ADDRESS = "203.0.113.7";
const id = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

const standing = (n: number, assetDefinitionId = CHAIR) => ({
  id: id(n), assetDefinitionId, positionX: 1.5, positionY: 0, positionZ: -2.25, rotationX: 0, rotationY: 1.5708, rotationZ: 0, scale: 1,
});

const DOCUMENT: PlanSentDocumentV1 = {
  schema: PLAN_DOCUMENT_SCHEMA, frame: PLAN_DOCUMENT_FRAME,
  room: {
    pieces: [
      { ...standing(1, TABLE), groupId: "grp-1", clothed: true, clothStyle: "white", tableSetting: "service-5", label: "Top Table" },
      { ...standing(2), groupId: "grp-1", sortOrder: 1 },
      { ...standing(3), stacked: [{ ...standing(4), groupId: null }, standing(5)] },
    ],
    tableSets: [{ groupId: "grp-1", ids: [id(1), id(2)] }],
  },
  rigidGroups: null,
  counts: { plannedGuests: 10 },
  brief: null,
};
const NOTED: PlanSentDocumentV1 = {
  ...DOCUMENT,
  room: { ...DOCUMENT.room, pieces: [{ ...standing(1, TABLE), notes: "Nut allergy, seat by the door" }] },
};

function saveOf(document: PlanSentDocumentV1, more: Partial<PlanSaveRequest> = {}): PlanSaveRequest {
  return {
    expectedRevision: 7, baseDigest: "b".repeat(64), previousSaveIds: [], withheld: [], removals: 1,
    digest: planDocumentDigest(document), document, client: { bridge: "bridge 1.0.0", studio: "studio 2026.12" },
    ...more,
  };
}
const idOf = (save: PlanSaveRequest, planId = PLAN): string =>
  planSaveId({ planId, expectedRevision: save.expectedRevision, digest: save.digest, withheld: save.withheld });

const OWNER: JwtUser = { id: "user-owner", email: "owner@example.test", name: "Owner", role: "client", platformRole: "none", venueId: null };

const RECORD: PlanRecord = {
  id: PLAN, code: "abc234", name: "A dinner", ownerId: OWNER.id, isPublicPreview: false, planFormat: 1,
  revision: 7, removals: 1, notesRemovedAt: 1, guestCount: 10, reviewStatus: "draft", reviewNote: null,
  submittedAt: null, updatedAt: new Date("2026-12-01T10:00:00.000Z"), documentSavedAt: null,
  venue: { id: id(100), slug: "trades-hall-glasgow", name: "Trades Hall" },
  space: { id: id(101), venueId: id(100), slug: "grand-hall", name: "Grand Hall", widthM: "10.000", lengthM: "20.000", heightM: "7.000", floorPlanOutline: [] },
};

/** A request as it would be sent, and what the two reads would answer for it. */
interface Sent {
  readonly planId: string;
  readonly body: unknown;
  /** The save's id as its header names it; worked out from the body when not given. */
  readonly saveId: string | null;
  readonly token: boolean;
  /** The size the request declares; the body's own when not given. */
  readonly bytes: number | null;
  readonly signIn: OptionalSignIn;
  readonly opening: PlanOpening;
}

const SAVE = saveOf(DOCUMENT);
const VALID: Sent = {
  planId: PLAN, body: SAVE, saveId: null, token: true, bytes: null,
  signIn: { kind: "somebody", user: OWNER },
  opening: { kind: "open", plan: RECORD, reader: "owner" },
};

function readsFor(sent: Sent): { readonly reads: AdmissionReads; readonly signIn: ReturnType<typeof vi.fn>; readonly open: ReturnType<typeof vi.fn> } {
  const signIn = vi.fn(() => Promise.resolve(sent.signIn));
  const open = vi.fn(() => Promise.resolve(sent.opening));
  return { reads: { signIn, open }, signIn, open };
}

function partsOf(sent: Sent): SaveRequestParts {
  const body = sent.body as Partial<PlanSaveRequest> | null;
  const worked = body !== null && typeof body === "object" && typeof body.digest === "string" && typeof body.expectedRevision === "number" && Array.isArray(body.withheld)
    ? planSaveId({ planId: sent.planId.toLowerCase(), expectedRevision: body.expectedRevision, digest: body.digest, withheld: body.withheld })
    : idOf(SAVE);
  return {
    params: { id: sent.planId },
    headers: {
      "content-type": "application/json",
      "content-length": String(sent.bytes ?? Buffer.byteLength(JSON.stringify(sent.body))),
      "idempotency-key": sent.saveId ?? worked,
      ...(sent.token ? { authorization: "Bearer a-token" } : {}),
    },
    body: sent.body,
    ip: ADDRESS,
  };
}

async function admit(sent: Sent): Promise<{ readonly answer: AdmittedSave; readonly signInCalls: number; readonly openCalls: number }> {
  const { reads, signIn, open } = readsFor(sent);
  const answer = await admitPlanSaveWith(reads, partsOf(sent));
  return { answer, signInCalls: signIn.mock.calls.length, openCalls: open.mock.calls.length };
}

/** A value nested `levels` deep in lists, built without calling anything that calls itself. */
function nested(levels: number): unknown {
  let value: unknown = "x";
  for (let level = 0; level < levels; level += 1) value = [value];
  return value;
}

const refusal = (status: number, code: string, error: string, details?: unknown): AdmittedSave =>
  ({ kind: "refused", status, body: details === undefined ? { error, code } : { error, code, details } }) as AdmittedSave;

const OVER_THE_SMALLER_LIMIT = PLAN_BODY_LIMIT_BYTES.byLink + 1;
const manyPieces = (count: number): PlanSaveRequest =>
  saveOf({ ...DOCUMENT, room: { pieces: Array.from({ length: count }, (_, n) => standing(n + 1)), tableSets: [] } });

/** One way of failing each check, in the order the checks are made, with its answer and how many of the two reads it costs. */
interface Check {
  readonly name: string;
  readonly fail: (sent: Sent) => Sent;
  readonly answer: AdmittedSave;
  readonly signInCalls: 0 | 1;
  readonly openCalls: 0 | 1;
}
const withBody = (sent: Sent, change: (body: PlanSaveRequest) => unknown): Sent => ({ ...sent, body: change(sent.body as PlanSaveRequest) });

const CHECKS: readonly Check[] = [
  {
    name: "no token, and over the smaller limit",
    fail: (sent) => ({ ...sent, token: false, bytes: OVER_THE_SMALLER_LIMIT, signIn: { kind: "nobody" } }),
    answer: BODY_TOO_LARGE, signInCalls: 0, openCalls: 0,
  },
  {
    name: "the address names no plan's id",
    fail: (sent) => ({ ...sent, planId: "abc234" }),
    answer: refusal(400, "VALIDATION_ERROR", "Not a plan's id"), signInCalls: 0, openCalls: 0,
  },
  {
    name: "the body is no object",
    fail: (sent) => ({ ...sent, body: [sent.body] }),
    answer: refusal(400, "VALIDATION_ERROR", "A save is a JSON object"), signInCalls: 0, openCalls: 0,
  },
  {
    name: "the header names no save's id",
    fail: (sent) => ({ ...sent, saveId: "not-a-save-id" }),
    answer: refusal(400, "VALIDATION_ERROR", "The Idempotency-Key header is not a save's id"), signInCalls: 0, openCalls: 0,
  },
  {
    name: "the body nests deeper than a plan document",
    fail: (sent) => withBody(sent, (body) => ({ ...body, client: { ...body.client, bridge: nested(PLAN_SAVE_LIMITS.depth) } })),
    answer: refusal(400, "VALIDATION_ERROR", "A save nests no deeper than a plan document"), signInCalls: 0, openCalls: 0,
  },
  {
    name: "more pieces than a plan holds",
    fail: (sent) => withBody(sent, (body) => ({ ...body, document: manyPieces(1001).document })),
    answer: refusal(422, "PLAN_DOCUMENT_INVALID", "This plan document cannot be saved as it is", { issues: [{ path: ["document", "room", "pieces"], rule: "too_big" }] }),
    signInCalls: 0, openCalls: 0,
  },
  {
    name: "a field the schema refuses",
    fail: (sent) => withBody(sent, (body) => ({ ...body, removals: -1 })),
    answer: refusal(422, "PLAN_DOCUMENT_INVALID", "This plan document cannot be saved as it is", { issues: [{ path: ["removals"], rule: "too_small" }] }),
    signInCalls: 0, openCalls: 0,
  },
  {
    name: "a digest that is not the document's",
    fail: (sent) => withBody(sent, (body) => ({ ...body, digest: "0".repeat(64) })),
    answer: refusal(400, "DIGEST_MISMATCH", "The digest is not that of the document received"), signInCalls: 0, openCalls: 0,
  },
  {
    name: "a save's id that is not this save's",
    fail: (sent) => ({ ...sent, saveId: idOf(saveOf(DOCUMENT, { expectedRevision: 8 })) }),
    answer: refusal(400, "DIGEST_MISMATCH", "The save's id is not that of the save received"), signInCalls: 0, openCalls: 0,
  },
  {
    name: "a token that does not stand",
    fail: (sent) => ({ ...sent, signIn: { kind: "refused", refusal: { ok: false, status: 401, body: SIGN_IN_ENDED } } }),
    answer: refusal(401, "SIGN_IN_ENDED", SIGN_IN_ENDED.error), signInCalls: 1, openCalls: 0,
  },
  {
    name: "a plan that is not the caller's",
    fail: (sent) => ({ ...sent, opening: { kind: "not-yours" } }),
    answer: refusal(403, "PLAN_NOT_YOURS", "This plan is not open to your account."), signInCalls: 1, openCalls: 1,
  },
  {
    name: "a reader by link, signed in, and over the smaller limit",
    fail: (sent) => ({ ...sent, bytes: OVER_THE_SMALLER_LIMIT, opening: sent.opening.kind === "open" ? { ...sent.opening, reader: "link" } : sent.opening }),
    answer: BODY_TOO_LARGE, signInCalls: 1, openCalls: 1,
  },
];

const PAIRS = CHECKS.slice(0, -1).map((first, index) => ({ first, second: CHECKS[index + 1] as Check }));

/** The request without one of its headers. */
function withoutHeader(parts: SaveRequestParts, name: string): SaveRequestParts {
  return { ...parts, headers: Object.fromEntries(Object.entries(parts.headers).filter(([key]) => key !== name)) };
}

describe("whether a save is taken up", () => {
  it("a valid save is admitted, with the plan, the save's id, the caller, the reader, the address and the size", async () => {
    const { answer, signInCalls, openCalls } = await admit(VALID);
    expect(answer).toEqual({
      kind: "admitted", planId: PLAN, saveId: idOf(SAVE), request: SAVE,
      caller: { user: OWNER, claimSecret: null }, reader: "owner", address: ADDRESS, bytes: Buffer.byteLength(JSON.stringify(SAVE)),
    });
    expect([signInCalls, openCalls]).toEqual([1, 1]);
  });

  it.each(CHECKS)("each check alone refuses with its own answer, and reads no more than it needs ($name)", async (check) => {
    const { answer, signInCalls, openCalls } = await admit(check.fail(VALID));
    expect(answer).toEqual(check.answer);
    expect([signInCalls, openCalls]).toEqual([check.signInCalls, check.openCalls]);
  });

  it.each(PAIRS)("the order of refusals: a request that fails two checks gets the earlier answer ($first.name, before $second.name)", async ({ first, second }) => {
    // Broken in the later way first and then in the earlier, and the other way about: either way the earlier check answers.
    for (const sent of [first.fail(second.fail(VALID)), second.fail(first.fail(VALID))]) {
      const { answer, signInCalls, openCalls } = await admit(sent);
      expect(answer).toEqual(first.answer);
      expect(answer).not.toEqual(second.answer);
      expect([signInCalls, openCalls]).toEqual([first.signInCalls, first.openCalls]);
    }
  });

  it("no two neighbouring checks give one answer, so that the order can be told", () => {
    for (const { first, second } of PAIRS) expect(first.answer, `${first.name}, ${second.name}`).not.toEqual(second.answer);
    expect(PAIRS).toHaveLength(11);
  });

  it("who may not open the plan is answered as the load answers them, whatever else the save would have been told", async () => {
    const SIGNED_OUT: Partial<Sent> = { token: false, signIn: { kind: "nobody" } };
    const answers: readonly (readonly [Partial<Sent>, AdmittedSave])[] = [
      [{ opening: { kind: "not-found" } }, refusal(404, "PLAN_NOT_FOUND", "This plan was not found.")],
      [{ opening: { kind: "not-yours" } }, refusal(403, "PLAN_NOT_YOURS", "This plan is not open to your account.")],
      [{ ...SIGNED_OUT, opening: { kind: "not-found" } }, refusal(404, "PLAN_NOT_FOUND", "This plan was not found. If it is saved to an account, sign in to open it.")],
    ];
    for (const [change, answer] of answers) expect((await admit({ ...VALID, ...change })).answer).toEqual(answer);
    // A sign-in refused for the person and not for the token keeps its own status and words.
    const noAccount = { ok: false, status: 403, body: { error: "No account here yet.", code: "INVITATION_REQUIRED" } } as const;
    expect((await admit({ ...VALID, signIn: { kind: "refused", refusal: noAccount } })).answer).toEqual(refusal(403, "INVITATION_REQUIRED", "No account here yet."));
  });

  it("the smaller limit is for the browser that made the plan and a reader by link, with a token or without", async () => {
    const at = PLAN_BODY_LIMIT_BYTES.byLink;
    const as = (reader: PlanReader, bytes: number, token = true): Promise<{ readonly answer: AdmittedSave; readonly openCalls: number }> =>
      admit({ ...VALID, bytes, token, signIn: token ? VALID.signIn : { kind: "nobody" }, opening: { kind: "open", plan: RECORD, reader } });
    for (const reader of ["maker", "link"] as const) {
      expect((await as(reader, at)).answer.kind, reader).toBe("admitted");
      expect((await as(reader, at + 1)).answer, reader).toEqual(BODY_TOO_LARGE);
      expect((await as(reader, at, false)).answer.kind, reader).toBe("admitted");
      // With no token the size is refused at once: the plan is not read to find out who asks.
      expect(await as(reader, at + 1, false), reader).toMatchObject({ answer: BODY_TOO_LARGE, openCalls: 0 });
    }
    for (const reader of ["owner", "venue", "platform"] as const) {
      expect((await as(reader, at + 1)).answer.kind, reader).toBe("admitted");
      expect((await as(reader, PLAN_BODY_LIMIT_BYTES.general)).answer.kind, reader).toBe("admitted");
    }
  });

  it("a body that declares no size is measured once it is known to be shallow, and held to the same limits", async () => {
    // 1,000 pieces whose notes are of three-byte letters: a valid save of more than a mebibyte.
    const wide = saveOf({
      ...DOCUMENT,
      room: { pieces: Array.from({ length: 1000 }, (_, n) => ({ ...standing(n + 1), notes: "漢".repeat(500) })), tableSets: [] },
    });
    const size = Buffer.byteLength(JSON.stringify(wide));
    expect(size).toBeGreaterThan(PLAN_BODY_LIMIT_BYTES.byLink);
    expect(size).toBeLessThan(PLAN_BODY_LIMIT_BYTES.general);
    const undeclared = (sent: Sent): SaveRequestParts => withoutHeader(partsOf(sent), "content-length");
    for (const [reader, token] of [["link", true], ["maker", false]] as const) {
      const sent: Sent = { ...VALID, body: wide, token, signIn: token ? VALID.signIn : { kind: "nobody" }, opening: { kind: "open", plan: RECORD, reader } };
      expect(await admitPlanSaveWith(readsFor(sent).reads, undeclared(sent)), reader).toEqual(BODY_TOO_LARGE);
    }
    const owned = await admitPlanSaveWith(readsFor({ ...VALID, body: wide }).reads, undeclared({ ...VALID, body: wide }));
    expect(owned).toMatchObject({ kind: "admitted", bytes: size });
  });

  it("a body nested a million deep is refused for its depth, by nothing that calls itself, and before any schema reads it", async () => {
    const deep = nested(1_000_000);
    const where: readonly ((body: PlanSaveRequest) => unknown)[] = [
      (body) => ({ ...body, client: { ...body.client, bridge: deep } }),
      (body) => ({ ...body, document: deep }),
      (body) => ({ ...body, document: { ...body.document, room: { ...body.document.room, pieces: [deep] } } }),
      (body) => ({ ...body, unknown: deep }),
    ];
    for (const put of where) {
      // No size is declared here either: nothing measures such a body.
      const parts = withoutHeader(partsOf({ ...VALID, body: put(SAVE), bytes: 2_000_000 }), "content-length");
      const { reads, signIn, open } = readsFor(VALID);
      expect(await admitPlanSaveWith(reads, parts)).toEqual(refusal(400, "VALIDATION_ERROR", "A save nests no deeper than a plan document"));
      expect([signIn.mock.calls.length, open.mock.calls.length]).toEqual([0, 0]);
    }
    // The deepest a save may nest is admitted, and one level more is not.
    expect((await admit(VALID)).answer.kind).toBe("admitted");
    // A value under `client` stands three deep, so five lists about it reach the limit: that is the schema's to refuse, for its kind.
    const atTheLimit = withBody(VALID, (body) => ({ ...body, client: { ...body.client, bridge: nested(PLAN_SAVE_LIMITS.depth - 3) } }));
    expect((await admit(atTheLimit)).answer).toMatchObject({ status: 422, body: { code: "PLAN_DOCUMENT_INVALID", details: { issues: [{ path: ["client", "bridge"], rule: "invalid_type" }] } } });
    const tooDeep = withBody(VALID, (body) => ({ ...body, client: { ...body.client, bridge: nested(PLAN_SAVE_LIMITS.depth - 2) } }));
    expect((await admit(tooDeep)).answer).toMatchObject({ status: 400, body: { code: "VALIDATION_ERROR" } });
  });

  it("a thousand pieces are counted with every stack member, before the schema reads one", async () => {
    expect((await admit({ ...VALID, body: manyPieces(1000) })).answer.kind).toBe("admitted");
    const stacked = (bases: number, members: number): PlanSaveRequest => saveOf({
      ...DOCUMENT,
      room: {
        pieces: Array.from({ length: bases }, (_, base) => ({
          ...standing(base * 20 + 1),
          stacked: Array.from({ length: members }, (_unused, level) => ({ ...standing(base * 20 + 2 + level), groupId: null })),
        })),
        tableSets: [],
      },
    });
    // 100 stacks of ten are 1,000 pieces; 91 stacks of eleven are 1,001.
    expect((await admit({ ...VALID, body: stacked(100, 9) })).answer.kind).toBe("admitted");
    expect((await admit({ ...VALID, body: stacked(91, 10) })).answer).toEqual(CHECKS[5]?.answer);
    // A list of a million things that are not pieces is counted and refused, and no schema is asked about any of them.
    const junk = { ...SAVE, document: { ...SAVE.document, room: { pieces: Array.from({ length: 1_000_000 }, () => 0), tableSets: [] } } };
    // The schema would have named another rule at each of them, so this answer says it was not asked.
    expect((await admit({ ...VALID, body: junk, bytes: 2_000_000 })).answer).toEqual(CHECKS[5]?.answer);
  });

  it("what a refusal says of a save is where and by which rule, never what was sent", async () => {
    const SECRET = "Morag's table, nut allergy";
    const broken: readonly unknown[] = [
      { ...SAVE, guestName: SECRET },
      { ...SAVE, document: { ...SAVE.document, room: { ...SAVE.document.room, pieces: [{ ...standing(1), noteHeld: true, notes: SECRET }] } } },
      { ...SAVE, document: { ...SAVE.document, room: { ...SAVE.document.room, pieces: [{ ...standing(1), centerpiece: { words: SECRET } }] } } },
      { ...SAVE, document: { ...SAVE.document, room: { ...SAVE.document.room, pieces: [{ ...standing(1), label: `${SECRET}${"x".repeat(80)}` }] } } },
      { ...SAVE, client: { bridge: SECRET.repeat(4), studio: "s" } },
      { ...SAVE, digest: SECRET },
    ];
    for (const body of broken) {
      const { answer } = await admit({ ...VALID, body });
      expect(answer).toMatchObject({ kind: "refused", status: 422 });
      expect(JSON.stringify(answer)).not.toContain("Morag");
      expect(JSON.stringify(answer)).not.toContain("allergy");
    }
    expect((await admit({ ...VALID, body: broken[0] })).answer).toEqual(refusal(422, "FIELD_HELD", "This plan document cannot be saved as it is", { issues: [{ path: ["guestName"], rule: "field_held" }] }));
    // A changed document is told only that it is not the one its digest names.
    const changed = { ...SAVE, document: NOTED };
    expect((await admit({ ...VALID, body: changed })).answer).toEqual(CHECKS[7]?.answer);
  });

  it("a save's id is worked out from the plan, the revision, the digest and what was withheld, and a random one stands only for a copy read without notes that carries one", async () => {
    const RANDOM = "3f0e9a52-8c41-4b7d-9a06-d2e5f7a1b3c4";
    const kindOf = async (sent: Partial<Sent>): Promise<string> => {
      const { answer } = await admit({ ...VALID, ...sent });
      return answer.kind === "admitted" ? "admitted" : answer.body.code;
    };
    // Worked out for another plan, another revision or another reading of the notes: not this save's.
    expect(await kindOf({ saveId: idOf(SAVE, "0b7c4e21-6f3a-4d58-9e12-a4c7f0d3b601") })).toBe("DIGEST_MISMATCH");
    expect(await kindOf({ saveId: idOf(saveOf(DOCUMENT, { withheld: ["notes"] })) })).toBe("DIGEST_MISMATCH");
    expect(await kindOf({ saveId: idOf(SAVE).toUpperCase() })).toBe("VALIDATION_ERROR");
    // The plan's id in capitals in the address is the same plan, and the same save.
    expect(await admit({ ...VALID, planId: PLAN.toUpperCase() })).toMatchObject({ answer: { kind: "admitted", planId: PLAN, saveId: idOf(SAVE) } });

    const withheld = ["notes", "brief"] as const;
    expect(await kindOf({ saveId: RANDOM })).toBe("DIGEST_MISMATCH");
    expect(await kindOf({ saveId: RANDOM, body: saveOf(NOTED) })).toBe("DIGEST_MISMATCH");
    expect(await kindOf({ saveId: RANDOM, body: saveOf(DOCUMENT, { withheld: [...withheld] }) })).toBe("DIGEST_MISMATCH");
    expect(await kindOf({ saveId: RANDOM, body: saveOf(NOTED, { withheld: [...withheld] }) })).toBe("admitted");
    // And that copy's save has no other id: one worked out over the note would let whoever sees it test a guess at the words.
    expect(await kindOf({ body: saveOf(NOTED, { withheld: [...withheld] }) })).toBe("DIGEST_MISMATCH");
    expect(await kindOf({ body: saveOf(NOTED, { withheld: ["brief"] }) })).toBe("admitted");
    // An empty note is no note: it gives nothing away, and its save is known by the id worked out.
    const cleared: PlanSentDocumentV1 = { ...DOCUMENT, room: { ...DOCUMENT.room, pieces: [{ ...standing(1), notes: "" }] } };
    expect(planCarriesNote(cleared)).toBe(false);
    expect(await kindOf({ saveId: RANDOM, body: saveOf(cleared, { withheld: [...withheld] }) })).toBe("DIGEST_MISMATCH");
    expect(await kindOf({ body: saveOf(cleared, { withheld: [...withheld] }) })).toBe("admitted");
    // A note on a stack member is a note.
    const onAMember: PlanSentDocumentV1 = { ...DOCUMENT, room: { ...DOCUMENT.room, pieces: [{ ...standing(3), stacked: [{ ...standing(4), groupId: null, notes: "wobbles" }] }] } };
    expect([planCarriesNote(DOCUMENT), planCarriesNote(NOTED), planCarriesNote(onAMember)]).toEqual([false, true, true]);
    expect(await kindOf({ saveId: RANDOM, body: saveOf(onAMember, { withheld: ["notes"] }) })).toBe("admitted");
  });

  it("the claim secret a browser presents is the caller's, with a token or without", async () => {
    const SECRET = "a-claim-secret-of-enough-length";
    for (const token of [true, false]) {
      const sent: Sent = { ...VALID, token, signIn: token ? VALID.signIn : { kind: "nobody" }, opening: { kind: "open", plan: RECORD, reader: "maker" } };
      const { reads, open } = readsFor(sent);
      const parts = partsOf(sent);
      const answer = await admitPlanSaveWith(reads, { ...parts, headers: { ...parts.headers, "x-plan-claim-secret": SECRET } });
      const caller = { user: token ? OWNER : null, claimSecret: SECRET };
      expect(answer).toMatchObject({ kind: "admitted", reader: "maker", caller });
      expect(open.mock.calls).toEqual([[PLAN, caller]]);
    }
  });
});

describe("whether a request to make a plan is taken up", () => {
  const NEW = { id: PLAN, venueSlug: "trades-hall-glasgow", spaceSlug: "grand-hall" };
  const partsFor = (body: unknown, token: boolean, bytes?: number): SaveRequestParts => ({
    params: {},
    headers: {
      "content-length": String(bytes ?? Buffer.byteLength(JSON.stringify(body))),
      ...(token ? { authorization: "Bearer a-token" } : {}),
    },
    body, ip: ADDRESS,
  });
  const somebody: OptionalSignIn = { kind: "somebody", user: OWNER };
  const ended: OptionalSignIn = { kind: "refused", refusal: { ok: false, status: 401, body: SIGN_IN_ENDED } };
  const make = async (body: unknown, signedIn: OptionalSignIn = somebody, bytes?: number): Promise<{ readonly answer: Awaited<ReturnType<typeof admitNewPlanWith>>; readonly signInCalls: number }> => {
    const signIn = vi.fn(() => Promise.resolve(signedIn));
    const answer = await admitNewPlanWith({ signIn }, partsFor(body, signedIn.kind !== "nobody", bytes));
    return { answer, signInCalls: signIn.mock.calls.length };
  };
  const BAD_REQUEST = { kind: "refused", status: 400, body: { code: "VALIDATION_ERROR" } };

  it("a request that names an id, a venue and a room is admitted, with the caller and the address", async () => {
    expect(await make(NEW)).toEqual({ answer: { kind: "admitted", request: NEW, caller: { user: OWNER, claimSecret: null }, address: ADDRESS }, signInCalls: 1 });
    expect((await make(NEW, { kind: "nobody" })).answer).toMatchObject({ kind: "admitted", caller: { user: null, claimSecret: null } });
  });

  it("the order of refusals: the size with no token, the shape, then the sign-in", async () => {
    expect(await make([NEW], { kind: "nobody" }, OVER_THE_SMALLER_LIMIT)).toEqual({ answer: BODY_TOO_LARGE, signInCalls: 0 });
    expect((await make(NEW, somebody, OVER_THE_SMALLER_LIMIT)).answer.kind).toBe("admitted");
    for (const body of [[NEW], "new", null, { ...NEW, id: "abc234" }, { ...NEW, id: PLAN.toUpperCase() }, { ...NEW, name: "A dinner" }, { id: PLAN }, { ...NEW, venueSlug: nested(1_000_000) }]) {
      // Refused for its shape before the sign-in is read, and with nothing of what was sent.
      // The size is declared here, as a browser declares it: measuring the deepest of these would itself overflow.
      const { answer, signInCalls } = await make(body, ended, 200);
      expect(answer).toMatchObject(BAD_REQUEST);
      expect(signInCalls).toBe(0);
      expect(JSON.stringify(answer)).not.toContain("A dinner");
    }
    expect(await make(NEW, ended)).toEqual({ answer: refusal(401, "SIGN_IN_ENDED", SIGN_IN_ENDED.error), signInCalls: 1 });
  });
});
