import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// The competitor watch's boundaries, read from the code itself:
//   - the suggestion maths never reads a competitor's figure (CMA guidance on
//     pricing algorithms; the Competition Act 1998, Chapter I);
//   - the page check can never write a capture or keep a page;
// The behaviour behind each, and the screenshot's upload scope, is proven on
// PostgreSQL in
// competitor-watch-postgres.test.ts, including identical suggestions with
// and without captures.
// ---------------------------------------------------------------------------

const WATCH_NAMES = [
  "competitor-watch-data",
  "competitor-watch",
  "page-check",
  "competitor-prices",
  "competitorVenues",
  "competitorPriceCaptures",
  "competitorPageChecks",
  "competitorLosses",
  "competitor_price_captures",
  "competitor_venues",
  "competitor_losses",
];

/** The code without its comments, which may name the rule they keep. */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//gu, "").replace(/(^|[^:"'`])\/\/.*$/gmu, "$1");
}

describe("the suggestion maths", () => {
  it("reads nothing of the competitor watch", async () => {
    for (const file of ["src/services/pricing-advice.ts", "src/services/pricing-desk-data.ts", "src/routes/pricing-desk.ts"]) {
      const text = code(await readFile(resolve(file), "utf8"));
      for (const name of WATCH_NAMES) expect(text.includes(name), `${file} must not name ${name}`).toBe(false);
    }
  });
});

describe("the page check", () => {
  it("never writes a capture and never keeps the page", async () => {
    const check = await readFile(resolve("src/services/page-check.ts"), "utf8");
    expect(check).not.toMatch(/competitorPriceCaptures|competitor_price_captures|insert\(|writeFile/u);
    const data = await readFile(resolve("src/services/competitor-watch-data.ts"), "utf8");
    const pass = data.slice(data.indexOf("export async function runPageChecks"));
    expect(pass).not.toContain("competitorPriceCaptures");
    // What a check stores: the hash, the date, the status, what robots.txt said.
    expect(pass).toMatch(/contentHash: answer\.hash/u);
    expect(pass).not.toMatch(/\.body\b/u);
  });
});
