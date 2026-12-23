import { expect, test } from "@playwright/test";
const OUT = process.env.LAB_OUT ?? ".";
const PLAN_ID = "30000000-0000-4000-8000-000000000012";
const LIST = `/plan/${PLAN_ID}/guests?kit=on`;
const PAPER = `/plan/${PLAN_ID}/guests/paper?kit=on`;
const FIRST = ["Ailsa", "Brodie", "Catriona", "Duncan", "Eilidh", "Fergus", "Gregor", "Isla", "Kirsty", "Morag"];
const LAST = ["Anderson", "Baird", "Campbell", "Docherty", "Fraser", "Henderson", "Kerr", "MacLeod", "Paterson", "Sinclair", "Thomson", "Wallace"];
const NAMES = ["Deacon Ian Smith OBE", "Callum Reid Jr", "Ailsa Lennox (plus one)", "Alex Bell", "Alex Bell", ...FIRST.flatMap((f) => LAST.map((l) => `${f} ${l}`))];
const PARTY = (at: number): string => (at === 3 ? "Bride's family" : at === 4 ? "Choir" : at % 3 === 0 ? "Fraser family" : "");
const SHEET = ["Name\tParty", ...NAMES.map((name, at) => `${name}\t${PARTY(at)}`)].join("\n");

async function ready(context: any, page: any, width: number, height: number): Promise<void> {
  await context.route((url: URL) => !["localhost", "127.0.0.1"].includes(url.hostname) || url.port === "3001", (route: any) => route.abort());
  page.on("pageerror", (error: Error) => { console.log(`  PAGE ERROR ${error.message}`); });
  await page.setViewportSize({ width, height });
}
async function shot(page: any, name: string, whole = false): Promise<void> {
  await page.evaluate(async () => { await document.fonts.ready; });
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: whole });
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (wide > 0) console.log(`  ${name}: SIDEWAYS ${String(wide)} px`);
}
async function paste(page: any, text: string, press: RegExp | string): Promise<void> {
  const box = page.getByLabel("Paste the names");
  if (!(await box.isVisible())) await page.getByRole("button", { name: /^(Paste a list|Add guests)$/u }).first().click();
  await box.fill(text);
  await page.getByRole("button", { name: press }).click();
}
async function tables(page: any, n: number, seats = 10): Promise<void> {
  if (!(await page.getByRole("form", { name: "Set the tables" }).isVisible())) await page.getByRole("button", { name: /^(Set the tables|Change the tables)$/u }).first().click();
  const form = page.getByRole("form", { name: "Set the tables" });
  await form.getByRole("spinbutton").nth(0).fill(String(n));
  await form.getByRole("spinbutton").nth(1).fill(String(seats));
  await form.getByRole("button", { name: "Set the tables", exact: true }).click();
}
/** Waits until the device holds as many guests and tables as the page shows. */
async function kept(page: any, guests: number): Promise<void> {
  await expect.poll(() => page.evaluate(async (key: string) => {
    const db: IDBDatabase = await new Promise((ok, no) => { const r = indexedDB.open("venviewer-guest-lists"); r.onsuccess = () => { ok(r.result); }; r.onerror = () => { no(r.error); }; });
    const row: any = await new Promise((ok) => { const r = db.transaction("lists").objectStore("lists").get(key); r.onsuccess = () => { ok(r.result); }; });
    db.close();
    return row?.value?.guests?.length ?? 0;
  }, PLAN_ID)).toBe(guests);
}

for (const [size, width, height] of [["390", 390, 844], ["1440", 1440, 900]] as const) {
  test(`${size}: a paste it cannot be sure of`, async ({ page, context }) => {
    await ready(context, page, width, height);
    await page.goto(LIST);
    await page.getByRole("button", { name: "Paste a list", exact: true }).click();
    await page.getByLabel("Paste the names").fill("Diet\tEmail address\nVegan\tone@guests.example.test\nNo nuts\ttwo@guests.example.test");
    await shot(page, `${size}-1-which-column`, true);
    await page.getByLabel("Paste the names").fill("Ailsa Fraser\nBaird, Duncan\nCatriona Kerr, vegan, table 4\nMorag Sinclair");
    await shot(page, `${size}-2-commas`, true);
  });

  test(`${size}: the desk, two of one name, Undo, and the file`, async ({ page, context }) => {
    await ready(context, page, width, height);
    await page.goto(LIST);
    await paste(page, SHEET, `Add ${String(NAMES.length)} guests`);
    await tables(page, 12);
    const first = page.getByRole("button", { name: "Table 1", exact: true });
    if (!(await first.isVisible())) await page.getByRole("button", { name: /^Tables/u }).first().click();
    await first.click();
    await shot(page, `${size}-3-two-of-one-name`, true);
    await page.getByRole("button", { name: "Alex Bell (Choir)", exact: true }).click();
    await shot(page, `${size}-4-who-is-moving`);
    await page.getByRole("button", { name: "Let go", exact: true }).click();
    await page.getByRole("button", { name: "Seat everyone", exact: true }).click();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await page.evaluate(() => { window.scrollTo(0, 0); });
    await shot(page, `${size}-5-undone`);
    // The browser refuses to keep anything from here.
    await page.evaluate(() => { IDBObjectStore.prototype.put = () => { throw new DOMException("full", "QuotaExceededError"); }; });
    await page.getByRole("button", { name: "Seat everyone", exact: true }).click();
    await expect(page.getByText(/^This browser is not keeping your latest changes/u)).toBeVisible();
    const file = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download the list", exact: true }).click();
    console.log(`  the file is called: ${(await file).suggestedFilename()}`);
    await page.evaluate(() => { window.scrollTo(0, 0); });
    await shot(page, `${size}-6-not-kept`);
    await page.getByRole("button", { name: "I have the file", exact: true }).scrollIntoViewIfNeeded();
    await shot(page, `${size}-7-do-you-have-the-file`);
  });

  test(`${size}: two tabs`, async ({ page, context }) => {
    test.setTimeout(90_000);
    await ready(context, page, width, height);
    await page.goto(LIST);
    await paste(page, SHEET, `Add ${String(NAMES.length)} guests`);
    await tables(page, 12);
    await kept(page, NAMES.length);
    const other = await context.newPage();
    await other.goto(LIST);
    // With tables set the page opens on them; the guests are the first count in the strip.
    for (const tab of [page, other]) {
      await tab.getByRole("button", { name: /^Guests \d/u }).first().click();
      await expect(tab.getByRole("button", { name: "Edit Alex Bell", exact: true }).first()).toBeAttached();
    }

    // Here a guest is being edited, and the other tab gives the same guest another party.
    await page.getByRole("button", { name: "Edit Alex Bell", exact: true }).first().click();
    await page.getByRole("form", { name: "Edit a guest" }).getByLabel("Party").fill("Top table");
    await other.bringToFront();
    await other.getByRole("button", { name: "Edit Alex Bell", exact: true }).first().click();
    const theirs = other.getByRole("form", { name: "Edit a guest" });
    await theirs.getByLabel("Party").fill("Groom's family, please keep away from the band");
    await theirs.getByRole("button", { name: "Save", exact: true }).click();
    await other.waitForTimeout(1500);
    await page.bringToFront();
    await page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); window.dispatchEvent(new Event("focus")); });
    await page.waitForTimeout(1200);
    await page.getByRole("form", { name: "Edit a guest" }).getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("form", { name: "Edit a guest" }).scrollIntoViewIfNeeded();
    await shot(page, `${size}-8-both-shown`);
    await page.getByRole("button", { name: "Keep what is on the list", exact: true }).click();

    // Here a number is typed for the tables, and the question before a delete is on the page.
    await page.getByRole("button", { name: /^Delete/u }).last().click();
    await other.bringToFront();
    await paste(other, "Zander Quinn\nYvonne Quinn", "Add 2 guests");
    await other.waitForTimeout(1500);
    await page.bringToFront();
    await page.getByRole("button", { name: /for good$/u }).click();
    await expect(page.getByText(/^This list was changed in another tab, so nothing was deleted/u)).toBeVisible();
    await page.getByRole("button", { name: "Keep the list", exact: true }).scrollIntoViewIfNeeded();
    await shot(page, `${size}-9-asked-again`);
  });

  test(`${size}: the paper on the screen`, async ({ page, context }) => {
    await ready(context, page, width, height);
    await page.addInitScript(() => { window.print = () => undefined; });
    await page.goto(LIST);
    await paste(page, SHEET, `Add ${String(NAMES.length)} guests`);
    await tables(page, 12);
    await page.getByRole("button", { name: "Seat everyone", exact: true }).click();
    await kept(page, NAMES.length);
    await page.goto(PAPER);
    await page.getByRole("button", { name: "Print", exact: true }).click();
    await expect(page.getByTestId("guest-paper-tools").getByText(/^Version 1 · /u)).toBeVisible();
    await page.goto(LIST);
    await page.getByRole("button", { name: "Undo", exact: true }).waitFor();
    await paste(page, "Rowan Gillies", "Add 1 guest");
    await kept(page, NAMES.length + 1);
    await page.goto(PAPER);
    await expect(page.getByText("The list has changed since. The next print is version 2.")).toBeVisible();
    await shot(page, `${size}-10-plan-changed-since`);
    await shot(page, `${size}-11-plan-whole`, true);
    await page.goto(`${PAPER}&sheet=covers`);
    await expect(page.getByTestId("guest-paper-sheet")).toHaveAttribute("data-sheet", "covers");
    await page.waitForTimeout(900);
    await shot(page, `${size}-12-covers`, true);
    await page.addInitScript(() => { IDBObjectStore.prototype.get = () => { throw new DOMException("no", "UnknownError"); }; });
    await page.goto(PAPER);
    await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await shot(page, `${size}-13-not-opened`);
  });
}

test("the printed pages, with the browser's own header and footer asked for", async ({ page, context }) => {
  await ready(context, page, 1440, 900);
  await page.goto(LIST);
  await paste(page, SHEET, `Add ${String(NAMES.length)} guests`);
  await tables(page, 12);
  await page.getByRole("button", { name: "Seat everyone", exact: true }).click();
  await kept(page, NAMES.length);
  for (const sheet of ["table-plan", "by-table", "place-cards", "host-guide", "covers"]) {
    await page.goto(`${PAPER}&sheet=${sheet}`);
    await expect(page.getByTestId("guest-paper-sheet")).toHaveAttribute("data-sheet", sheet);
    await page.evaluate(async () => { await document.fonts.ready; });
    await page.waitForTimeout(400);
    await page.pdf({ path: `${OUT}/paper-${sheet}.pdf`, format: "A4", preferCSSPageSize: true, printBackground: false, displayHeaderFooter: true });
  }
  // As it was before: 14 mm margins on the page, where a browser prints its header and footer.
  await page.goto(`${PAPER}&sheet=table-plan`);
  await expect(page.getByTestId("guest-paper-sheet")).toBeVisible();
  await page.addStyleTag({ content: "@media print { @page { margin: 14mm !important; } }" });
  await page.pdf({ path: `${OUT}/before-table-plan.pdf`, format: "A4", preferCSSPageSize: true, printBackground: false, displayHeaderFooter: true });
});
