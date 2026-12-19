import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { codeOnly } from "./helpers/source-text.js";

// ---------------------------------------------------------------------------
// A request refused a database connection is answered 503 with the API's own
// words, and nothing is logged for it alone (T-888): the error handler does
// that once the refusal reaches it. A catch that answers every error it does
// not name with a 5xx of its own would answer a refusal as that failure
// instead ("AI draft generation failed", 502), and log a line for each refused
// request in a busy minute. This reads every catch, every promise `.catch(`
// callback and every route error mapper (`function …Error(…): FastifyReply`)
// in routes/, middleware/ and services/ (not their subfolders). Each 5xx it answers, as a reply's
// status or code or a result's `status: 5xx` or `deny(5xx`, must stand after
// the refusal's own rethrow (`if (connectionWaitRefusalIn(err) !== null) throw
// err;`), or after a rethrow of every error but one named
// (`if (!(err instanceof Named)) throw err;`), or inside a branch that names
// its error (`if (err instanceof Named)`, in every alternative of its
// condition). Neither the bare `Error` nor `DrizzleQueryError` names one: every
// failed query, a refused one included, arrives as both. Otherwise the catch is
// listed below with why it is answered as it is.
//
// What it cannot see: a status that is not a literal (`reply.status(e.status)`;
// at this writing each stands after a named rethrow), a mapper under another
// name, a catch-all in any other folder or a subfolder, a refusal answered by a
// helper the catch calls, a rethrow that stands before the answer but inside a
// narrower branch, and a catch that throws an error of its own without the
// refusal as its cause. Nor four forms: a promise `.catch((e) => reply…)`
// whose callback has no braces, a typed callback `.catch((e): FastifyReply =>
// …)`, a failure handled as `.then(ok, fail)`, and a negation inside a
// condition that otherwise names its error (`if (e instanceof A && !…)`).
// ---------------------------------------------------------------------------

const SOURCE = join(import.meta.dirname, "..");
const FOLDERS = ["routes", "middleware", "services"] as const;

/** Catches answered as they are, by file and a line of their own. */
const ANSWERED_AS_THEY_ARE: readonly { readonly file: string; readonly inside: string; readonly why: string }[] = [
  { file: "routes/deposits.ts", inside: "\"deposit.close_failed\", sessionId: lapsing.stripeCheckoutSessionId", why: "its try only asks Stripe to close a page" },
  { file: "routes/deposits.ts", inside: "\"deposit.checkout_failed\"", why: "its try only asks Stripe to open a page" },
  { file: "routes/webhooks.ts", inside: "\"Clerk webhook processing failed\"", why: "it answers 503 itself, with the retry its sender needs" },
];

/** The files whose catches or mappers pass a refusal on by name: the walk must find each of them doing it. */
const PASSING_ON = [
  "middleware/require-editable-config.ts", "routes/ai-assistant.ts", "routes/assets.ts", "routes/decisions.ts", "routes/enquiry-summary-draft.ts",
  "routes/event-architect.ts", "routes/foundry-derivative-rights.ts", "routes/proposal-message-draft.ts", "routes/reconstruction-foundry.ts",
  "routes/runtime-package-previews.ts",
] as const;

const OPENS = /\bcatch\s*(?:\([^)]*\))?\s*\{|\.catch\(\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>\s*\{|\bfunction\s+\w*Error\s*\([^)]*\)\s*:\s*FastifyReply\s*\{/gu;
const FAILURE_ANSWER = /\.(?:status|code)\(5\d\d\)|\bstatus:\s*5\d\d\b|\bdeny\(\s*5\d\d\b/gu;
/** The refusal's own rethrow. */
const REFUSAL_RETHROWN = /if\s*\(\s*connectionWaitRefusalIn\(\s*\w+\s*\)\s*!==\s*null\s*\)\s*throw\s+\w+\s*;/u;
/** Every error but the one named passes on. */
const UNNAMED_RETHROWN = /if\s*\(\s*!\s*\(\s*\w+\s+instanceof\s+(?!(?:Error|DrizzleQueryError)\b)[\w.]+\s*\)\s*\)\s*throw\s+\w+\s*;/u;
/** One alternative of a condition that names its error: not negated, and not a class every failed query is. */
const NAMED_ALTERNATIVE = /^(?!\s*!)[^{};]*\binstanceof\s+(?!(?:Error|DrizzleQueryError)\b)[\w.]+/u;

/** Whether the statement is an `if` that names its error in every alternative of its condition. */
function namesItsError(statement: string): boolean {
  const opening = /^if\s*\(/u.exec(statement);
  if (opening === null) return false;
  const from = opening[0].length;
  let depth = 1;
  let to = from;
  for (; to < statement.length && depth > 0; to += 1) {
    const ch = statement.charAt(to);
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
  }
  return depth === 0 && statement.slice(from, to - 1).split("||").every((alternative) => NAMED_ALTERNATIVE.test(alternative));
}

function closingBrace(code: string, open: number): number {
  let depth = 0;
  for (let at = open; at < code.length; at += 1) {
    const ch = code.charAt(at);
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return at;
    }
  }
  return code.length - 1;
}

/** Whether the answer at `at` stands in a branch that names its error, braced or not. */
function inNamedBranch(body: string, at: number): boolean {
  const statementStart = Math.max(body.lastIndexOf(";", at), body.lastIndexOf("{", at), body.lastIndexOf("}", at)) + 1;
  if (namesItsError(body.slice(statementStart, at).trim())) return true;
  for (let open = body.lastIndexOf("{", at); open > 0; open = body.lastIndexOf("{", open - 1)) {
    if (closingBrace(body, open) < at) continue;
    const before = body.slice(0, open);
    const start = Math.max(before.lastIndexOf(";"), before.lastIndexOf("{"), before.lastIndexOf("}")) + 1;
    if (namesItsError(before.slice(start).trim().replace(/^else\s+/u, ""))) return true;
  }
  return false;
}

interface Catch {
  readonly file: string;
  readonly line: number;
  /** The catch's own text, strings and comments included. */
  readonly text: string;
  readonly namesTheRefusal: boolean;
  readonly passesRefusalOn: boolean;
}

/** Every catch, `.catch(` callback and route error mapper in the folders read that answers a 5xx. */
function catchesAnswering5xx(): Catch[] {
  const found: Catch[] = [];
  for (const folder of FOLDERS) {
    for (const name of readdirSync(join(SOURCE, folder)).filter((entry) => entry.endsWith(".ts")).sort()) {
      const file = `${folder}/${name}`;
      const text = readFileSync(join(SOURCE, file), "utf8").replace(/\r\n/gu, "\n");
      const code = codeOnly(text);
      for (const match of code.matchAll(OPENS)) {
        const open = match.index + match[0].length - 1;
        const close = closingBrace(code, open);
        const body = code.slice(open, close + 1);
        const answers = [...body.matchAll(FAILURE_ANSWER)];
        if (answers.length === 0) continue;
        const unpassed = answers.filter((answer) => {
          const before = body.slice(0, answer.index);
          return !REFUSAL_RETHROWN.test(before) && !UNNAMED_RETHROWN.test(before) && !inNamedBranch(body, answer.index);
        });
        found.push({
          file,
          line: text.slice(0, match.index).split("\n").length,
          text: text.slice(open, close + 1),
          namesTheRefusal: REFUSAL_RETHROWN.test(body),
          passesRefusalOn: unpassed.length === 0,
        });
      }
    }
  }
  return found;
}

describe("a refused database connection is answered 503, never as a route's own failure", () => {
  const catches = catchesAnswering5xx();

  it("every 5xx a catch answers stands after the refusal is passed on, or in a branch that names its error", () => {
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
