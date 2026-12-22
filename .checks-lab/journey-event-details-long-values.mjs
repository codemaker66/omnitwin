// Event details when a save meets a change made after the sheet was opened, and the values are long: at a 1366 laptop's
// window, on phones of 390 and 320, and on a phone on its side.
// - Both people added a line at the end of the same instructions, and a colleague's is an allergy.
// - The person removed the Dietary section, and a colleague added an allergy note to it.
// - Both changed the first line of long instructions: the rest is the same in both, and is offered with "Show all".
// In each, the rule is the person's: every line of a saved value that is not in their own words is in view, or passed on
// the way down to the answers, before "Replace with mine" is reached. Read from the lines' own boxes on the page, a step
// of the footer's scroll at a time. Rules fail a frame on the head only; on the code before, the same facts are kept.
import { photograph, roundsOfTen, PLAN } from "./frames-lib.mjs";
const { DEVICES } = await import("./planner-lib.mjs");

DEVICES["phone-on-its-side"] = { ...DEVICES.phone, viewport: { width: 844, height: 390 } };
DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 } };
const SIZES = [["desk", { viewport: [1366, 641] }], ["phone-390", { device: "phone-390" }], ["phone-320", { device: "phone-320" }], ["phone-on-its-side", { device: "phone-on-its-side" }]];
const HEAD = process.argv.includes("after");
const EMPTY = { specialInstructions: "Board arriving at 18:45.", dayOfContact: null, phaseDeadlines: [], accessNotes: "", accessibility: null, dietary: null, doorSchedule: null };
const SHARED = [
  "Coats go to the Saloon, which stays locked until 18:15.",
  "The piper plays from the first landing as they come up.",
  "No candles on the stage side because of the drapes.",
  "Fire exit by the fireplace stays clear all night.",
];
const ALLERGY = "Table 4: severe peanut allergy, carries adrenaline.";
const THEIRS_AT_THE_END = [...SHARED, ALLERGY].join("\n");
const MINE_AT_THE_END = [...SHARED, "Band loads in from 16:00 by the south door."].join("\n");
const THEIRS_AT_THE_START = ["Board arriving at 18:30 by the side door.", ...SHARED].join("\n");
const MINE_AT_THE_START = ["Board arriving at 18:45. Piper at 18:40.", ...SHARED].join("\n");
const COUNTS = { vegetarian: 12, vegan: 3, glutenFree: 4, nutFree: 0, halal: 6, kosher: 0, otherAllergies: "" };
const told = (...collisions) => ({ status: 409, times: 1, json: {
  error: "These event details were changed elsewhere after they were opened, in a part this save changes too. Nothing was saved.",
  code: "INSTRUCTIONS_CHANGED", details: { sections: [...new Set(collisions.map(({ at }) => at.split(".")[0]))], collisions },
} });

/** What shows, measured in the page: the notice's sentence, each line of each value by its own box, both answers. */
const MEASURE = () => {
  const dialog = document.querySelector("[role=dialog][aria-label='Event details']");
  const footer = dialog.firstElementChild.querySelector("footer");
  const view = footer.getBoundingClientRect();
  const top = Math.max(view.top, 0) - 1;
  const bottom = Math.min(view.bottom, innerHeight) + 1;
  const inView = (rect) => rect.height > 0 && rect.top >= top && rect.bottom <= bottom;
  const notice = [...footer.querySelectorAll("[role=group]")].find((one) => one.offsetParent !== null) ?? null;
  const linesOf = (row, says) => {
    const node = row.querySelector(`[data-says=${says}] > span:last-child`)?.firstChild ?? null;
    if (node === null) return [];
    let from = 0;
    return node.data.split("\n").map((words) => {
      const range = document.createRange();
      range.setStart(node, from);
      range.setEnd(node, from + words.length);
      from += words.length + 1;
      const rects = [...range.getClientRects()];
      return { words, seen: rects.length > 0 && rects.every(inView), above: rects.length > 0 && rects.every((rect) => rect.bottom <= top + 1) };
    });
  };
  const rows = notice === null ? [] : [...notice.querySelectorAll("dt")].map((dt) => ({
    title: dt.innerText, saved: linesOf(dt.nextElementSibling, "saved"), yours: linesOf(dt.nextElementSibling, "yours"),
    note: dt.nextElementSibling.querySelector("[data-says=note]")?.innerText ?? null,
  }));
  const buttons = [...footer.querySelectorAll("button")].filter((one) => one.offsetParent !== null).map((one) => ({
    name: one.innerText.replace(/\s+/gu, " "), height: Math.round(one.getBoundingClientRect().height), seen: inView(one.getBoundingClientRect()), held: one.getAttribute("aria-disabled") === "true",
  }));
  const sentence = notice?.querySelector("p") ?? null;
  const cue = [...footer.querySelectorAll("div")].some((one) => one.innerText === "More below" && one.offsetParent !== null);
  const at = document.activeElement;
  return {
    window: [innerWidth, innerHeight], footerScroll: [Math.round(footer.scrollTop), footer.clientHeight, footer.scrollHeight],
    atTheFoot: footer.scrollTop + footer.clientHeight >= footer.scrollHeight - 2, cue,
    sentenceSeen: sentence !== null && inView(sentence.getBoundingClientRect()), keyboardOnNotice: notice !== null && at === notice, rows, buttons,
  };
};
const settle = (page) => page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => { requestAnimationFrame(() => { done(); }); }); }));

await photograph(async (session) => {
  for (const [size, window] of SIZES) {
    const screen = (name, instructions, refusal, work) => session.open({
      name: `event-details-${size}-${name}`, as: "staff", ...window, objects: roundsOfTen(2, PLAN),
      plan: { metadata: { instructions, eventKind: "wedding" } }, answers: { "PATCH /configurations/*": refusal },
    }, async (shot) => {
      const { page } = shot;
      await page.getByRole("button", { name: "Event details", exact: true }).click();
      const sheet = page.getByRole("dialog", { name: "Event details" });
      const words = sheet.getByRole("textbox").first();
      await words.waitFor({ state: "visible", timeout: 20000 });
      const footer = sheet.locator("footer");
      const mine = footer.getByRole("button", { name: /^Replace with mine/u });
      const measure = async () => { await settle(page); await page.waitForTimeout(200); return page.evaluate(MEASURE); };
      const take = async (state, facts, wrong) => {
        if (wrong.length > 0 && HEAD) throw new Error(`${state}: ${wrong.join("; ")}: ${JSON.stringify(facts)}`);
        await shot.take(`event-details-${size}-${state}`, { panel: footer, facts: { ...facts, wrong } });
      };
      /** Saves, is refused, and goes down to the answers as a person scrolls; every line that must have been readable by then is given. */
      const refuseAndWalk = async (state, mustRead) => {
        await footer.getByRole("button", { name: "Save", exact: true }).click();
        await mine.waitFor({ state: "visible", timeout: 20000 });
        const first = await measure();
        await take(`${state}-told`, first, [
          ...(first.sentenceSeen ? [] : ["the notice's sentence is not in view"]),
          ...(first.keyboardOnNotice ? [] : ["the keyboard is not on the notice"]),
          ...first.rows.flatMap((row) => row.saved.filter((line) => line.above).map((line) => `"${line.words}" is above what shows`)),
          ...(first.atTheFoot || first.cue ? [] : ["more below and nothing says so"]),
        ]);
        const read = new Set();
        const readBeforeReplace = new Set();
        let replaceReached = false;
        let facts = first;
        for (let step = 0; step < 30; step += 1) {
          for (const row of facts.rows) for (const line of [...row.saved, ...row.yours]) if (line.seen) read.add(line.words);
          if (!replaceReached) {
            for (const line of read) readBeforeReplace.add(line);
            replaceReached = facts.buttons.some((one) => one.name.startsWith("Replace with mine") && one.seen);
          }
          if (facts.atTheFoot) break;
          await page.evaluate(() => { const bar = document.querySelector("[role=dialog][aria-label='Event details'] footer"); bar.scrollTop += Math.round(bar.clientHeight * 0.4); });
          facts = await measure();
        }
        const missed = mustRead.filter((line) => !readBeforeReplace.has(line));
        await take(`${state}-at-the-answers`, { ...facts, missed }, [
          ...missed.map((line) => `"${line}" was never in view before "Replace with mine"`),
          ...facts.buttons.filter((one) => /^(Replace|Use)/u.test(one.name) && (!one.seen || one.height < 44)).map((one) => `"${one.name}" is not in view at the foot, or is small`),
        ]);
        return facts;
      };
      await work({ page, sheet, words, footer, take, measure, refuseAndWalk });
    });

    await screen("added-at-the-end", { ...EMPTY, specialInstructions: SHARED.join("\n") }, told({ at: "specialInstructions", stored: THEIRS_AT_THE_END }), async ({ words, refuseAndWalk }) => {
      await words.fill(MINE_AT_THE_END);
      const facts = await refuseAndWalk("l1-added-at-the-end", [...THEIRS_AT_THE_END.split("\n"), ...MINE_AT_THE_END.split("\n")]);
      if (HEAD && facts.buttons.some((one) => one.name.startsWith("Show all"))) throw new Error("something is still left out");
    });

    await screen("removed-section", { ...EMPTY, dietary: COUNTS }, told({ at: "dietary", stored: { ...COUNTS, otherAllergies: ALLERGY } }), async ({ sheet, refuseAndWalk }) => {
      await sheet.getByRole("button", { name: "Remove dietary block" }).click();
      await refuseAndWalk("l2-removed-section", ["Vegetarian: 12", "Vegan: 3", "Gluten-free: 4", "Halal: 6", `Other allergies / notes: ${ALLERGY}`]);
    });

    await screen("same-after-the-start", { ...EMPTY, specialInstructions: ["Board arriving.", ...SHARED].join("\n") }, told({ at: "specialInstructions", stored: THEIRS_AT_THE_START }), async ({ footer, words, take, measure, refuseAndWalk }) => {
      await words.fill(MINE_AT_THE_START);
      const facts = await refuseAndWalk("l3-same-after-the-start", [THEIRS_AT_THE_START.split("\n")[0], MINE_AT_THE_START.split("\n")[0]]);
      if (!facts.buttons.some((one) => one.name.startsWith("Show all"))) throw new Error("the rest is the same in both, and nothing offers it");
      await footer.getByRole("button", { name: /^Show all/u }).click();
      const whole = await measure();
      const lines = whole.rows.flatMap((row) => row.saved.map((line) => line.words));
      await take("l4-shown-whole", whole, JSON.stringify(lines) === JSON.stringify(THEIRS_AT_THE_START.split("\n")) ? [] : ["the saved value is not shown whole"]);
    });
  }
});
