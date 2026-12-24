import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// Nothing on /pricing lifts under the mouse (T-1036).
//
// The house rule (.claude/conventions/product-experience.md, "How things
// move"): hover is a quiet change of colour. The page's buttons and its two
// kinds of card used to rise by 2 to 4 px.
//
// happy-dom applies no hover, so this reads the page's source as text: the
// rules in its own style text, and the inline transitions that would carry a
// lift if one came back.
// ---------------------------------------------------------------------------

const PAGE = readFileSync("src/pages/PricingPage.tsx", "utf8");

/** The page's own style text. Each ${NAME} is put back as its name and the
 *  comments are taken out, so every brace left belongs to a rule. */
const STYLE = (/style\.textContent = `([^`]*)`/u.exec(PAGE)?.[1] ?? "")
  .replace(/\$\{(\w+)\}/gu, "$1")
  .replace(/\/\*[\s\S]*?\*\//gu, "");

/** What a rule under the mouse may set: a colour, and nothing that moves, fades or resizes. */
const COLOURS = ["color", "background", "background-color", "border-color", "text-decoration-color"];

const LIFTS = /(?<![\w-])(?:filter|transform|scale|translate|box-shadow)(?![\w-])/gu;

/** The declarations of every rule that answers the mouse on `name`. */
function hoverDeclarations(name: string): string {
  return [...STYLE.matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
    .filter((match) => (match[1] ?? "").includes(`.${name}:hover`))
    .map((match) => match[2] ?? "")
    .join("\n");
}

/** The inline transition of every element with the class `name`, or null
 *  where it has none. Its style object ends at the first "}}". */
function inlineTransitions(name: string): (string | null)[] {
  return [...PAGE.matchAll(/className="([^"]+)"/gu)]
    .filter((match) => (match[1] ?? "").split(/\s+/u).includes(name))
    .map((match) => {
      const element = PAGE.slice(match.index, PAGE.indexOf("}}", match.index));
      return /(?<![\w-])transition:\s*"([^"]*)"/u.exec(element)?.[1] ?? null;
    });
}

describe("nothing on the pricing page lifts under the mouse", () => {
  it.each(["pricing-cta-primary", "pricing-addon-card", "pricing-scan-card"])(".%s keeps its brightness, size, place and shadow", (name) => {
    const set = [...hoverDeclarations(name).matchAll(/([\w-]+)\s*:/gu)].map((match) => match[1]);
    expect(set.filter((property) => !COLOURS.includes(property ?? ""))).toEqual([]);
    const transitions = inlineTransitions(name);
    expect(transitions.length).toBeGreaterThan(0);
    for (const transition of transitions) expect(transition?.match(LIFTS) ?? null).toBeNull();
  });

  it.each(["pricing-addon-card", "pricing-scan-card"])(".%s keeps the colour of its edge in its hover rule, and in its transition nothing else", (name) => {
    expect(hoverDeclarations(name)).toMatch(/(?<![\w-])border-color\s*:/u);
    expect(inlineTransitions(name)).toEqual(["border-color 0.25s ease"]);
  });
});
