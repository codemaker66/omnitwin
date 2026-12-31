import type { Page } from "@playwright/test";

/**
 * Keeps the next line that has an Undo beside it on the page. Such a line goes after six seconds, and waits while the
 * keyboard is on its key. A slow machine can take longer than that from the press that brings the line to a case's next
 * step, so the page itself puts the keyboard on the key as it is drawn. Ask for it before that press.
 */
export async function keepTheNextUndo(page: Page): Promise<void> {
  await page.evaluate(() => {
    const watching = new MutationObserver(() => {
      const undo = document.querySelector<HTMLElement>(".placement-notice__undo");
      if (undo === null) return;
      watching.disconnect();
      undo.focus();
    });
    watching.observe(document.body, { childList: true, subtree: true });
  });
}
