// T-886: what happens to words typed in Event details when the person leaves the planner by the browser's Back?
//   node journey-event-details-back.mjs --base <address of a dev server> [--device lap-1366|phone|phone-320] [--out <dir>] [--label NAME]
// The real app and its real stores, from a dev server, against a stand-in API held in memory. Event details is for a
// layout saved to an account; the stand-in has no sign-in, so the open plan is marked as one through the app's own
// store. The planner is reached from another page of the site, so that Back has somewhere to go. Words are typed and
// not saved, and Back is pressed: does the planner ask, is the question wholly in the window, and what does each answer
// do to the words and to where the person is? Then the same with nothing typed.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Run, FakeApi } from "./planner-lib.mjs";

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : fallback;
}
const BASE = option("base", "http://127.0.0.1:5199");
const DEVICE = option("device", "lap-1366");
const OUT = option("out", "event-details-back");
const LABEL = option("label", `t886-${DEVICE}`);
const ID = "qol-event-details-back";
const WORDS = "Piper arrives at 18:40 by the side door";
/** A page of the site that is not the planner: where Back goes. */
const BEFORE = "/login";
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
const result = { label: LABEL, device: DEVICE, failure: null, steps: [], prompts: [] };
page.on("dialog", (dialog) => { result.prompts.push(dialog.type()); void dialog.accept().catch(() => undefined); });
const sheet = page.getByRole("dialog", { name: "Event details" });
const words = sheet.locator("textarea").first();
const question = page.getByRole("alertdialog");
const saved = () => api.layouts.get(ID)?.metadata?.instructions?.specialInstructions ?? null;
const press = (locator) => (run.touch ? locator.tap() : locator.click());
const shot = (name) => page.screenshot({ path: join(OUT, `${LABEL}-${name}.png`) }).catch(() => undefined);
const at = () => new URL(page.url()).pathname;
const asked = async () => (await question.count()) > 0 && question.first().isVisible();
/** The question as a person meets it: its words, its buttons, whether it is wholly in the window and has the keyboard. */
const theQuestion = () => question.first().evaluate((node) => {
  const box = node.getBoundingClientRect();
  return {
    words: (node.querySelector("h3")?.textContent ?? "").trim(),
    buttons: [...node.querySelectorAll("button")].map((one) => (one.textContent ?? "").trim()),
    inTheWindow: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
    keyboardOnItsFirstAnswer: document.activeElement === node.querySelector("button"),
  };
});

/** The planner, reached by a move inside the site from another of its pages, with the sheet open and words typed. */
async function plannerWithWordsTyped(typed) {
  await page.goto(`${BASE}${BEFORE}`, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.waitForTimeout(1500);
  // A move inside the site, made by the app's own router as a link makes it: the page is not loaded afresh, so Back
  // is the router's to answer. (A Back to an entry the router did not make is the browser's, and beforeunload's.)
  await page.evaluate(async (to) => { const { router } = await import("/src/router.tsx"); await router.navigate(to); }, `/plan/${ID}`);
  await page.getByTestId(run.touch ? "mobile-planner-topbar" : "cockpit-shell").waitFor({ state: "visible", timeout: 180000 });
  for (let waited = 0; ; waited += 250) {
    const held = await page.evaluate(() => document.querySelector("[data-testid=planner-threshold]") !== null || (document.querySelector("[data-testid=planner-behind-threshold]")?.hasAttribute("inert") ?? false));
    if (!held) break;
    if (waited > 90000) throw new Error("the arrival curtain did not lift within 90 s");
    await page.waitForTimeout(250);
  }
  // The same store the page uses: a dev server hands every import of one file the same module.
  await page.evaluate(async () => { const { useEditorStore } = await import("/src/stores/editor-store.ts"); useEditorStore.setState({ isPublicPreview: false }); });
  await press(page.getByRole("button", { name: "Event details", exact: true }).first());
  await words.waitFor({ state: "visible", timeout: 20000 });
  await page.waitForTimeout(300);
  if (typed !== null) await words.fill(typed);
}

try {
  api.seed({ id: ID, name: "Event details", objects: [] });

  // 1. Back with words typed, then each answer.
  await plannerWithWordsTyped(WORDS);
  await page.goBack({ waitUntil: "commit" }).catch(() => undefined);
  await page.waitForTimeout(900);
  const first = { step: "Back with words typed and not saved", at: at(), asked: await asked(), sheetStillOpen: await sheet.count() > 0 && await sheet.first().isVisible() };
  if (first.asked) first.question = await theQuestion();
  if (first.sheetStillOpen) first.wordsStillThere = await words.inputValue() === WORDS;
  result.steps.push(first);
  await shot("back-asked");

  if (first.asked) {
    await press(question.getByRole("button", { name: "Keep editing", exact: true }));
    await page.waitForTimeout(500);
    result.steps.push({ step: "Keep editing", at: at(), asked: await asked(), wordsStillThere: await words.inputValue() === WORDS, heldByTheServer: saved() });

    await page.goBack({ waitUntil: "commit" }).catch(() => undefined);
    await page.waitForTimeout(900);
    const again = { step: "Back again", at: at(), asked: await asked() };
    result.steps.push(again);
    if (again.asked) {
      await press(question.getByRole("button", { name: "Discard changes", exact: true }));
      await page.waitForTimeout(1200);
      result.steps.push({ step: "Discard changes", at: at(), plannerGone: await page.getByTestId(run.touch ? "mobile-planner-topbar" : "cockpit-shell").count() === 0, heldByTheServer: saved() });
      await shot("back-discarded");
    }

    // 2. Back with words typed, saved on the way out.
    await plannerWithWordsTyped(WORDS);
    await page.goBack({ waitUntil: "commit" }).catch(() => undefined);
    await page.waitForTimeout(900);
    if (await asked()) {
      await press(question.getByRole("button", { name: "Save and leave", exact: true }));
      await page.waitForTimeout(2500);
      result.steps.push({ step: "Save and leave", at: at(), plannerGone: await page.getByTestId(run.touch ? "mobile-planner-topbar" : "cockpit-shell").count() === 0, heldByTheServer: saved() });
      await shot("back-saved");
    } else result.steps.push({ step: "Save and leave", notAsked: true, at: at() });
  } else {
    // Before the change: where is the person, and what became of the words?
    await page.waitForTimeout(800);
    result.steps.push({ step: "after Back, nothing asked", at: at(), plannerGone: await page.getByTestId(run.touch ? "mobile-planner-topbar" : "cockpit-shell").count() === 0, heldByTheServer: saved() });
    await shot("back-gone");
  }

  // 3. Back with nothing typed goes at once.
  await plannerWithWordsTyped(null);
  await page.goBack({ waitUntil: "commit" }).catch(() => undefined);
  await page.waitForTimeout(1200);
  result.steps.push({ step: "Back with nothing typed", at: at(), asked: await asked(), plannerGone: await page.getByTestId(run.touch ? "mobile-planner-topbar" : "cockpit-shell").count() === 0 });
} catch (error) {
  result.failure = String(error?.stack ?? error).slice(0, 900);
  await shot("failure");
}
result.unknown = api.unknown;
result.pageErrors = run.pageErrors;
writeFileSync(join(OUT, `${LABEL}-result.json`), `${JSON.stringify(result, null, 1)}\n`);
await run.finish({ back: result }).catch(() => undefined);
console.log(JSON.stringify(result, null, 1).slice(0, 4000));
process.exit(result.failure === null ? 0 : 1);
