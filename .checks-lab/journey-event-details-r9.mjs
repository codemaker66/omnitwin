// Event details, as venue staff see it, where the last round left it short. At a 1366 laptop's window, on phones of 390
// and 320, and on a phone on its side:
// - "Replace with mine" meeting a further change. After each refusal the notice's sentence is in view, and no saved value
//   is above what shows: each is in view, or passed on the way down to the answers, which is walked step by step.
// Desk and the 320 phone:
// - Save pressed from the keyboard while the answer is slow: the keyboard stays on Save as it works, and after.
// - A refusal said in the sheet's own words, from the route's own answer: an email the API cannot take.
// - A saved value this page cannot show: "Replace with mine" is held, and says why.
// The notice's sentence and both answers are measured against the window in every state. Rules fail a frame on the
// head only; on the commit before it the same facts are written down beside each frame.
import { photograph, roundsOfTen, PLAN } from "./frames-lib.mjs";
const { DEVICES } = await import("./planner-lib.mjs");

DEVICES["phone-on-its-side"] = { ...DEVICES.phone, viewport: { width: 844, height: 390 } };
DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 } };
const SIZES = [["desk", { viewport: [1366, 641] }], ["phone-390", { device: "phone-390" }], ["phone-320", { device: "phone-320" }], ["phone-on-its-side", { device: "phone-on-its-side" }]];
const HEAD = process.argv.includes("after");
const entries = (label, hour) => [{ label, events: [{ at: `2026-12-12T${hour}:00.000Z`, kind: "open", note: "" }] }];
const EMPTY = { specialInstructions: "Board arriving at 18:45.", dayOfContact: null, phaseDeadlines: [], accessNotes: "", accessibility: null, dietary: null, doorSchedule: null };
// The route's own answers (PATCH /configurations/:id), word for word.
const told = (...collisions) => ({ status: 409, times: 1, json: {
  error: "These event details were changed elsewhere after they were opened, in a part this save changes too. Nothing was saved.",
  code: "INSTRUCTIONS_CHANGED", details: { sections: [...new Set(collisions.map(({ at }) => at.split(".")[0]))], collisions },
} });
const TOO_LATE = { error: "The server was too slow to save these event details, so nothing was saved. Save again.", code: "INSTRUCTIONS_SAVE_TOO_LATE" };
// What the route answers a body whose email its schema does not take: Zod's own issue, under the body's own path.
const EMAIL_REFUSED = { error: "Validation failed", code: "VALIDATION_ERROR", details: [
  { origin: "string", code: "invalid_format", format: "email", pattern: "^(?!\\.)(?!.*\\.\\.)([A-Za-z0-9_'+\\-\\.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\\-]*\\.)+[A-Za-z]{2,}$", path: ["metadata", "instructions", "dayOfContact", "email"], message: "Invalid email address" },
] };
const DOORS = { at: "doorSchedule.entries", stored: [
  { label: "Side door", events: [{ at: "2026-12-12T17:00:00.000Z", kind: "open", note: "after VIP arrival" }, { at: "2026-12-12T23:30:00.000Z", kind: "lock", note: "" }] },
  { label: "Front door", events: [{ at: "2026-12-12T18:00:00.000Z", kind: "open", note: "" }] },
] };
const NEWER_WORDS = "NEWER: board now at 19:10 by the front door. Side door stays locked.";
const NEWER_DOORS = { at: "doorSchedule.entries", stored: [
  { label: "Side door", events: [{ at: "2026-12-12T16:15:00.000Z", kind: "open", note: "NEWER time" }] },
  { label: "Front door", events: [{ at: "2026-12-12T18:00:00.000Z", kind: "open", note: "" }] },
] };

/** What shows, measured in the page: the notice's sentence, each value's title and first saved line, both answers, the keyboard. */
const MEASURE = () => {
  const dialog = document.querySelector("[role=dialog][aria-label='Event details']");
  const footer = dialog.firstElementChild.querySelector("footer");
  const at = document.activeElement;
  const view = footer.getBoundingClientRect();
  const top = Math.max(view.top, 0) - 1;
  const bottom = Math.min(view.bottom, innerHeight) + 1;
  const inView = (rect) => rect.height > 0 && rect.top >= top && rect.bottom <= bottom;
  const inWindow = (rect) => rect.height > 0 && rect.top >= -1 && rect.bottom <= innerHeight + 1;
  const box = (rect) => ({ top: Math.round(rect.top), bottom: Math.round(rect.bottom), inWindow: inWindow(rect), inFooter: inView(rect) });
  const firstLine = (node) => { const range = document.createRange(); range.selectNodeContents(node); return [...range.getClientRects()][0] ?? node.getBoundingClientRect(); };
  const notice = [...footer.querySelectorAll("[role=group]")].find((one) => one.offsetParent !== null) ?? null;
  const sentence = notice?.querySelector("p") ?? null;
  const rows = notice === null ? [] : [...notice.querySelectorAll("dt")].map((dt) => {
    const saved = dt.nextElementSibling?.querySelector("[data-says=saved] > span:last-child") ?? null;
    const line = saved === null ? dt.getBoundingClientRect() : firstLine(saved);
    return {
      title: dt.innerText, saved: saved?.innerText.slice(0, 48) ?? null,
      seen: inView(dt.getBoundingClientRect()) && saved !== null && inView(line), above: line.bottom <= top + 1,
    };
  });
  const answers = [...footer.querySelectorAll("button")].filter((one) => /^(Replace|Use|Reload|Saving)/u.test(one.innerText) && one.offsetParent !== null)
    .map((one) => ({ name: one.innerText.replace(/\s+/gu, " "), held: one.getAttribute("aria-disabled") === "true", height: Math.round(one.getBoundingClientRect().height), ...box(one.getBoundingClientRect()) }));
  const save = [...footer.querySelectorAll("button")].find((one) => /^(Save|Saving)/u.test(one.innerText) && one.offsetParent !== null) ?? null;
  const failure = [...footer.querySelectorAll("[role=alert]")].find((one) => one.offsetParent !== null) ?? null;
  const cue = [...footer.querySelectorAll("div")].find((one) => one.innerText === "More below" && one.offsetParent !== null) ?? null;
  return {
    window: [innerWidth, innerHeight], footerScroll: [Math.round(footer.scrollTop), footer.clientHeight, footer.scrollHeight],
    atTheFoot: footer.scrollTop + footer.clientHeight >= footer.scrollHeight - 2,
    sentence: sentence === null ? null : { words: sentence.innerText.slice(0, 60), ...box(sentence.getBoundingClientRect()) },
    rows, answers, cue: cue !== null,
    save: save === null ? null : { name: save.innerText.replace(/\s+/gu, " "), busy: save.getAttribute("aria-busy"), held: save.getAttribute("aria-disabled"), off: save.disabled },
    failure: failure === null ? null : { words: failure.innerText, ...box(failure.getBoundingClientRect()) },
    keyboard: at === null || at === document.body ? "the page" : `${at.tagName.toLowerCase()} ${at.getAttribute("role") ?? ""} ${(at.innerText ?? "").slice(0, 30).replace(/\s+/gu, " ")}`.trim(),
    keyboardOnNotice: notice !== null && at === notice,
    keyboardOnSave: save !== null && at === save,
  };
};

const settle = (page) => page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => { requestAnimationFrame(() => { done(); }); }); }));

await photograph(async (session) => {
  const screen = (size, window, name, instructions, answers, work) => session.open({
    name: `event-details-${size}-${name}`, as: "staff", ...window, objects: roundsOfTen(2, PLAN),
    plan: { metadata: { instructions, eventKind: "wedding" } }, answers,
  }, async (shot) => {
    const { page } = shot;
    await page.getByRole("button", { name: "Event details", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Event details" });
    const words = sheet.getByRole("textbox").first();
    await words.waitFor({ state: "visible", timeout: 20000 });
    const footer = sheet.locator("footer");
    const measure = async () => { await settle(page); await page.waitForTimeout(250); return page.evaluate(MEASURE); };
    const take = async (state, facts, wrong = []) => {
      if (wrong.length > 0 && HEAD) throw new Error(`${state}: ${wrong.join("; ")}: ${JSON.stringify(facts)}`);
      await shot.take(`event-details-${size}-${state}`, { panel: footer, facts: { ...facts, wrong } });
    };
    await work({ page, sheet, words, footer, measure, take });
  });

  // After a refusal: the sentence in view, the keyboard on the notice, no saved value above what shows.
  const toldRules = (facts) => [
    ...(facts.sentence?.inFooter === true && facts.sentence.inWindow ? [] : ["the notice's sentence is not in view"]),
    ...(facts.keyboardOnNotice ? [] : [`the keyboard is on ${facts.keyboard}, not the notice`]),
    ...facts.rows.filter((row) => row.above).map((row) => `"${row.title}" is above what shows`),
    ...(facts.rows.some((row) => !row.seen) && !facts.cue ? ["more below and nothing says so"] : []),
  ];
  // Down to the answers as a person scrolls, a step at a time: every saved value passed on the way, the answers in view at the foot.
  const walkDown = async (page, measure) => {
    const passed = new Set();
    const steps = [];
    for (let step = 0; step < 12; step += 1) {
      const facts = await measure();
      for (const row of facts.rows) if (row.seen) passed.add(row.title);
      steps.push(facts.footerScroll[0]);
      if (facts.atTheFoot) return { passed, steps, facts };
      await page.evaluate(() => { const footer = document.querySelector("[role=dialog][aria-label='Event details'] footer"); footer.scrollTop += Math.round(footer.clientHeight * 0.6); });
    }
    return { passed, steps, facts: await measure() };
  };
  const walkRules = (walk) => [
    ...walk.facts.rows.filter((row) => !walk.passed.has(row.title)).map((row) => `"${row.title}" was never in view on the way down`),
    ...walk.facts.answers.filter((one) => !one.inFooter || !one.inWindow).map((one) => `"${one.name}" is not in view at the foot`),
  ];

  for (const [size, window] of SIZES) {
    await screen(size, window, "changed-again", { ...EMPTY, doorSchedule: { entries: entries("Front door", "17:30") } }, {
      "PATCH /configurations/*": told({ at: "specialInstructions", stored: "Board arriving at 18:30, side door." }, DOORS),
      [`PATCH /configurations/${PLAN}`]: told({ at: "specialInstructions", stored: NEWER_WORDS }, NEWER_DOORS),
    }, async ({ page, sheet, words, footer, measure, take }) => {
      await words.fill("Board arriving at 18:45. Piper at 18:40.");
      await sheet.getByPlaceholder(/^Door label/u).fill("Main door");
      await footer.getByRole("button", { name: "Save", exact: true }).click();
      const mine = footer.getByRole("button", { name: /^Replace with mine/u });
      await mine.waitFor({ state: "visible", timeout: 20000 });
      const first = await measure();
      await take("a1-told", first, toldRules(first));
      const down = await walkDown(page, measure);
      await take("a2-at-the-answers", { ...down.facts, passed: [...down.passed], steps: down.steps }, walkRules(down));
      await mine.click();
      await footer.getByText(/changed again in the meantime/u).first().waitFor({ state: "visible", timeout: 20000 });
      const again = await measure();
      await take("a3-changed-again", { ...again, newerWordsOnThePage: await footer.getByText(/NEWER: board now at 19:10/u).count() },
        [...toldRules(again), ...(again.rows.some((row) => row.saved?.startsWith("NEWER") === true) ? [] : ["the newer saved words are not in the notice"])]);
      const downAgain = await walkDown(page, measure);
      await take("a4-at-the-answers-again", { ...downAgain.facts, passed: [...downAgain.passed], steps: downAgain.steps }, walkRules(downAgain));
    });
  }

  for (const [size, window] of SIZES.filter(([size]) => size === "desk" || size === "phone-320")) {
    // A slow answer that refuses for another reason: the keyboard stays on Save as it works, and after, and the failure is
    // said in the sheet's own words.
    await screen(size, window, "save-slow", EMPTY, {
      "PATCH /configurations/*": { status: 503, times: 1, delayMs: 3000, json: TOO_LATE },
    }, async ({ page, words, footer, measure, take }) => {
      await words.fill("Board arriving at 18:45. Piper at 18:40.");
      await footer.getByRole("button", { name: "Save", exact: true }).focus();
      await page.keyboard.press("Enter");
      const samples = [];
      for (const wait of [300, 700, 1000]) {
        await page.waitForTimeout(wait);
        samples.push(await page.evaluate(() => {
          const at = document.activeElement;
          return at === null || at === document.body ? "the page" : `${at.tagName.toLowerCase()} ${(at.innerText ?? "").replace(/\s+/gu, " ").slice(0, 20)} busy=${at.getAttribute("aria-busy")}`;
        }));
      }
      const working = await measure();
      await take("k1-saving", { ...working, samples }, [
        ...samples.filter((one) => !/^button Saving/u.test(one)).map((one) => `while it works the keyboard is on ${one}`),
        ...(working.save?.busy === "true" && working.save.held === "true" && working.save.off === false ? [] : ["Save does not say it is busy, or is switched off"]),
      ]);
      await footer.getByRole("alert").waitFor({ state: "visible", timeout: 20000 });
      const after = await measure();
      await take("k2-refused", after, [
        ...(after.keyboardOnSave ? [] : [`after the refusal the keyboard is on ${after.keyboard}`]),
        ...(after.failure?.words === TOO_LATE.error && after.failure.inWindow ? [] : ["the failure is not said in view in the sheet's words"]),
      ]);
    });

    await screen(size, window, "email-refused", EMPTY, {
      "PATCH /configurations/*": { status: 400, times: 1, json: EMAIL_REFUSED },
    }, async ({ sheet, words, footer, measure, take }) => {
      await words.fill("Board arriving at 18:45. Piper at 18:40.");
      await sheet.getByRole("button", { name: "+ Add day-of contact" }).click();
      await sheet.getByLabel(/^Name/u).fill("Sarah Reid");
      await sheet.getByLabel("Email").fill("sarah@");
      await footer.getByRole("button", { name: "Save", exact: true }).click();
      await footer.getByRole("alert").waitFor({ state: "visible", timeout: 20000 });
      const facts = await measure();
      const said = "Day-of contact, Email can't be saved as it is, so nothing was saved. Check it, then save again.";
      await take("w1-email-refused", facts, facts.failure?.words === said && facts.failure.inWindow ? [] : [`the failure says "${facts.failure?.words ?? ""}"`]);
    });

    await screen(size, window, "not-shown", EMPTY, {
      "PATCH /configurations/*": told({ at: "specialInstructions", stored: "Board arriving at 18:30, side door." }, { at: "runOrder.items", stored: [{ at: "18:30", what: "Doors" }] }),
    }, async ({ words, footer, measure, take }) => {
      await words.fill("Board arriving at 18:45. Piper at 18:40.");
      await footer.getByRole("button", { name: "Save", exact: true }).click();
      await footer.getByRole("button", { name: /^Replace with mine/u }).waitFor({ state: "visible", timeout: 20000 });
      const facts = await measure();
      const replace = facts.answers.find((one) => one.name.startsWith("Replace with mine"));
      await take("c1-cannot-be-shown", facts, replace?.held === true && replace.name.includes("A saved value can't be shown here, so yours can't replace it.") ? [] : ["Replace with mine can be pressed over a value that is not shown"]);
    });
  }
});
