import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { codeOnly } from "./helpers/source-text.js";

// ---------------------------------------------------------------------------
// Every notice a route sends once its write has committed runs beside the
// request (db/connection-wait.ts besideTheRequest): its reads take the pool's
// own limit, a busy minute delays it instead of dropping it, and the person is
// answered by the request's own deadline. What it does is proven on
// PostgreSQL (notices-after-a-move-postgres, db-connection-wait); this reads
// each route as it stands and names any notice taken out of it, as nothing
// else would notice: the route still answers, and only a busy minute drops
// the notice.
// ---------------------------------------------------------------------------

const SOURCE = join(import.meta.dirname, "..");

/** The calls a notice may run inside: the helper itself, and the review routes' own wrapper of it. */
const BESIDE = ["besideTheRequest(", "noticesAfterMove("] as const;

/**
 * Each notice, by its file and a line of its own, and how often that line stands in the file. A read a notice needs
 * is a line of it too: moved out in front of the wrapper, the person's request waits for it again. Every occurrence
 * must stand inside the wrapper, so a second copy outside it is named as well.
 */
const NOTICES: readonly { readonly file: string; readonly notice: string; readonly what: string; readonly times?: number }[] = [
  { file: "routes/public-enquiries.ts", notice: "const notified = await notifyCommercialTeam(db, {", what: "a stored enquiry's notice and emails" },
  { file: "routes/stripe-webhook.ts", notice: "announce(db, outcome, request.log)", what: "a deposit payment's notice" },
  { file: "routes/deposits.ts", notice: "title: \"Deposit could not be paid\",", what: "a deposit mismatch's notice" },
  { file: "routes/contracts.ts", notice: "title: \"Contract signed\",", what: "a contract signature's notice" },
  { file: "routes/proposals.ts", notice: "await moveDealWithProposal(db,", what: "a proposal's deal move" },
  { file: "routes/proposals.ts", notice: "await announceProposalChange(tx,", what: "a proposal change's announcement" },
  { file: "routes/proposals.ts", notice: "tellReadyBookings(db,", what: "a booking made ready by an acceptance", times: 4 },
  { file: "routes/contracts.ts", notice: "tellReadyBookings(db,", what: "a booking made ready by a signature" },
  { file: "routes/recorded-agreements.ts", notice: "tellReadyBookings(db,", what: "a booking made ready by a signature the venue wrote down" },
  { file: "routes/payments.ts", notice: "tellReadyBookings(db,", what: "a booking made ready by money written down" },
  { file: "routes/stripe-webhook.ts", notice: "tellIfReady(db, outcome, request.log)", what: "a booking made ready by a card payment" },
  { file: "routes/supplier-coordination.ts", notice: "audienceRoles: SUPPLIER_RESPONSE_AUDIENCE,", what: "a supplier reply's notice" },
  { file: "services/ai-usage.ts", notice: "await tx.insert(aiUsageLedger).values(entry);", what: "an AI call's usage record" },
  { file: "routes/configuration-reviews.ts", notice: "await notices();", what: "a review move's notices" },
  { file: "routes/configuration-reviews.ts", notice: "const ctx = await loadReviewEmailContext(db, config, request.user);", what: "each review move's read of who is emailed", times: 4 },
  {
    file: "routes/configuration-reviews.ts", notice: "const latest = await getLatestSnapshot(db, config.id);\n      const snapshotVersion = latest?.version ?? 1;",
    what: "a rejection's and a request for changes' read of the version they name", times: 2,
  },
  // The decision's email, with its reads of the room and the venue it names: all of it is tellDecision's.
  { file: "services/enquiry-decision-email.ts", notice: "await tellDecision(db, log, told);", what: "an enquiry decision's email" },
  { file: "services/enquiry-replies.ts", notice: "await sendEmail({ ...handOver, html }, {", what: "a reply sent from the desk" },
  { file: "services/proposal-emails.ts", notice: "await handOverLetter(db, log, asked, handOver);", what: "a proposal sent by email" },
  { file: "services/proposal-emails.ts", notice: "if (settled.moved !== null) await tell(db, settled.moved, log);", what: "what a letter's opened link records, and its deal move" },
  { file: "routes/events.ts", notice: "await recordEventPlanChange(db, {", what: "an event phase's change note, and a marker move's", times: 2 },
];

/** The review routes' four moves each hand their notices to the wrapper. */
const REVIEW_MOVES = ["\"submit\"", "\"approve\"", "\"reject\"", "\"request-changes\""] as const;

/** Whether the text at `index` stands inside the brackets of one of the calls named. */
function standsInside(text: string, index: number, calls: readonly string[]): boolean {
  const code = codeOnly(text);
  for (const call of calls) {
    let from = text.lastIndexOf(call, index);
    while (from !== -1) {
      let depth = 0;
      let inside = false;
      for (let at = from + call.length - 1; at < index; at += 1) {
        const ch = code.charAt(at);
        if (ch === "(") depth += 1;
        else if (ch === ")") depth -= 1;
        if (depth === 0) break;
        if (at === index - 1) inside = true;
      }
      if (inside) return true;
      from = from === 0 ? -1 : text.lastIndexOf(call, from - 1);
    }
  }
  return false;
}

describe("every notice after a committed write runs beside the request", () => {
  it.each(NOTICES.map((entry) => [entry.what, entry] as const))("%s", (_what, entry) => {
    // Line endings as the checkout has them: the anchors are written with \n.
    const text = readFileSync(join(SOURCE, entry.file), "utf8").replace(/\r\n/gu, "\n");
    const found: number[] = [];
    for (let at = text.indexOf(entry.notice); at !== -1; at = text.indexOf(entry.notice, at + 1)) found.push(at);
    expect(found.length, `${entry.file} no longer holds its notice's line as often as it did`).toBe(entry.times ?? 1);
    expect(found.filter((at) => !standsInside(text, at, BESIDE)).length, `${entry.file}: ${entry.what} runs inside the person's request`).toBe(0);
  });

  it("each review move hands its notices to the wrapper that runs them beside the request", () => {
    const text = readFileSync(join(SOURCE, "routes/configuration-reviews.ts"), "utf8");
    expect(REVIEW_MOVES.filter((move) => !text.includes(`noticesAfterMove(request.log, ${move}, config.id, async () => {`))).toEqual([]);
    expect(standsInside(text, text.indexOf("await notices();"), ["besideTheRequest("])).toBe(true);
  });
});
