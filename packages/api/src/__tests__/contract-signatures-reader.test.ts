import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sourceUnder } from "./helpers/pool-work-after-commit.js";

// ---------------------------------------------------------------------------
// A row in "proposal_contract_signatures" is not yet a signature that counts:
// the venue can write one down and take it back (T-1115). So one file reads the
// table, services/contract-signatures.ts, and everything that asks whether an
// agreement is signed asks there. This fails when another file names it.
//
// The two that write a signature, and the fixture that writes one, are listed
// with the one thing they may do. No database needed.
// ---------------------------------------------------------------------------

const NAMES_THE_TABLE = /\bproposalContractSignatures\b|\bproposal_contract_signatures\b/u;

/** The files that name the table besides its one reader, and why each may. */
const OTHERS: Readonly<Record<string, string>> = {
  "db/schema.ts": "declares it",
  "routes/contracts.ts": "writes the client's own, given on their link",
  "services/recorded-signatures.ts": "writes one the venue recorded",
  "scripts/journeys-seed.ts": "writes the made-up signature of the journeys' venue",
};

const source = sourceUnder(join(import.meta.dirname, ".."));
/** The file without its comments, which may speak of the table. */
const codeOf = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//gu, "").replace(/(^|\s)\/\/[^\n]*/gu, "$1");

describe("whether an agreement is signed is asked in one place", () => {
  it("only its reader, and the writers listed here, name the table of signatures", () => {
    const naming = [...source].flatMap(([file, text]) => (NAMES_THE_TABLE.test(codeOf(text)) ? [file] : [])).sort();
    expect(naming).toEqual(["services/contract-signatures.ts", ...Object.keys(OTHERS)].sort());
  });

  it("the writers insert into it and never select from it", () => {
    for (const file of ["routes/contracts.ts", "services/recorded-signatures.ts"]) {
      const code = codeOf(source.get(file) ?? "");
      expect(code, file).toMatch(/\.insert\(proposalContractSignatures\)/u);
      expect(code, file).not.toMatch(/\.(?:from|innerJoin|leftJoin)\(\s*proposalContractSignatures\b/u);
    }
  });
});
