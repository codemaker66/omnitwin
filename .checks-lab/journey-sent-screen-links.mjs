// A visitor sends a plan to the venue, and the screen after it lists the plan's view-only links. Photographed at a 1366
// laptop's window and on a 390 by 844 phone, and driven by the keyboard, on the code with the change and on master:
// five working links and a make the limit refuses; Stop on one of them, its question, Escape (the screen stays open),
// then "Stop it", after which the refusal goes; a make whose answer never came, with the line that points to the list;
// and a link made, where the keyboard goes to Copy again. On master the new parts are looked for with count(), never
// waited for, and the facts are checked only with the change.
import { photograph, roundsOfTen, PLAN } from "./frames-lib.mjs";
const { DEVICES } = await import("./planner-lib.mjs");

DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 } };
const SIZES = [["desk", { viewport: [1366, 641] }], ["phone", { device: "phone-390" }]];

const link = (n, prefix, createdAt) => ({
  id: `00000000-0000-4000-8000-00000000c00${String(n)}`, prefix, createdAt,
  expiresAt: new Date(Date.parse(createdAt) + 30 * 86_400_000).toISOString(), timezone: "Europe/London",
});
const WORKING = [
  link(1, "Qm9va2lu", "2026-12-19T18:42:31.000Z"),
  link(2, "Zx81aB2c", "2026-12-19T18:42:07.000Z"),
  link(3, "Hf3kLm9Q", "2026-12-17T09:15:00.000Z"),
];
const FIVE = [...WORKING, link(5, "Pq7rSt8u", "2026-12-16T11:20:00.000Z"), link(6, "Vw2xYz3a", "2026-12-15T08:05:00.000Z")];
const TOKEN = "Qm9va2luZ3NBcmVOb3RUb2tlbnNCdXRUaGlzSXNPbmV";
const MADE = { ...link(4, TOKEN.slice(0, 8), "2026-12-19T19:05:12.000Z"), token: TOKEN };
const SENT = { "POST /public/enquiries": { status: 201, json: { data: { enquiryId: "00000000-0000-4000-8000-00000000e001", message: "Enquiry received" } } } };
const QUESTION = "Stop this link? Whoever has it can no longer open the plan.";
/** Long enough to look at the keyboard while the work goes on. */
const SLOW_MS = 2_500;

const text = async (locator) => ((await locator.count()) > 0 ? (await locator.first().innerText()).replace(/\s+/gu, " ").trim() : null);
const into = async (locator) => { await locator.first().evaluate((node) => { node.scrollIntoView({ block: "center" }); }); };

/** Where the keyboard is, as the browser itself has it. */
const keyboard = (page, panel) => panel.evaluate((root) => {
  const at = document.activeElement;
  if (at === null || at === document.body) return { on: "the bare page", inside: false };
  const name = at.getAttribute("aria-label") ?? at.getAttribute("data-testid") ?? (at.textContent ?? "").replace(/\s+/gu, " ").trim().slice(0, 60);
  return { on: name, inside: root.contains(at) };
});

/** Whether all of a control or line is in the window, and nothing lies over its middle. */
const seen = async (locator) => ((await locator.count()) === 0 ? null : locator.first().evaluate((node) => {
  const box = node.getBoundingClientRect();
  const over = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth && over !== null && (node === over || node.contains(over) || over.contains(node));
}));

/** Whether the ring round a control stands clear of the edges of what scrolls round it. */
const ringClear = (locator) => locator.first().evaluate((node) => {
  const style = getComputedStyle(node);
  const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
  let round = node.parentElement;
  while (round !== null && !/auto|scroll/u.test(getComputedStyle(round).overflowY)) round = round.parentElement;
  const box = node.getBoundingClientRect();
  const edge = (round ?? document.documentElement).getBoundingClientRect();
  return box.top - ring >= edge.top && box.bottom + ring <= edge.bottom;
});

const looks = async (locator) => ((await locator.count()) === 0 ? null : locator.first().evaluate((node) => {
  const style = getComputedStyle(node);
  return `${style.color} on ${style.backgroundColor}, ${style.fontSize}, border ${style.borderTopWidth} ${style.borderTopStyle}, ${String(Math.round(node.getBoundingClientRect().height))} px tall`;
}));

await photograph(async (session) => {
  const after = session.label === "after";
  const expect = (what, was, wanted) => {
    if (after && JSON.stringify(was) !== JSON.stringify(wanted)) throw new Error(`${what} reads ${JSON.stringify(was)}, not ${JSON.stringify(wanted)}`);
  };
  for (const [size, window] of SIZES) {
    const screen = (name, answers, work) => session.open({
      name: `sent-${size}-${name}`, as: "visitor", ...window, objects: roundsOfTen(6, PLAN), answers: { ...SENT, ...answers },
    }, work);
    /** Fill the form in, send it, and wait for the screen that says it has gone, with its list of links. */
    const send = async (page) => {
      await page.getByRole("button", { name: "Send to Events Team" }).first().click();
      const panel = page.getByRole("dialog");
      await panel.getByLabel(/email/iu).first().fill("guest@example.test");
      await panel.getByRole("button", { name: "Send to Events Team", exact: true }).click();
      await panel.getByRole("heading", { name: "Layout sent" }).waitFor({ state: "visible", timeout: 30000 });
      await panel.getByTestId("visitor-link-list").waitFor({ state: "visible", timeout: 20000 });
      return panel;
    };

    // Five working links; the limit refuses another; one of the five is stopped, by the keyboard.
    await screen("limit", {
      "GET /public/configurations/*/view-tokens": { json: { data: FIVE } },
      "POST /public/configurations/*/view-tokens": { status: 409, json: { error: "This plan already has 5 working view-only links", code: "VIEW_LINK_LIMIT", details: { limit: 5 } } },
      "POST /public/configurations/*/view-tokens/*/revoke": { status: 204 },
    }, async (shot) => {
      const { page } = shot;
      const panel = await send(page);
      const rows = panel.getByTestId("visitor-link-list").getByRole("listitem");
      const make = panel.getByTestId("visitor-link-make");
      const error = panel.getByTestId("visitor-link-error");
      const back = panel.getByRole("button", { name: "Back to layout" });
      const first = {
        keyboard: await keyboard(page, panel), rows: await rows.count(), backInView: await seen(back),
        make: await looks(make), stop: await looks(rows.nth(0).getByTestId("visitor-link-stop")), row: await text(rows.nth(0)),
      };
      expect("the keyboard as the screen opens", first.keyboard, { on: "Layout sent", inside: true });
      expect("the working links", first.rows, 5);
      expect("Back to layout in view", first.backInView, true);
      await shot.take(`sent-${size}-opens`, { panel, facts: first });

      await make.focus();
      await page.keyboard.press("Enter");
      await error.waitFor({ state: "visible", timeout: 20000 });
      await page.waitForTimeout(500);
      const refused = { error: await text(error), button: await text(make), keyboard: await keyboard(page, panel), errorInView: await seen(error) };
      expect("the limit's refusal", refused.error, "This plan already has five working links. Stop one below to make another.");
      expect("the keyboard after the refusal", refused.keyboard, { on: "visitor-link-make", inside: true });
      await shot.take(`sent-${size}-limit`, { panel, facts: refused });

      await rows.nth(4).getByTestId("visitor-link-stop").focus();
      await page.keyboard.press("Enter");
      await page.waitForTimeout(300);
      const asked = panel.getByRole("group", { name: QUESTION });
      if ((await asked.count()) === 0) {
        if (after) throw new Error("Stop did not ask first");
        await page.waitForTimeout(1200);
        await shot.take(`sent-${size}-stopped`, { panel, facts: {
          note: await text(panel.getByTestId("visitor-link-stop-note")), error: await text(error), rows: await rows.count(), keyboard: await keyboard(page, panel),
        } });
        return;
      }
      const question = { asked: await text(asked), keyboard: await keyboard(page, panel), inView: await seen(asked), ringClear: await ringClear(panel.getByRole("button", { name: "Keep it" })) };
      expect("the ring round Keep it clear of the edge", question.ringClear, true);
      expect("the keyboard on the question", question.keyboard, { on: "Keep it", inside: true });
      await shot.take(`sent-${size}-asking`, { panel, facts: question });

      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
      const kept = { asking: await asked.count(), open: await panel.isVisible(), keyboard: await keyboard(page, panel), rows: await rows.count() };
      expect("the question after Escape", kept.asking, 0);
      expect("the sent screen after Escape", kept.open, true);
      expect("the keyboard after Escape", kept.keyboard, { on: "Stop the link made 15 Dec, 08:05", inside: true });
      expect("the links after Escape", kept.rows, 5);

      await page.keyboard.press("Enter");
      await asked.waitFor({ state: "visible", timeout: 5000 });
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Enter");
      const note = panel.getByTestId("visitor-link-stop-note");
      await note.waitFor({ state: "visible", timeout: 20000 });
      await page.waitForTimeout(500);
      const stopped = {
        note: await text(note), noteInView: await seen(note), error: await text(error), button: await text(make), rows: await rows.count(), keyboard: await keyboard(page, panel),
      };
      expect("the line after the stop", stopped.note, "Stopped the link made 15 Dec, 08:05. Anyone holding it now sees that it no longer works.");
      expect("that line in view", stopped.noteInView, true);
      expect("the refusal after a stop", stopped.error, null);
      expect("Make after a stop", stopped.button, "Copy a view-only link");
      expect("the links after a stop", stopped.rows, 4);
      expect("the keyboard after the stop", stopped.keyboard, { on: "visitor-link-stop-note", inside: true });
      await shot.take(`sent-${size}-stopped`, { panel, facts: stopped });
      await page.keyboard.press("Tab");
      await page.waitForTimeout(200);
      const next = await keyboard(page, panel);
      session.say(`  after Tab from that line: ${JSON.stringify(next)}`);
      expect("the keyboard after Tab from the line", next, { on: "visitor-link-make", inside: true });
    });

    // A make whose answer never came: the link may exist, and the line that says "below" stands above the list.
    await screen("no-answer", {
      "GET /public/configurations/*/view-tokens": { json: { data: WORKING } },
      "POST /public/configurations/*/view-tokens": { status: 502 },
    }, async (shot) => {
      const { page } = shot;
      const panel = await send(page);
      const make = panel.getByTestId("visitor-link-make");
      await make.focus();
      await page.keyboard.press("Enter");
      const error = panel.getByTestId("visitor-link-error");
      await error.waitFor({ state: "visible", timeout: 20000 });
      await page.waitForTimeout(800);
      const pointer = panel.getByTestId("visitor-link-may-be-listed");
      const above = (await pointer.count()) === 0 ? null
        : await panel.evaluate((root) => root.querySelector("[data-testid='visitor-link-may-be-listed']").getBoundingClientRect().bottom <= root.querySelector("[data-testid='visitor-link-list']").getBoundingClientRect().top);
      await into(error);
      const facts = { error: await text(error), pointer: await text(pointer), above, button: await text(make), keyboard: await keyboard(page, panel) };
      expect("the alert when no answer came", facts.error, "No link came back. Check the connection and try again.");
      expect("the line after it", facts.pointer, "If one was made, it is listed below, where you can stop it.");
      expect("that line above the list", facts.above, true);
      expect("the keyboard after no answer", facts.keyboard, { on: "visitor-link-make", inside: true });
      await shot.take(`sent-${size}-no-answer`, { panel, facts });
    });

    // A link made by Enter, where the browser copies it.
    await screen("make", {
      "GET /public/configurations/*/view-tokens": { json: { data: WORKING } },
      "POST /public/configurations/*/view-tokens": { status: 201, json: { data: MADE }, delayMs: SLOW_MS },
    }, async (shot) => {
      const { page } = shot;
      await page.evaluate(() => {
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.resolve() } });
      });
      const panel = await send(page);
      const make = panel.getByTestId("visitor-link-make");
      await make.focus();
      await page.keyboard.press("Enter");
      await page.waitForTimeout(500);
      const making = await keyboard(page, panel);
      session.say(`  while the link is made: ${JSON.stringify(making)}`);
      expect("the keyboard while the link is made", making, { on: "visitor-link-make", inside: true });
      const result = panel.getByTestId("visitor-link-result");
      await result.waitFor({ state: "visible", timeout: 20000 });
      await page.waitForTimeout(300);
      await into(result);
      const made = { label: await text(result.locator("span").first()), until: await text(panel.getByTestId("visitor-link-until")), keyboard: await keyboard(page, panel) };
      expect("the keyboard once the link is made", made.keyboard, { on: "visitor-link-copy", inside: true });
      await shot.take(`sent-${size}-made`, { panel, facts: made });
    });
  }
});
