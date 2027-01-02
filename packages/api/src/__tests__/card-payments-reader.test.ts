import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sourceUnder } from "./helpers/pool-work-after-commit.js";

// ---------------------------------------------------------------------------
// A row in "deposit_payments" is what Stripe reported, and no longer all there
// is to say of a payment by card: the venue can give money of it back itself,
// by bank transfer, say (T-NNN). So one file reads the table for whoever asks
// what is held or where a payment stands, services/payments/card-payments.ts.
// This fails when another file names it. No database needed.
// ---------------------------------------------------------------------------

const NAMES_THE_TABLE = /from "[./]*db\/schema\.js"/u;
/** The name alone is also that of the payments' own settings in index.ts, which never come from the schema. */
const names = (code: string): boolean => (NAMES_THE_TABLE.test(code) && /\bdepositPayments\b/u.test(code)) || /\bdeposit_payments\b/u.test(code);

/** The files that name the table besides its one reader, and why each may. */
const OTHERS: Readonly<Record<string, string>> = {
  "db/schema.ts": "declares it",
  "routes/deposits.ts": "writes the page that the client opens to pay on",
  "routes/stripe-webhook.ts": "tells the venue what one report of Stripe's says",
  "services/confirm-by-rule.ts": "holds the rows, and reads nothing of them",
  "services/payments/deposit-ledger.ts": "writes down what Stripe reports",
};

const source = sourceUnder(join(import.meta.dirname, ".."));
/** The file without its comments, which may speak of the table. */
const codeOf = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//gu, "").replace(/(^|\s)\/\/[^\n]*/gu, "$1");

describe("what is held of a payment by card is asked in one place", () => {
  it("only its reader, and those listed here, name the table of Stripe's payments", () => {
    const naming = [...source].flatMap(([file, text]) => (names(codeOf(text)) ? [file] : [])).filter((file) => !file.startsWith("scripts/") && !file.startsWith("__tests__/")).sort();
    expect(naming).toEqual(["services/payments/card-payments.ts", ...Object.keys(OTHERS)].sort());
  });

  it("the page that opens a payment writes one and never selects, and the venue's rule takes their ids alone", () => {
    const [page, rule] = ["routes/deposits.ts", "services/confirm-by-rule.ts"].map((file) => codeOf(source.get(file) ?? ""));
    expect(page).toMatch(/\.insert\(depositPayments\)/u);
    expect(page).not.toMatch(/\.(?:from|innerJoin|leftJoin)\(\s*depositPayments\b/u);
    expect(rule?.match(/depositPayments\.\w+/gu)?.filter((column) => !["depositPayments.id", "depositPayments.depositRequestId"].includes(column))).toEqual([]);
  });
});
