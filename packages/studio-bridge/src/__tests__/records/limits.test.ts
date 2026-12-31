import { PLAN_DOCUMENT_LIMITS } from "@omnitwin/types/plan-document";
import { PLAN_BODY_LIMIT_BYTES } from "@omnitwin/types/plan-envelope";
import type { PlanSaveRequest, PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { describe, expect, it } from "vitest";
import { annasPlan, documentOf, moved, piece, PLAN, planOf } from "../../model/protocol/made-up.js";
import { serverWith } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { allIsWell, reads, revision, standing } from "../protocol/at-the-page.js";

// ---------------------------------------------------------------------------
// How much one plan may hold. The records give a copy whole and counted, and
// the machine that sends it judges it by the server's two bounds: the pieces,
// each one in a stack among them, and the bytes of the request as they go
// over the wire. A plan past one stays on the device, and no part of it goes.
// ---------------------------------------------------------------------------

type Piece = PlanSentDocumentV1["room"]["pieces"][number];
type Member = NonNullable<Piece["stacked"]>[number];
const saves = (session: Session): readonly PlanSaveRequest[] => session.sent("save").flatMap((asked) => (asked.what === "save" ? [asked.body as PlanSaveRequest] : []));
const onTheWire = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), "utf8");
const filled = (count: number, more: (index: number) => Partial<Piece> = () => ({})): PlanSentDocumentV1 =>
  documentOf(...Array.from({ length: count }, (_, index) => piece(index + 1, more(index))));

/** Anna's plan, open at her own page; or a plan of nobody's, in the browser that made it. */
async function opened(reader: "owner" | "maker" = "owner"): Promise<{ readonly session: Session; readonly tab: Tab; readonly to: (document: PlanSentDocumentV1) => Promise<void> }> {
  const session = new Session(reader === "owner" ? annasPlan() : serverWith([planOf(documentOf(piece(1)), { owner: null, secret: "the secret" })]));
  if (reader === "maker") session.deviceAt(0).secrets.set(PLAN, "the secret");
  const tab = await session.open(PLAN, { person: reader === "owner" ? "anna" : null });
  expect(tab.plan?.reader).toBe(reader);
  return { session, tab, to: async (document) => { await tab.change(() => document); await session.pass(5000); } };
}

describe("a plan at the server's bounds", () => {
  it("1,000 pieces are saved; with one more, on the floor or in a stack, both numbers are said and nothing is sent, not even a part", async () => {
    const { pieces: limit } = PLAN_DOCUMENT_LIMITS;
    const { session, tab, to } = await opened();
    await to(filled(limit));
    expect([reads(tab), saves(session).length, standing(session).room.pieces.length]).toEqual(["Saved", 1, limit]);
    const chair = piece(limit + 1) as Member;
    for (const over of [filled(limit + 1), { ...filled(limit), room: { ...filled(limit).room, pieces: filled(limit).room.pieces.map((one, index) => (index === 0 ? { ...one, stacked: [chair] } : one)) } }]) {
      await to(over);
      expect(reads(tab)).toMatch(/^Not saved: kept on this device \| .*1,001 pieces.* 1,000\. .*1 /u);
      await session.pass(600_000);
      expect([saves(session).length, standing(session).room.pieces.length]).toEqual([1, limit]);
    }
    await to(moved(2)(filled(limit)));
    expect([reads(tab), saves(session).length]).toEqual(["Saved", 2]);
    allIsWell(session);
  });

  it.each([
    ["letters with accents", "é", 2, "maker"], ["Chinese characters", "宴", 3, "maker"], ["characters written as pairs", "\u{1F339}", 4, "owner"],
  ] as const)("the size is the request's bytes, as the server counts them: %s at the bound and one byte past it", async (_name, letter, each, reader) => {
    const limit = PLAN_BODY_LIMIT_BYTES[reader === "owner" ? "general" : "byLink"];
    const { session, tab, to } = await opened(reader);
    await to(filled(2, () => ({ positionX: 1 })));
    const [first] = saves(session);
    // What a request has around its document: the numbers, digests and marks of the next one are as long as this one's.
    const around = onTheWire(first) - onTheWire(first?.document);
    // Most notes are of the letter; the plain ones make up the rest, to the byte.
    const plain = filled(1000, () => ({ notes: "", label: "x" }));
    const wordy = Math.floor((limit - around - onTheWire(plain)) / each / 1000);
    const withLetters = filled(1000, () => ({ notes: letter.repeat(wordy), label: "x" }));
    let missing = limit - around - onTheWire(withLetters);
    const sized = filled(1000, () => {
      const more = Math.min(missing, 79);
      missing -= more;
      return { notes: letter.repeat(wordy), label: "x".repeat(1 + more) };
    });
    expect([missing, onTheWire(sized) + around]).toEqual([0, limit]);

    const [last] = sized.room.pieces.slice(-1);
    const past = { ...sized, room: { ...sized.room, pieces: [...sized.room.pieces.slice(0, -1), { ...last, label: `${last?.label ?? ""}x` } as Piece] } };
    await to(past);
    // Counted in characters it would pass by far.
    expect(JSON.stringify(past).length + around).toBeLessThan(limit);
    expect([saves(session).length, revision(session)]).toEqual([1, 2]);
    expect(reads(tab)).toMatch(/^Not saved: kept on this device \| This plan is too large to save from here/u);
    await to(sized);
    expect([reads(tab), saves(session).length, onTheWire(saves(session)[1])]).toEqual([reader === "owner" ? "Saved" : "Saved | Not in an account: kept until Sunday 12:00.", 2, limit]);
    allIsWell(session);
  });
});
