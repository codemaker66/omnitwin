// Event details, each state this change draws, as venue staff and a client see it: at a laptop's 1366 by 768, on phones of
// 390 and 320, and on a phone on its side.
// - A save with no answer, then somebody puts the field back to how the sheet opened it: the question before it is written over.
// - A stored text and a stored email that can't be shown: the rest of the sheet, the two named, and one written over.
// - A deadline by the venue's clock (on a device in New York at 1366, 390 and 320), a new one with no time, and one with a reason only.
// - A text near its limit and past it. The staff's line on how long the allergy note is kept.
// - Sections and a door only added: nothing unsaved. A door with a time and no label.
// - An email address left half typed.
// - A client taking the tick off their remembered note.
// Rules fail a frame on the head only; on the commit before it the same facts are written down beside each frame. The rows of
// deadlines and doors are wider than a phone on that commit too (TOO_WIDE_BEFORE): a frame fails only where they are wider still.
// SHEET_SIZES and SHEET_SCREENS name the windows and the screens to take, all of them without.
import { photograph, roundsOfTen, PLAN, VENUE } from "./frames-lib.mjs";
const { DEVICES } = await import("./planner-lib.mjs");

DEVICES["phone-on-its-side"] = { ...DEVICES.phone, viewport: { width: 844, height: 390 } };
DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 } };
DEVICES["phone-320x568"] = { ...DEVICES.phone, viewport: { width: 320, height: 568 } };
DEVICES["phone-320-new-york"] = { ...DEVICES["phone-320x568"], timezoneId: "America/New_York" };
DEVICES["phone-390-new-york"] = { ...DEVICES["phone-390"], timezoneId: "America/New_York" };
DEVICES["desk-new-york"] = { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false, timezoneId: "America/New_York" };
const WINDOWS = {
  desk: { here: { viewport: [1366, 768] }, abroad: { device: "desk-new-york" } },
  "phone-390": { here: { device: "phone-390" }, abroad: { device: "phone-390-new-york" } },
  "phone-320": { here: { device: "phone-320x568" }, abroad: { device: "phone-320-new-york" } },
  "phone-on-its-side": { here: { device: "phone-on-its-side" } },
};
const sizes = (process.env.SHEET_SIZES ?? Object.keys(WINDOWS).join(",")).split(",");
const screens = process.env.SHEET_SCREENS?.split(",") ?? null;
const HEAD = process.argv.includes("after");
/** How far, in pixels, the rows run past the side of the fields on the commit before: hosted run 51201854298, part 2. */
const TOO_WIDE_BEFORE = { "phone-390": { c: 6 }, "phone-320": { c: 76, e2: 57 } };
const HISTORY = { "GET /configurations/*/review/history": { json: { data: { configurationId: PLAN, entries: [] } } } };

const SHELLFISH = "One guest: shellfish, severe. Two guests: sesame.";
const STORED = {
  specialInstructions: "Board arriving at 18:30, side door.", dayOfContact: { name: "Sarah Reid", role: "Planner", phone: "0141 000 0000", email: "sarah@events.test" }, phaseDeadlines: [],
  accessNotes: "Service entrance at the south door.", accessibility: null, dietary: { vegetarian: 6, vegan: 2, glutenFree: 3, nutFree: 0, halal: 0, kosher: 0, otherAllergies: SHELLFISH }, doorSchedule: null,
};
const MINE = "Board arriving at 18:45, front door. Piper at 18:40.";
const LONG = "Marquee poles by the north door, and the string quartet sets up on the dais before the guests are seated. ".repeat(60);
const REMEMBERED = {
  id: "00000000-0000-4000-8000-00000000c001", venueId: VENUE.id, venueName: "Trades Hall", otherAllergies: SHELLFISH, consentWording: "Remember these for our next event?",
  consentedAt: "2026-10-20T10:00:00.000Z", updatedAt: "2026-10-20T10:00:00.000Z", sourceLayout: null,
};

const settle = (page) => page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => { requestAnimationFrame(() => { done(); }); }); }));

/** What the sheet says now: the notes under and over its fields, the footer's words, Save, and the notice where one stands. */
const READ = (wanted) => {
  const dialog = document.querySelector("[role=dialog][aria-label='Event details']");
  const footer = dialog.querySelector("footer");
  const form = footer.previousElementSibling;
  const view = form.getBoundingClientRect();
  const shown = (node) => { const box = node.getBoundingClientRect(); return box.height > 0 && box.top >= view.top - 1 && box.bottom <= Math.min(view.bottom, innerHeight) + 1; };
  const notes = [...form.querySelectorAll("p")].map((one) => ({ words: one.innerText, seen: shown(one) }));
  const save = [...footer.querySelectorAll("button")].find((one) => /^(Save|Saving)/u.test(one.innerText)) ?? null;
  const notice = [...footer.querySelectorAll("[role=group]")].find((one) => one.offsetParent !== null) ?? null;
  const alert = footer.querySelector("[role=alert]");
  const said = [...footer.querySelectorAll("div")].map((one) => one.childElementCount === 0 ? one.innerText.trim() : "").filter((one) => one !== "");
  return {
    window: [innerWidth, innerHeight], sideways: document.documentElement.scrollWidth - innerWidth, formSideways: form.scrollWidth - form.clientWidth,
    notes: notes.filter((one) => wanted === null || wanted.some((word) => one.words.includes(word))), footer: said,
    save: save === null ? null : { off: save.disabled, height: Math.round(save.getBoundingClientRect().height) },
    alert: alert?.innerText ?? null,
    notice: notice === null ? null : { words: notice.querySelector("p")?.innerText ?? "", values: [...notice.querySelectorAll("[data-says]")].map((one) => `${one.dataset.says}: ${one.innerText.replace(/\s+/gu, " ").slice(0, 90)}`), answers: [...notice.querySelectorAll("button")].map((one) => one.innerText.replace(/\s+/gu, " ")) },
  };
};

await photograph(async (session) => {
  for (const size of sizes) {
    const at = WINDOWS[size];
    const screen = (name, { as = "staff", abroad = false, instructions = STORED, answers = {} }, work) => (screens !== null && !screens.includes(name)) ? Promise.resolve() : session.open({
      name: `event-details-${size}-${name}`, as, ...(abroad && at.abroad !== undefined ? at.abroad : at.here), objects: roundsOfTen(2, PLAN),
      plan: { metadata: { instructions, eventKind: "wedding" } }, answers: { ...HISTORY, ...answers },
    }, async (shot) => {
      const { page } = shot;
      await page.getByRole("button", { name: "Event details", exact: true }).click();
      const sheet = page.getByRole("dialog", { name: "Event details" });
      const words = sheet.getByRole("textbox").first();
      await words.waitFor({ state: "visible", timeout: 20000 });
      const footer = sheet.locator("footer");
      const part = (key) => sheet.locator(`[data-part="${key}"]`);
      /** Brings the element, or else its section, to the middle of what shows of the fields. */
      const show = async (what) => {
        if (await what.count() === 0) return false;
        await what.first().evaluate((node) => {
          const form = node.closest("[role=dialog]").querySelector("footer").previousElementSibling;
          const [a, b] = [node.getBoundingClientRect(), form.getBoundingClientRect()];
          form.scrollTop += a.height > b.height ? a.top - b.top - 12 : a.top + a.height / 2 - (b.top + b.height / 2);
        });
        await settle(page);
        return true;
      };
      const take = async (state, { near, wanted = null, rules = () => [] }) => {
        for (const one of near) if (await show(one)) break;
        await page.waitForTimeout(250);
        const facts = await page.evaluate(READ, wanted);
        const before = Object.entries(TOO_WIDE_BEFORE[size] ?? {}).find(([start]) => state.startsWith(start))?.[1] ?? 0;
        const wrong = [...rules(facts), ...(facts.sideways > 0 || facts.formSideways > before ? ["something runs past the side"] : [])];
        if (HEAD && wrong.length > 0) throw new Error(`${state}: ${wrong.join("; ")}: ${JSON.stringify(facts)}`);
        await shot.take(`event-details-${size}-${state}`, { panel: sheet.locator(":scope > div").first(), facts: { ...facts, wrong } });
      };
      await work({ shot, page, sheet, words, footer, part, take, api: shot.api });
      // Asked for only where the review panel stands open.
      for (const one of shot.api.told) if (one.route.includes("history")) one.used += 1;
    });
    const says = (text) => (facts) => facts.notes.some((one) => one.words.includes(text) && one.seen) ? [] : [`"${text}" is not in view`];
    const held = (text) => (facts) => facts.save?.off === true && facts.footer.includes(text) ? [] : [`Save is not held with "${text}"`];
    const both = (...rules) => (facts) => rules.flatMap((rule) => rule(facts));

    // 1. No answer, and the field put back.
    await screen("put-back", {}, async ({ words, footer, part, take, api }) => {
      await words.fill(MINE);
      api.noConnection = true;
      await footer.getByRole("button", { name: "Save", exact: true }).click();
      await footer.getByRole("alert").waitFor({ state: "visible", timeout: 30000 });
      await take("a1-no-answer", { near: [part("specialInstructions")] });
      // It had landed; a colleague then put the words back as they were.
      const layout = api.layouts.get(PLAN);
      layout.updatedAt = new Date().toISOString();
      api.noConnection = false;
      await footer.getByRole("button", { name: "Save", exact: true }).click();
      const mine = footer.getByRole("button", { name: /^Replace with mine/u });
      const saved = footer.getByText(/^Saved at/u);
      await mine.or(saved).first().waitFor({ state: "visible", timeout: 60000 });
      const now = () => layout.metadata.instructions.specialInstructions;
      const stands = now();
      await take("a2-asked", { near: [part("specialInstructions")], rules: (facts) => [
        ...(facts.notice?.words.startsWith("Your last save had no answer. Somebody may have put these details back as they were") === true ? [] : ["the question is not there"]),
        ...(stands === STORED.specialInstructions ? [] : ["it was written over"]),
      ] });
      if (await mine.count() === 0) return;
      await footer.evaluate((node) => { node.scrollTop = node.scrollHeight; });
      await mine.click();
      await saved.waitFor({ state: "visible", timeout: 30000 });
      await take("a3-answered", { near: [part("specialInstructions")], rules: () => now() === MINE ? [] : ["the answer was not saved"] });
    });

    // 5b. Two stored fields that do not read.
    await screen("not-shown", { instructions: { ...STORED, specialInstructions: LONG.slice(0, 4015), dayOfContact: { ...STORED.dayOfContact, email: "[removed]@events.test" } } }, async ({ words, part, take }) => {
      const kept = "It stays saved as it is, unless you put something in its place.";
      await take("b1-not-shown", { near: [part("specialInstructions").locator("p", { hasText: "can't be shown" }), part("specialInstructions")], wanted: ["can't be shown"], rules: says(kept) });
      await take("b2-email-not-shown", { near: [part("dayOfContact").locator("p", { hasText: "can't be shown" }), part("dayOfContact")], wanted: ["can't be shown"], rules: says("What is saved under Email can't be shown.") });
      await words.fill(MINE);
      await take("b3-put-in-its-place", { near: [part("specialInstructions").locator("p", { hasText: "Saving replaces" }), part("specialInstructions")], wanted: ["Saving"], rules: says("Saving replaces") });
    });

    // 2. The venue's clock, and a new time.
    await screen("times", { abroad: true, instructions: { ...STORED, phaseDeadlines: [{ phase: "furniture", deadline: "2026-12-12T16:30:00.000Z", reason: "before the florist" }], doorSchedule: { entries: [{ label: "Side door", events: [{ at: "2026-12-12T17:00:00.000Z", kind: "open", note: "after VIP arrival" }] }] } } }, async ({ page, sheet, part, take }) => {
      const field = part("phaseDeadlines").locator("input[type=datetime-local]");
      const stands = await field.first().inputValue();
      const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
      const clock = part("phaseDeadlines").getByText("Times here are UK time, by the venue's clock.");
      const told = await clock.count();
      await take("c1-by-the-venues-clock", { near: [clock, part("phaseDeadlines")], rules: both(() => stands === "2026-12-12T16:30" ? [] : [`the deadline reads ${stands}`], ...(at.abroad === undefined ? [] : [() => told === 1 ? [] : ["nothing says whose clock it is"],
        () => zone === "America/New_York" ? [] : [`the device is in ${zone}`]])) });
      await sheet.getByRole("button", { name: "+ Add deadline" }).click();
      const blank = await field.last().inputValue();
      await take("c2-new-deadline", { near: [part("phaseDeadlines").locator("p", { hasText: "Left out" }), field.last()], wanted: ["Left out"], rules: both(says("Left out until it has a date and a time."), (facts) => blank === "" && facts.footer.includes("No unsaved changes") ? [] : [`the new deadline opens at ${blank}`]) });
      await sheet.getByPlaceholder("Reason (optional)").last().fill("the band arrives");
      await take("c3-needs-a-time", { near: [part("phaseDeadlines").locator("p", { hasText: "Needs a date" }), field.last()], wanted: ["Needs"], rules: both(says("Needs a date and a time."), held("A phase deadline needs a date and a time before this can be saved.")) });
    });

    // 3 and 6. A text near and past its limit; how long the allergy note is kept.
    await screen("limits", {}, async ({ words, part, take }) => {
      await words.fill(LONG.slice(0, 3900));
      await take("d1-near-the-limit", { near: [part("specialInstructions").locator("p", { hasText: "left of 4,000" }), part("specialInstructions")], wanted: ["left of"], rules: says("100 characters left of 4,000.") });
      await words.fill(LONG.slice(0, 4012));
      const kept = (await words.inputValue()).length;
      await take("d2-too-long", { near: [part("specialInstructions").locator("p", { hasText: "Shorten it" }), part("specialInstructions")], wanted: ["over the"], rules: both(says("12 characters over the 4,000 that can be saved. Shorten it to save."), held("Too long to save: Special instructions."), () => kept === 4012 ? [] : [`${String(kept)} characters are left`]) });
      await take("d3-how-long-it-is-kept", { near: [part("dietary").locator("p", { hasText: "30 days after the event" }), part("dietary")], wanted: ["30 days after"], rules: says("With no dated event, it is removed 24 months after the layout last changed.") });
    });

    // 4. Only added.
    await screen("only-added", { instructions: { ...STORED, dietary: null } }, async ({ sheet, part, take }) => {
      await sheet.getByRole("button", { name: "+ Add dietary counts" }).click();
      await sheet.getByRole("button", { name: "+ Add accessibility requirements" }).click();
      await sheet.getByRole("button", { name: "+ Add door schedule" }).click();
      await sheet.getByRole("button", { name: "+ Add door", exact: true }).click();
      await take("e1-only-added", { near: [part("doorSchedule").locator("p", { hasText: "Left out" }), part("doorSchedule")], wanted: ["Left out"], rules: both(says("Left out until it has a label."), (facts) => facts.footer.includes("No unsaved changes") ? [] : ["the sheet says something is unsaved"]) });
      const label = sheet.getByPlaceholder(/^Door label/u);
      if (await label.inputValue() !== "") await label.fill("");
      await sheet.getByRole("button", { name: /Add open \/ lock event/u }).click();
      await part("doorSchedule").locator("input[type=datetime-local]").fill("2026-12-12T17:00");
      await take("e2-door-needs-a-label", { near: [part("doorSchedule").locator("p", { hasText: "Needs a label" }), part("doorSchedule")], wanted: ["Needs"], rules: both(says("Needs a label."), held("A door needs a label before this can be saved.")) });
    });

    // 5. Half an address.
    await screen("email", {}, async ({ sheet, part, take }) => {
      await sheet.getByLabel("Email").fill("sarah@events");
      await sheet.getByLabel("Email").press("Tab");
      await take("f1-email-unfinished", { near: [part("dayOfContact").locator("p", { hasText: "Not a whole email" }), part("dayOfContact")], wanted: ["email"], rules: both(says("Not a whole email address yet. Finish it, or leave this empty."), held("The day-of contact's email needs finishing before this can be saved.")) });
    });

    // 6. A client and their remembered note.
    await screen("client", { as: "client", answers: { "GET /account/dietary-notes": { json: { data: [REMEMBERED] } } } }, async ({ sheet, part, take }) => {
      const box = sheet.getByRole("checkbox", { name: /^Remember/u });
      await box.waitFor({ state: "visible", timeout: 20000 });
      await box.uncheck();
      await take("g1-client-unticks", { near: [part("dietary").locator("p", { hasText: "Saving removes" }), part("dietary")], wanted: ["Saving removes"], rules: says("until 30 days after the event or, with no dated event, until 24 months after the layout last changed.") });
      await take("g2-client-how-long", { near: [part("dietary").locator("p", { hasText: "this layout's note is removed 24 months" }), part("dietary").locator("p", { hasText: "30 days after" }), part("dietary")], wanted: ["30 days after"], rules: says("With no dated event, this layout's note is removed 24 months after the layout last changed.") });
    });
  }
});
