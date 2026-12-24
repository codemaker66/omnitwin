import type { Page } from "@playwright/test";
import { readColour, type Colour } from "../../src/test/in-page-colour.js";

/**
 * Runs `work` inside the page with the one reader of a colour (src/test/in-page-colour.ts). Both travel as their source,
 * as Playwright sends any function, so `work` too uses nothing declared outside itself; `asked` travels as JSON.
 */
export function withColours<Asked, Found>(
  page: Page,
  work: (read: (value: string) => Colour, asked: Asked) => Found,
  asked: Asked,
): Promise<Found> {
  return page.evaluate<Found>(`(${work.toString()})(${readColour.toString()}, ${JSON.stringify(asked)})`);
}
