import { test } from "@playwright/test";

// A measurement, not a check: what above the enquiry form changes height, and when, after a visit and after a change of window size.
interface Change { readonly t: number; readonly el: string; readonly from: number; readonly to: number; readonly faces: string; readonly text: string }

const watch = (): void => {
  const seen = new Map<Element, number>();
  const log: Change[] = [];
  (window as unknown as { changes: Change[] }).changes = log;
  const start = performance.now();
  const look = (): void => {
    const form = document.querySelector("#enquire");
    if (form !== null) {
      for (const one of document.querySelectorAll("main *")) {
        if (one.contains(form) || form.contains(one)) continue;
        if ((one.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING) === 0) continue;
        const height = one.getBoundingClientRect().height;
        const before = seen.get(one);
        if (before !== undefined && Math.abs(before - height) > 0.4 && one.children.length < 3) {
          log.push({ t: Math.round(performance.now() - start), el: `${one.tagName}.${one.className}`.slice(0, 60), from: before, to: height, faces: document.fonts.status, text: (one.textContent ?? "").slice(0, 40) });
        }
        seen.set(one, height);
      }
    }
    requestAnimationFrame(look);
  };
  look();
};

for (const [width, height] of [[390, 844], [820, 960], [1440, 960]] as const) {
  test(`what moves above the form at ${String(width)}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(watch);
    await page.goto("/#enquire");
    await page.getByTestId("enquiry-composer").waitFor();
    await page.waitForTimeout(3000);
    console.log(`VISIT ${String(width)}`, JSON.stringify(await page.evaluate(() => (window as unknown as { changes: Change[] }).changes)));
    for (const next of [390, 820, 1440]) {
      await page.evaluate(() => { (window as unknown as { changes: Change[] }).changes.length = 0; });
      await page.setViewportSize({ width: next, height });
      await page.waitForTimeout(1500);
      console.log(`RESIZED ${String(width)} to ${String(next)}`, JSON.stringify(await page.evaluate(() => (window as unknown as { changes: Change[] }).changes)));
    }
  });
}
