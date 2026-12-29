import { describe, expect, it } from "vitest";
import { meaningOfMakeAnswer, meaningOfSaveAnswer, meaningOfSendAnswer, readNewOpenAnswer } from "../../core/protocol/answers.js";
import { annasPlan, moved, piece, PLAN } from "../../model/protocol/made-up.js";
import { Session } from "../../model/protocol/session.js";
import { allIsWell, place, reads, revision } from "./at-the-page.js";

// ---------------------------------------------------------------------------
// A page stays open while the platform is released under it (contract 3.4).
// Whoever is in the middle of their plan then notices nothing: every answer has
// more in it than their page knows, and says to it what it said before.
// ---------------------------------------------------------------------------

const OPEN = { saveRoute: "open", adoption: "open", newPlans: "open", sendRoute: "open" } as const;

/** Everyday work, with what each step of it says: a save, a colleague's clash, a send, the venue's answer, another save. */
async function aDay(later: boolean): Promise<readonly (readonly [string, ...unknown[]])[]> {
  const session = new Session(annasPlan(undefined, { staff: ["ben"], switches: OPEN }), { later });
  const tab = await session.open(PLAN);
  const told: (readonly [string, ...unknown[]])[] = [];
  const tell = (): void => { told.push([tab.shown.words, reads(tab), tab.offers, tab.shown.readOnly, tab.sending, place(session), revision(session), session.sent("save").length]); };
  tell();
  await tab.change(moved(3));
  await session.pass(5000);
  tell();
  session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
  await tab.change(moved(4));
  await session.pass(5000);
  tell();
  await tab.press("mine");
  await session.pass(5000);
  tell();
  await tab.opensForm();
  await tab.sendsIt();
  await session.pass(5000);
  tell();
  session.act({ type: "review", planId: PLAN, status: "under_review" });
  session.act({ type: "review", planId: PLAN, status: "changes_requested", note: "Nearer the door, please" });
  await session.pass(125_000);
  tell();
  // The page was opened anew to look at while the venue had the plan: it offers to open it to be changed.
  if (tab.offers.includes("reload")) await tab.press("reload");
  await session.pass(5000);
  await tab.change(moved(5));
  await session.pass(5000);
  tell();
  allIsWell(session);
  return told;
}

describe("a page that was opened before the platform's newest release", () => {
  it("goes through a day's work as if nothing had been added to any answer", async () => {
    const before = await aDay(false);
    expect(before.map(([words]) => words)).toEqual(["Saved", "Saved", "Changed elsewhere", "Saved", "View only: sent to the venue", "View only", "Saved"]);
    expect(await aDay(true)).toEqual(before);
  });

  it("hears that new plans can be made, and which plan it was given", () => {
    const answer = (status: number, data: object): Parameters<typeof readNewOpenAnswer>[0] => ({ kind: "response", status, isJson: true, json: { data: { ...data, addedLater: 1 }, addedLater: null } });
    expect(readNewOpenAnswer(answer(200, { open: true }))).toBe(true);
    const made = { id: PLAN, code: null, revision: 1, removals: 1, digest: "a".repeat(64), savedAt: "2026-12-24T12:00:00.000Z" };
    expect(meaningOfMakeAnswer(answer(201, made))).toEqual({ kind: "made", answer: made });
  });

  it("hears why something was refused, and what goes with the reason", () => {
    const refused = (code: string, details: object): Parameters<typeof meaningOfSaveAnswer>[0] =>
      ({ kind: "response", status: 409, isJson: true, json: { error: "No", code, currentStatus: "submitted", details: { ...details, addedLater: 1 }, addedLater: null } });
    const removed = { removals: 3, notesRemovedAt: 2 };
    expect(meaningOfSaveAnswer(refused("WORDS_REMOVED", removed), true)).toEqual({ kind: "removed", details: removed });
    const sentAt = "2026-12-24T11:00:00.000Z";
    expect(meaningOfSendAnswer(refused("INVALID_TRANSITION", { sentAt }), true)).toEqual({ kind: "stopped", why: "already-there", asked: true, stands: { reviewStatus: "submitted", sentAt } });
  });
});
