import type { Page } from "@playwright/test";

// -----------------------------------------------------------------------------
// What happened to a page that did not come as it should: which of its files
// did not come, what stood there instead, and whether it came by itself in the
// end. A failed case alone says only that something was not there in time, so
// a page met in the minute of a release could not be told from a broken one.
// -----------------------------------------------------------------------------

export interface LoadRecord {
  /** When each document of the page was there, in seconds from the start: a second one is a reload. */
  readonly documents: number[];
  /** Every answer of 400 and over and every request that got none, with its second and address, without what follows a "?". */
  readonly missing: string[];
}

export interface FailedPage extends LoadRecord {
  readonly stood: string | null;
  /** Null where the page still read the same when the wait was over. */
  readonly changedTo: string | null;
  readonly changedAfterSeconds: number | null;
}

/** Call before the page is opened. */
export function recordLoads(page: Page): LoadRecord {
  const start = Date.now();
  const seconds = (): number => Math.round((Date.now() - start) / 100) / 10;
  const address = (url: string): string => url.replace(/[?#].*$/u, "");
  const record: LoadRecord = { documents: [], missing: [] };
  page.on("domcontentloaded", () => { record.documents.push(seconds()); });
  page.on("response", (response) => {
    if (response.status() >= 400) record.missing.push(`${String(seconds())} s: ${String(response.status())} ${address(response.url())}`);
  });
  page.on("requestfailed", (request) => {
    record.missing.push(`${String(seconds())} s: ${request.failure()?.errorText ?? "no answer"} ${address(request.url())}`);
  });
  return record;
}

/** Reads what stands on the page, and waits this long for it to say something else. */
export async function readFailedPage(page: Page, record: LoadRecord, waitMs: number): Promise<FailedPage> {
  const words = async (): Promise<string | null> => {
    // A page on its way to the next document, or closed, has nothing to read.
    try { return await page.evaluate(() => document.body.innerText.replace(/\s+/gu, " ").trim().slice(0, 400)); } catch { return null; }
  };
  const start = Date.now();
  const stood = await words();
  while (!page.isClosed() && Date.now() - start < waitMs) {
    await new Promise<void>((resolve) => { setTimeout(resolve, 250); });
    const now = await words();
    if (now !== null && now !== "" && now !== stood) {
      return { ...record, stood, changedTo: now, changedAfterSeconds: Math.round((Date.now() - start) / 100) / 10 };
    }
  }
  return { ...record, stood, changedTo: null, changedAfterSeconds: null };
}
