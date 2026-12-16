import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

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

/** Each notice, by its file and a line of its own. */
const NOTICES: readonly { readonly file: string; readonly notice: string; readonly what: string }[] = [
  { file: "routes/public-enquiries.ts", notice: "const notified = await notifyCommercialTeam(db, {", what: "a stored enquiry's notice and emails" },
  { file: "routes/stripe-webhook.ts", notice: "announce(db, outcome, request.log)", what: "a deposit payment's notice" },
  { file: "routes/deposits.ts", notice: "title: \"Deposit could not be paid\",", what: "a deposit mismatch's notice" },
  { file: "routes/contracts.ts", notice: "title: \"Contract signed\",", what: "a contract signature's notice" },
  { file: "routes/proposals.ts", notice: "await moveDealWithProposal(db,", what: "a proposal's deal move" },
  { file: "routes/proposals.ts", notice: "await announceProposalChange(tx,", what: "a proposal change's announcement" },
  { file: "routes/supplier-coordination.ts", notice: "audienceRoles: SUPPLIER_RESPONSE_AUDIENCE,", what: "a supplier reply's notice" },
  { file: "services/ai-usage.ts", notice: "await tx.insert(aiUsageLedger).values(entry);", what: "an AI call's usage record" },
  { file: "routes/configuration-reviews.ts", notice: "await notices();", what: "a review move's notices" },
  { file: "routes/enquiries.ts", notice: "idempotencyKey: `enquiry-approved:${enquiry.id}`,", what: "an enquiry decision's email" },
  { file: "routes/events.ts", notice: "await recordEventPlanChange(db, {", what: "an event phase's change note" },
];

/** The review routes' four moves each hand their notices to the wrapper. */
const REVIEW_MOVES = ["\"submit\"", "\"approve\"", "\"reject\"", "\"request-changes\""] as const;

/** The text with its strings and comments blanked, so brackets in them are not counted. Same length as the text. */
function codeOnly(text: string): string {
  let out = "";
  let at = 0;
  while (at < text.length) {
    const two = text.slice(at, at + 2);
    const one = text.charAt(at);
    if (two === "//") {
      const end = text.indexOf("\n", at);
      const stop = end === -1 ? text.length : end;
      out += " ".repeat(stop - at);
      at = stop;
    } else if (two === "/*") {
      const end = text.indexOf("*/", at + 2);
      const stop = end === -1 ? text.length : end + 2;
      out += text.slice(at, stop).replace(/[^\n]/gu, " ");
      at = stop;
    } else if (one === "\"" || one === "'" || one === "`") {
      let stop = at + 1;
      while (stop < text.length && text.charAt(stop) !== one) stop += text.charAt(stop) === "\\" ? 2 : 1;
      out += " ".repeat(Math.min(stop + 1, text.length) - at);
      at = stop + 1;
    } else {
      out += one;
      at += 1;
    }
  }
  return out;
}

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
    const text = readFileSync(join(SOURCE, entry.file), "utf8");
    const index = text.indexOf(entry.notice);
    expect(index, `${entry.file} no longer holds its notice's line`).toBeGreaterThan(-1);
    expect(standsInside(text, index, BESIDE), `${entry.file}: ${entry.what} runs inside the person's request`).toBe(true);
  });

  it("each review move hands its notices to the wrapper that runs them beside the request", () => {
    const text = readFileSync(join(SOURCE, "routes/configuration-reviews.ts"), "utf8");
    expect(REVIEW_MOVES.filter((move) => !text.includes(`noticesAfterMove(request.log, ${move}, config.id, async () => {`))).toEqual([]);
    expect(standsInside(text, text.indexOf("await notices();"), ["besideTheRequest("])).toBe(true);
  });
});
