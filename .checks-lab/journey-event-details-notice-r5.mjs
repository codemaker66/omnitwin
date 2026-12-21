// Event details when a save meets a change made after the sheet was opened, as venue staff see it: one field, two fields
// with one of them a list, long text, the closing question, and an answer refused or left without an answer, at a 1366
// laptop's window, on phones of 390 and 320, and on a phone on its side. Taken on the code as reviewed too.
// In every frame with the notice, each field it asks about shows its title and the first line of what is saved, inside
// the window and the footer, and "More below" shows while the footer has more below what shows.
import { photograph, roundsOfTen, PLAN } from "./frames-lib.mjs";
const { DEVICES } = await import("./planner-lib.mjs");

DEVICES["phone-on-its-side"] = { ...DEVICES.phone, viewport: { width: 844, height: 390 } };
DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 } };
const SIZES = [["desk", { viewport: [1366, 641] }], ["phone-390", { device: "phone-390" }], ["phone-320", { device: "phone-320" }], ["phone-on-its-side", { device: "phone-on-its-side" }]];
const LONG = [
  "Board arriving at 18:30 by the side door on Garthamlock Street, not the front. Coats go to the Saloon, which stays locked until Rab opens it at 18:15.",
  "The piper plays from the first landing as they come up and stops when the Deacon reaches the top step. Top table is served first; table 3 has the bride's grandmother, who needs the chair with arms from the Reception Room.",
  "No candles on the stage side because of the drapes. The band load in through the service lift after the starter plates are cleared, and the lift must be back on the ground floor by 21:00 for the caterers.",
  "Fire exit by the fireplace stays clear all night.",
].join("\n");
const entries = (label, hour) => [{ label, events: [{ at: `2026-12-12T${hour}:00.000Z`, kind: "open", note: "" }] }];
const EMPTY = { specialInstructions: "Board arriving at 18:45.", dayOfContact: null, phaseDeadlines: [], accessNotes: "", accessibility: null, dietary: null, doorSchedule: null };
const told = (...collisions) => ({ status: 409, times: 1, json: {
  error: "These event details were changed elsewhere after they were opened, in a part this save changes too. Nothing was saved.",
  code: "INSTRUCTIONS_CHANGED", details: { sections: [...new Set(collisions.map(({ at }) => at.split(".")[0]))], collisions },
} });
const DOORS = { at: "doorSchedule.entries", stored: [
  { label: "Side door", events: [{ at: "2026-12-12T17:00:00.000Z", kind: "open", note: "after VIP arrival" }, { at: "2026-12-12T23:30:00.000Z", kind: "lock", note: "" }] },
  { label: "Front door", events: [{ at: "2026-12-12T18:00:00.000Z", kind: "open", note: "" }] },
] };

await photograph(async (session) => {
  for (const [size, window] of SIZES) {
    const screen = (name, instructions, refusal, work, more = {}) => session.open({
      name: `event-details-${size}-${name}`, as: "staff", ...window, objects: roundsOfTen(2, PLAN),
      plan: { metadata: { instructions, eventKind: "wedding" } }, answers: { "PATCH /configurations/*": refusal, ...more },
    }, async (shot) => {
      const { page } = shot;
      await page.getByRole("button", { name: "Event details", exact: true }).click();
      const sheet = page.getByRole("dialog", { name: "Event details" });
      const words = sheet.getByRole("textbox").first();
      await words.waitFor({ state: "visible", timeout: 20000 });
      const footer = sheet.locator("footer");
      const mine = footer.getByRole("button", { name: /^Replace with mine$/u });
      const theirs = footer.getByRole("button", { name: /^Use what is saved$/u });
      const save = async () => {
        await footer.getByRole("button", { name: "Save", exact: true }).click();
        await mine.waitFor({ state: "visible", timeout: 20000 });
      };
      const take = async (state, more = {}) => {
        // Let the footer settle: what it measures after a change is drawn a frame later.
        await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => { requestAnimationFrame(() => { done(); }); }); }));
        await page.waitForTimeout(200);
        const facts = await page.evaluate(() => {
          const box = (node) => { const b = node.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; };
          const dialog = document.querySelector("[role=dialog][aria-label='Event details']");
          const card = dialog.firstElementChild;
          const footer = card.querySelector("footer");
          const at = document.activeElement;
          const view = footer.getBoundingClientRect();
          const top = Math.max(view.top, 0) - 1;
          const bottom = Math.min(view.bottom, innerHeight) + 1;
          const inView = (rect) => rect.height > 0 && rect.top >= top && rect.bottom <= bottom;
          const firstLine = (node) => { const range = document.createRange(); range.selectNodeContents(node); return [...range.getClientRects()][0] ?? node.getBoundingClientRect(); };
          const notice = [...footer.querySelectorAll("[role=group]")].find((one) => one.offsetParent !== null) ?? null;
          const rows = notice === null ? [] : [...notice.querySelectorAll("dt")].map((dt) => {
            const saved = dt.nextElementSibling?.querySelector("[data-says=saved] > span:last-child") ?? null;
            const yours = dt.nextElementSibling?.querySelector("[data-says=yours] > span:last-child") ?? null;
            // Scrolled past, above what shows, on the way down to the answers.
            const passed = saved !== null && firstLine(saved).top < top;
            return { title: dt.innerText, titleSeen: inView(dt.getBoundingClientRect()), lineSeen: saved !== null && inView(firstLine(saved)), passed, yours: yours?.innerText.slice(0, 40) ?? null };
          });
          const cue = [...footer.querySelectorAll("div")].find((one) => one.innerText === "More below" && one.offsetParent !== null) ?? null;
          const answers = [...footer.querySelectorAll("button")].filter((one) => /^(Replace|Use|Reload)/u.test(one.innerText) && one.offsetParent !== null);
          const failure = [...footer.querySelectorAll("[role=alert]")].find((one) => one.offsetParent !== null) ?? null;
          const lastValue = notice === null ? null : [...notice.querySelectorAll("dd")].pop() ?? null;
          return {
            window: [innerWidth, innerHeight], sheet: box(card), form: box(card.children[1]), footerBox: box(footer),
            footerScroll: [Math.round(footer.scrollTop), footer.clientHeight, footer.scrollHeight], overlayScrolls: dialog.scrollHeight - dialog.clientHeight,
            buttons: Object.fromEntries([...dialog.querySelectorAll("footer button")].filter((one) => one.offsetParent !== null).map((one) => [one.innerText.replace(/\s+/gu, " "), box(one)])),
            rows, cue: cue !== null, failureSeen: failure === null ? null : inView(failure.getBoundingClientRect()) && failure.getBoundingClientRect().bottom <= (cue === null ? Infinity : cue.getBoundingClientRect().top + 1), moreBelow: footer.scrollHeight - footer.clientHeight - footer.scrollTop > 2,
            answersAfterValues: lastValue === null || answers.every((one) => one.getBoundingClientRect().top >= lastValue.getBoundingClientRect().bottom),
            keyboard: at === null ? null : `${at.tagName.toLowerCase()} ${at.getAttribute("role") ?? ""} ${(at.innerText ?? "").slice(0, 40).replace(/\s+/gu, " ")}`,
            said: dialog.querySelector("footer [role=status]").textContent,
          };
        });
        // Nobody is offered to replace what the notice does not show: each field's title and first saved line are in view,
        // what is cut off below is said, and the answers come after the values.
        // On the code as reviewed these are what the review found: written down beside its frame, which is still taken.
        const wrong = [];
        for (const row of facts.rows) if ((!row.titleSeen || !row.lineSeen) && !row.passed) wrong.push(`"${row.title}" is not in view`);
        if (facts.failureSeen === false) wrong.push("the failure is not in view");
        if (facts.rows.length > 0 && facts.moreBelow && !facts.cue) wrong.push("more below and nothing says so");
        if (!facts.answersAfterValues) wrong.push("an answer stands above the values");
        if (wrong.length > 0 && process.argv.includes("after")) throw new Error(`${state}: ${wrong.join("; ")}: ${JSON.stringify(facts)}`);
        await shot.take(`event-details-${size}-${state}`, { panel: footer, facts: { ...facts, ...more, wrong } });
      };
      await work({ page, sheet, words, footer, mine, theirs, save, take });
    });

    await screen("one-field", EMPTY, told({ at: "specialInstructions", stored: "Board arriving at 18:30, side door." }), async ({ page, sheet, words, footer, mine, theirs, save, take }) => {
      await words.fill("Board arriving at 18:45. Piper at 18:40.");
      await sheet.getByRole("textbox").nth(1).fill("Caterers use the service lift.");
      await save();
      await take("1-one-field", { tree: await footer.ariaSnapshot() });
      const fresh = true;
      if (fresh) {
        const stops = [];
        for (let n = 0; n < 4; n += 1) { await page.keyboard.press("Tab"); stops.push(await page.evaluate(() => (document.activeElement.innerText ?? "").slice(0, 30).replace(/\s+/gu, " "))); }
        await mine.focus();
        await page.keyboard.press("Tab");
        await take("1b-keyboard-on-an-answer", { stops });
      }
      await footer.getByRole("button", { name: "Close", exact: true }).click();
      await footer.getByRole("alertdialog").waitFor({ state: "visible" });
      await take("3-closing", { tree: await footer.ariaSnapshot() });
      await footer.getByRole("button", { name: "Keep editing" }).click();
      if (!fresh) return;
      await take("3b-back-from-closing");
      await theirs.click();
      await take("5-using-what-is-saved", { typed: [await words.inputValue(), await sheet.getByRole("textbox").nth(1).inputValue()] });
    });

    await screen("two-fields", { ...EMPTY, doorSchedule: { entries: entries("Front door", "17:30") } }, told({ at: "specialInstructions", stored: "Board arriving at 18:30, side door." }, DOORS), async ({ sheet, words, footer, mine, save, take }) => {
      await words.fill("Board arriving at 18:45. Piper at 18:40.");
      await sheet.getByPlaceholder(/^Door label/u).fill("Main door");
      await save();
      await take("2-two-fields-one-a-list");
      if (process.argv.includes("after")) {
        await sheet.getByRole("button", { name: "+ Add day-of contact" }).click();
        await take("6-contact-without-a-name", { mineHeld: await mine.getAttribute("aria-disabled") });
        await sheet.getByLabel(/^Name/u).fill("Sarah Reid");
        await mine.click();
        await footer.getByRole("alert").waitFor({ state: "visible", timeout: 20000 });
        await take("6b-replacing-refused");
        await mine.click();
        await footer.getByRole("button", { name: "Save", exact: true }).waitFor({ state: "visible", timeout: 20000 });
        await take("6c-replacing-had-no-answer");
        await footer.getByRole("button", { name: "Save", exact: true }).click();
        await footer.getByText(/^Saved at /u).waitFor({ state: "visible", timeout: 20000 });
        await take("7-saved-after-no-answer");
      }
    }, process.argv.includes("after") ? {
      [`PATCH /configurations/${PLAN}`]: { status: 422, times: 1, json: { error: "These details could not be read. Nothing was saved.", code: "VALIDATION_ERROR" } },
      [`PATCH /configurations/${PLAN.slice(0, 8)}*`]: { status: 503, times: 1, json: { error: "The server is busy. Please try again.", code: "UNAVAILABLE" } },
    } : {});

    await screen("long-text", EMPTY, told({ at: "specialInstructions", stored: LONG }), async ({ words, footer, save, take }) => {
      await words.fill("Board arriving at 18:45. Piper at 18:40.");
      await save();
      await take("4-long-text");
      const all = footer.getByRole("button", { name: /^Show all/u });
      if (await all.count() === 0) return;
      await all.click();
      await take("4b-long-text-shown-whole");
    });
  }
});
