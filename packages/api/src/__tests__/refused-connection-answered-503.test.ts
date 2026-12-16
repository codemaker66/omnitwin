import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { codeOnly } from "./helpers/source-text.js";

// ---------------------------------------------------------------------------
// A request refused a database connection is answered 503 with the API's own
// words, and nothing is logged for it alone (T-888): the error handler does
// that once the refusal reaches it. A route's catch that answers every error
// it does not name with a 5xx of its own would answer a refusal as that
// failure instead ("AI draft generation failed", 502), and log a line for each
// refused request in a busy minute. This reads every catch in routes/ whose
// last answer is a 5xx, and every route error mapper: each passes a refusal on
// first (connectionWaitRefusalIn), or passes on every error it does not name,
// or is listed below with why it is answered as it is.
// ---------------------------------------------------------------------------

const ROUTES = join(import.meta.dirname, "..", "routes");

/** Catches answered as they are, by file and a line of their own. */
const ANSWERED_AS_THEY_ARE: readonly { readonly file: string; readonly inside: string; readonly why: string }[] = [
  { file: "deposits.ts", inside: "\"deposit.close_failed\", sessionId: lapsing.stripeCheckoutSessionId", why: "its try only asks Stripe to close a page" },
  { file: "deposits.ts", inside: "\"deposit.checkout_failed\"", why: "its try only asks Stripe to open a page" },
  { file: "webhooks.ts", inside: "\"Clerk webhook processing failed\"", why: "it answers 503 itself, with the retry its sender needs" },
];

/** The files whose catches or mappers pass a refusal on by name: the walk must find each of them doing it. */
const PASSING_ON = [
  "ai-assistant.ts", "assets.ts", "decisions.ts", "enquiry-summary-draft.ts", "event-architect.ts", "foundry-derivative-rights.ts",
  "proposal-message-draft.ts", "reconstruction-foundry.ts", "runtime-package-previews.ts",
] as const;

/** `if (!(error instanceof Named)) throw error;`: every error but the one named passes on. */
const PASSES_ON_THE_UNNAMED = /if\s*\(\s*!\s*\(\s*\w+\s+instanceof\s+\w+\s*\)\s*\)\s*throw\b/u;

interface Catch {
  readonly file: string;
  readonly line: number;
  /** The catch's own text, strings and comments included. */
  readonly text: string;
  readonly namesTheRefusal: boolean;
  readonly passesRefusalOn: boolean;
}

/** Every catch block and route error mapper in routes/ whose last answer is a 5xx. */
function catchesAnswering5xx(): Catch[] {
  const found: Catch[] = [];
  for (const file of readdirSync(ROUTES).filter((name) => name.endsWith(".ts")).sort()) {
    const text = readFileSync(join(ROUTES, file), "utf8").replace(/\r\n/gu, "\n");
    const code = codeOnly(text);
    for (const match of code.matchAll(/\bcatch\s*(?:\([^)]*\))?\s*\{|\bfunction\s+\w*Error\s*\([^)]*\)\s*:\s*FastifyReply\s*\{/gu)) {
      const open = match.index + match[0].length - 1;
      let depth = 0;
      let close = open;
      for (; close < code.length; close += 1) {
        const ch = code.charAt(close);
        if (ch === "{") depth += 1;
        else if (ch === "}") {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      const body = code.slice(open, close + 1);
      const last = [...body.matchAll(/\.status\(5\d\d\)/gu)].at(-1);
      if (last === undefined) continue;
      const before = body.slice(0, last.index);
      const namesTheRefusal = before.includes("connectionWaitRefusalIn(");
      found.push({
        file,
        line: text.slice(0, match.index).split("\n").length,
        text: text.slice(open, close + 1),
        namesTheRefusal,
        passesRefusalOn: namesTheRefusal || PASSES_ON_THE_UNNAMED.test(before) || /\bthrow\s+\w+\s*;\s*\}$/u.test(body),
      });
    }
  }
  return found;
}

describe("a refused database connection is answered 503, never as a route's own failure", () => {
  const catches = catchesAnswering5xx();

  it("every catch in routes/ whose last answer is a 5xx passes a refusal on first", () => {
    const listed = (entry: Catch): boolean => ANSWERED_AS_THEY_ARE.some((known) => known.file === entry.file && entry.text.includes(known.inside));
    expect(catches.filter((entry) => !entry.passesRefusalOn && !listed(entry)).map((entry) => `${entry.file}:${String(entry.line)}`)).toEqual([]);
  });

  it("each catch listed as answered as it is still stands as listed", () => {
    expect(ANSWERED_AS_THEY_ARE.filter((known) => !catches.some((entry) => entry.file === known.file && entry.text.includes(known.inside) && !entry.passesRefusalOn)))
      .toEqual([]);
  });

  it("the walk finds each catch-all that passes a refusal on by name", () => {
    expect(PASSING_ON.filter((file) => !catches.some((entry) => entry.file === file && entry.namesTheRefusal))).toEqual([]);
  });
});
