import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// Three things about the client's own page that only its stylesheet holds: a
// line that says what came of a press is in the page while it is empty, because
// the first words put in one that was not there may go unheard; the form's
// presses keep their own height beside a long letter; and an address without a
// single gap breaks where the line ends.
// ---------------------------------------------------------------------------

const RULES = [...readFileSync(resolve("src/components/shared/client-page/client-page.css"), "utf8").replaceAll(/\/\*[\s\S]*?\*\//gu, "").matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
  .map(([, selector, rules]) => ({ selector: (selector ?? "").trim(), rules: rules ?? "" }));
const of = (selector: string): string => RULES.filter((one) => one.selector === selector).map((one) => one.rules).join(" ");

describe("the stylesheet of the client's own page", () => {
  it.each(["client-page__came", "client-page__stopped", "client-page__hint", "client-let-in__said"])("keeps an empty .%s in the page, where a screen reader hears it speak", (line) => {
    const empty = RULES.filter(({ selector }) => selector.includes(":empty") && selector.includes(`.${line}`));
    expect(empty.map(({ rules }) => rules.trim())).toEqual(["position: absolute;"]);
    expect(of(`.${line}`)).not.toMatch(/display:\s*none/u);
  });

  it("gives the presses of the form their own height, also where the letter beside them is long", () => {
    expect(of(".client-let-in__press")).toContain("align-content: start");
  });

  it("lets a long address break anywhere, by the rule every browser knows and by the older one", () => {
    expect(of(".client-page")).toContain("overflow-wrap: anywhere");
    expect(of(".client-page")).toContain("word-break: break-word");
  });
});
