// T-881: what happens to words typed in Event details when the sheet is closed?
//   node journey-event-details.mjs --base <address of a dev server> [--device lap-1366|phone|phone-320] [--out <dir>] [--label NAME]
// The real app and its real stores, from a dev server, against a stand-in API held in memory. Event details is for a
// layout saved to an account; the stand-in has no sign-in, so the open plan is marked as one through the app's own
// store. Each way of closing is tried with words typed and not saved, and the sheet is then opened again to see
// whether they are still there. Where the sheet asks, each answer is tried, and the question is measured.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Run, FakeApi } from "./planner-lib.mjs";

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : fallback;
}
const BASE = option("base", "http://127.0.0.1:5199");
const DEVICE = option("device", "lap-1366");
const OUT = option("out", "event-details");
const LABEL = option("label", `t881-${DEVICE}`);
const ID = "qol-event-details";
const WORDS = "Piper arrives at 18:40 by the side door";
mkdirSync(OUT, { recursive: true });

const api = new FakeApi();
const run = await Run.start({
  base: BASE, build: "dev server", chrome: "v1", device: DEVICE, out: OUT, label: LABEL, video: false, api,
  storage: [
    { name: "venviewer.planner.eventKind", value: JSON.stringify({ version: 1, entries: [], quiet: true }) },
    { name: "venviewer.assembly", value: "off" },
  ],
});
const { page } = run;
const result = { label: LABEL, device: DEVICE, failure: null, ways: [], question: null, answers: [], prompts: [] };
page.on("dialog", (dialog) => { result.prompts.push(dialog.type()); void dialog.accept().catch(() => undefined); });
const sheet = page.getByRole("dialog", { name: "Event details" });
const words = sheet.locator("textarea").first();
const question = page.getByRole("alertdialog");
const saved = () => api.layouts.get(ID)?.metadata?.instructions?.specialInstructions ?? null;
const press = (locator) => (run.touch ? locator.tap() : locator.click());

async function openSheet() {
  await press(page.getByRole("button", { name: "Event details", exact: true }).first());
  await words.waitFor({ state: "visible", timeout: 20000 });
  await page.waitForTimeout(300);
}
const WAYS = {
  "Close": () => press(sheet.locator("footer").getByRole("button", { name: "Close", exact: true })),
  "the cross": () => press(sheet.locator("header").getByRole("button", { name: "Close", exact: true })),
  "Escape": () => page.keyboard.press("Escape"),
};
const asked = async () => (await question.count()) > 0 && question.first().isVisible();
const shown = async () => (await sheet.count()) > 0 && sheet.first().isVisible();
/** Whether a part of the page is wholly inside the window, where a person can read it. */
const inTheWindow = (locator) => locator.first().evaluate((node) => {
  const box = node.getBoundingClientRect();
  return box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
});

try {
  api.seed({ id: ID, name: "Event details", objects: [] });
  await page.goto(`${BASE}/plan/${ID}`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.getByTestId(run.touch ? "mobile-planner-topbar" : "cockpit-shell").waitFor({ state: "visible", timeout: 180000 });
  for (let waited = 0; ; waited += 250) {
    const held = await page.evaluate(() => document.querySelector("[data-testid=planner-threshold]") !== null || (document.querySelector("[data-testid=planner-behind-threshold]")?.hasAttribute("inert") ?? false));
    if (!held) break;
    if (waited > 90000) throw new Error("the arrival curtain did not lift within 90 s");
    await page.waitForTimeout(250);
  }
  // The same store the page uses: a dev server hands every import of one file the same module.
  await page.evaluate(async () => { const { useEditorStore } = await import("/src/stores/editor-store.ts"); useEditorStore.setState({ isPublicPreview: false }); });

  // Each way out, with words typed and not saved.
  for (const [name, close] of Object.entries(WAYS)) {
    await openSheet();
    const before = await words.inputValue();
    await words.fill(WORDS);
    await close();
    await page.waitForTimeout(500);
    const row = { way: name, asked: await asked(), sheetStillOpen: await shown() };
    if (row.asked) row.questionInTheWindow = await inTheWindow(question);
    // Typed at the top of the sheet: are the words themselves still in view beside the question?
    if (row.asked) row.wordsInTheWindow = await inTheWindow(words);
    if (row.asked && name === "Escape") {
      await page.screenshot({ path: join(OUT, `${LABEL}-escape.png`) });
    }
    if (row.asked) {
      if (result.question === null) {
        result.question = await question.first().evaluate((node) => {
          const box = node.getBoundingClientRect();
          return {
            words: node.textContent, insideTheWindow: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
            box: { w: Math.round(box.width), h: Math.round(box.height) }, keyboardOn: document.activeElement?.textContent ?? null,
            buttons: [...node.querySelectorAll("button")].map((one) => { const b = one.getBoundingClientRect(); return { name: one.textContent, w: Math.round(b.width), h: Math.round(b.height) }; }),
            overAnotherDialog: node.getAttribute("aria-modal") === "true",
          };
        });
        await page.screenshot({ path: join(OUT, `${LABEL}-question.png`) });
      }
      // Back to the words: by the question's own answer where Close asked it, by Escape for the other two.
      const by = name === "Close" ? "Keep editing" : "Escape";
      if (by === "Escape") await page.keyboard.press("Escape");
      else await press(question.getByRole("button", { name: by }));
      await page.waitForTimeout(300);
      row.afterGoingBack = { by, asked: await asked(), sheetStillOpen: await shown(), words: await words.inputValue(), wordsInTheWindow: await inTheWindow(words), keyboardInTheWords: await words.evaluate((node) => document.activeElement === node) };
      await close();
      await page.waitForTimeout(300);
      await press(question.getByRole("button", { name: "Discard changes" }));
      await page.waitForTimeout(400);
      row.afterDiscard = { sheetStillOpen: await shown(), savedOnTheServer: saved() };
    }
    if (await shown()) throw new Error(`the sheet is still open after ${name}`);
    await openSheet();
    row.wordsWhenOpenedAgain = await words.inputValue();
    row.wordsBefore = before;
    result.ways.push(row);
    await press(sheet.locator("footer").getByRole("button", { name: "Close", exact: true }));
    await page.waitForTimeout(300);
  }

  // Save and close, then the sheet opened again. On the code before the change there is no such answer.
  await openSheet();
  await words.fill(WORDS);
  await WAYS.Escape();
  await page.waitForTimeout(500);
  if (await asked()) {
    const began = Date.now();
    await page.keyboard.press("Enter");
    await sheet.waitFor({ state: "hidden", timeout: 10000 });
    result.answers.push({ answer: "Save and close, by Enter", closedAfterMs: Date.now() - began, savedOnTheServer: saved() });
    await openSheet();
    result.answers.push({ answer: "opened again", words: await words.inputValue() });

    // A save the server refuses: the sheet stays, and says why.
    const patch = async (route) => { if (route.request().method() === "PATCH") { await route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, json: { error: "The server could not save the details.", code: "INTERNAL_ERROR" } }); } else await route.fallback(); };
    await page.route("**/configurations/*", patch);
    await words.fill(`${WORDS}, with a drummer`);
    await WAYS.Close();
    await page.waitForTimeout(300);
    await press(question.getByRole("button", { name: "Save and close" }));
    await sheet.getByRole("alert").waitFor({ state: "visible", timeout: 10000 });
    result.answers.push({ answer: "Save and close, refused by the server", sheetStillOpen: await shown(), asked: await asked(), says: await sheet.getByRole("alert").textContent(), saidInTheWindow: await inTheWindow(sheet.getByRole("alert")), words: await words.inputValue() });
    await page.screenshot({ path: join(OUT, `${LABEL}-refused.png`) });
    await page.unroute("**/configurations/*", patch);

    // A save that takes long: a close waits for it and says so, and pressed again it goes on waiting.
    let release = () => undefined;
    const answered = new Promise((resolve) => { release = resolve; });
    const slow = async (route) => { if (route.request().method() === "PATCH") await answered; await route.fallback(); };
    await page.route("**/configurations/*", slow);
    await press(sheet.locator("footer").getByRole("button", { name: "Save" }));
    await WAYS.Close();
    await page.waitForTimeout(400);
    result.answers.push({ answer: "Close while a save is on its way", sheetStillOpen: await shown(), asked: await asked(), says: await sheet.locator("footer").getByRole("status").textContent() });
    await page.screenshot({ path: join(OUT, `${LABEL}-waiting.png`) });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    result.answers.push({ answer: "Escape pressed as well", sheetStillOpen: await shown() });
    release();
    await sheet.waitFor({ state: "hidden", timeout: 10000 });
    await page.unroute("**/configurations/*", slow);
    result.answers.push({ answer: "that save landed", sheetStillOpen: await shown(), savedOnTheServer: saved() });
    await openSheet();
    await words.fill(WORDS);

    // A window as short as a laptop's at 200% zoom: the answer that has the keyboard must still be in view.
    const size = page.viewportSize();
    if (!run.touch) {
      await page.setViewportSize({ width: Math.round(size.width / 2), height: Math.round(size.height / 2) });
      await page.waitForTimeout(500);
      await WAYS.Escape();
      await page.waitForTimeout(400);
      const first = question.getByRole("button", { name: "Save and close" });
      result.answers.push({ answer: "asked in a window half as tall and wide", asked: await asked(), firstAnswerInTheWindow: (await asked()) && await inTheWindow(first), keyboardOnIt: (await asked()) && await first.evaluate((node) => document.activeElement === node) });
      await page.screenshot({ path: join(OUT, `${LABEL}-short.png`) });
      await page.keyboard.press("Escape");
      await page.setViewportSize(size);
      await page.waitForTimeout(400);
    }

    // The browser's own question when the page itself goes.
    await page.evaluate(() => { window.__left = false; });
    await page.reload({ waitUntil: "domcontentloaded", timeout: 180000 });
    result.answers.push({ answer: "a reload with words not saved", browserAsked: result.prompts.includes("beforeunload") });
  }
} catch (error) {
  result.failure = String(error?.stack ?? error).slice(0, 1200);
  await page.screenshot({ path: join(OUT, `${LABEL}-failure.png`) }).catch(() => undefined);
}
result.unknown = api.unknown;
result.pageErrors = run.pageErrors;
writeFileSync(join(OUT, `${LABEL}-result.json`), `${JSON.stringify(result, null, 1)}\n`);
console.log(JSON.stringify(result, null, 1).slice(0, 6000));
console.log(result.failure === null ? "RUN complete" : `RUN FAILED: ${result.failure.slice(0, 400)}`);
await run.finish({ t881: result }).catch(() => undefined);
process.exit(result.failure === null ? 0 : 1);
