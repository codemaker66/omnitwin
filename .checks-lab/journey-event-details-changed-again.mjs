// Event details when a save over a collision meets a further change, as venue staff see it, and three notices that had no
// photograph yet: a value now empty, the person's own emptied, and a value this page cannot show. At a 1366 laptop's
// window, on phones of 390 and 320, and on a phone on its side. Nothing fails a frame here: what is in view is written
// down beside it, so that a frame is taken whichever way the screen turns out.
import { photograph, roundsOfTen, PLAN } from "./frames-lib.mjs";
const { DEVICES } = await import("./planner-lib.mjs");

DEVICES["phone-on-its-side"] = { ...DEVICES.phone, viewport: { width: 844, height: 390 } };
DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 } };
const SIZES = [["desk", { viewport: [1366, 641] }], ["phone-390", { device: "phone-390" }], ["phone-320", { device: "phone-320" }], ["phone-on-its-side", { device: "phone-on-its-side" }]];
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
// What the layout holds by the time the person's own answer arrives: both values changed once more.
const NEWER_WORDS = "NEWER: board now at 19:10 by the front door. Side door stays locked.";
const NEWER_DOORS = { at: "doorSchedule.entries", stored: [
  { label: "Side door", events: [{ at: "2026-12-12T16:15:00.000Z", kind: "open", note: "NEWER time" }] },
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
      const save = async () => {
        await footer.getByRole("button", { name: "Save", exact: true }).click();
        await mine.waitFor({ state: "visible", timeout: 20000 });
      };
      const take = async (state, more = {}) => {
        // Let the footer settle: what it measures after a change is drawn a frame later.
        await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => { requestAnimationFrame(() => { done(); }); }); }));
        await page.waitForTimeout(300);
        const facts = await page.evaluate(() => {
          const dialog = document.querySelector("[role=dialog][aria-label='Event details']");
          const footer = dialog.firstElementChild.querySelector("footer");
          const at = document.activeElement;
          const view = footer.getBoundingClientRect();
          const top = Math.max(view.top, 0) - 1;
          const bottom = Math.min(view.bottom, innerHeight) + 1;
          const inView = (rect) => rect.height > 0 && rect.top >= top && rect.bottom <= bottom;
          const firstLine = (node) => { const range = document.createRange(); range.selectNodeContents(node); return [...range.getClientRects()][0] ?? node.getBoundingClientRect(); };
          const notice = [...footer.querySelectorAll("[role=group]")].find((one) => one.offsetParent !== null) ?? null;
          const sentence = notice?.querySelector("p") ?? null;
          const rows = notice === null ? [] : [...notice.querySelectorAll("dt")].map((dt) => {
            const saved = dt.nextElementSibling?.querySelector("[data-says=saved] > span:last-child") ?? null;
            const note = dt.nextElementSibling?.querySelector("[data-says=note]") ?? null;
            return {
              title: dt.innerText, saved: saved?.innerText.slice(0, 48) ?? null, note: note?.innerText ?? null,
              titleSeen: inView(dt.getBoundingClientRect()), savedLineSeen: saved !== null && inView(firstLine(saved)),
            };
          });
          const answers = [...footer.querySelectorAll("button")].filter((one) => /^(Replace|Use|Reload|Saving)/u.test(one.innerText) && one.offsetParent !== null)
            .map((one) => ({ name: one.innerText.replace(/\s+/gu, " "), seen: inView(one.getBoundingClientRect()), height: Math.round(one.getBoundingClientRect().height) }));
          const cue = [...footer.querySelectorAll("div")].find((one) => one.innerText === "More below" && one.offsetParent !== null) ?? null;
          return {
            window: [innerWidth, innerHeight], footerScroll: [Math.round(footer.scrollTop), footer.clientHeight, footer.scrollHeight],
            sentence: sentence === null ? null : { words: sentence.innerText.slice(0, 60), seen: inView(sentence.getBoundingClientRect()) },
            rows, answers, cue: cue !== null,
            keyboard: at === null ? null : `${at.tagName.toLowerCase()} ${at.getAttribute("role") ?? ""} ${(at.innerText ?? "").slice(0, 30).replace(/\s+/gu, " ")}`,
          };
        });
        // An answer that can be pressed while a saved value it would replace has not been in view since it changed.
        const pressable = facts.answers.filter((one) => one.seen).map((one) => one.name);
        const unseen = facts.rows.filter((row) => !row.savedLineSeen).map((row) => row.title);
        await shot.take(`event-details-${size}-${state}`, { panel: footer, facts: { ...facts, ...more, pressable, unseen } });
        return facts;
      };
      await work({ page, sheet, words, footer, mine, save, take });
    });

    await screen("changed-again", { ...EMPTY, doorSchedule: { entries: entries("Front door", "17:30") } }, told({ at: "specialInstructions", stored: "Board arriving at 18:30, side door." }, DOORS), async ({ sheet, words, footer, mine, save, take }) => {
      await words.fill("Board arriving at 18:45. Piper at 18:40.");
      await sheet.getByPlaceholder(/^Door label/u).fill("Main door");
      await save();
      await take("a1-told");
      // As a person reaches the answers in a short window: the footer scrolled to its foot. In a tall one nothing moves.
      await footer.evaluate((node) => { node.scrollTop = node.scrollHeight; });
      await take("a2-at-the-answers");
      await mine.click();
      await footer.getByText(/changed again in the meantime/u).first().waitFor({ state: "attached", timeout: 20000 });
      const after = await take("a3-changed-again", { newerWordsOnThePage: await footer.getByText(/NEWER: board now at 19:10/u).count() });
      // What a second press would do is not tried: the stand-in has no third answer, and the point is what is in view.
      void after;
    }, { [`PATCH /configurations/${PLAN}`]: told({ at: "specialInstructions", stored: NEWER_WORDS }, NEWER_DOORS) });

    await screen("emptied", { ...EMPTY, accessNotes: "Use the yard gate on Glassford Street." }, told({ at: "specialInstructions", stored: "" }, { at: "accessNotes", stored: "Yard gate is closed for works. Use the front door." }), async ({ sheet, words, save, take }) => {
      await words.fill("Board arriving at 18:45. Piper at 18:40.");
      await sheet.getByRole("textbox").nth(1).fill("");
      await save();
      await take("b1-now-empty-and-yours-empty");
    });

    await screen("not-shown", EMPTY, told({ at: "specialInstructions", stored: "Board arriving at 18:30, side door." }, { at: "runOrder.items", stored: [{ at: "18:30", what: "Doors" }] }), async ({ words, save, take }) => {
      await words.fill("Board arriving at 18:45. Piper at 18:40.");
      await save();
      await take("c1-cannot-be-shown");
    });
  }
});
