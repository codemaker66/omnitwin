// Two versions of one plan, as the person meets them in the planner: the choice, put away, the newer version open with its
// receipt, the person's own back by Undo, and kept; Submit for Approval stopped by it; then a save the review lock refuses,
// and one that plainly fails, each with the review panel shut and open. At 1366 by 641, 390 by 844 and 320 by 568.
// "Somebody else" changes the plan straight in the stand-in; the person's own change is made on screen.
import { photograph, roundsOfTen, PLAN } from "./frames-lib.mjs";
const { DEVICES } = await import("./planner-lib.mjs");

DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 } };
const SIZES = [
  ["1366x641", { viewport: [1366, 641], as: "staff" }],
  ["390x844", { device: "phone-390", as: "client" }],
  // Set down on the larger phone, then drawn at the smaller size: at 320 by 568 the placing card and the client's
  // schedule leave no floor to tap.
  ["320x568", { device: "phone-390", as: "client" }, { width: 320, height: 568 }],
];
const history = { "GET /configurations/*/review/history": { json: { data: [] } }, "POST /configurations/*/actions": { json: { data: { accepted: 1, duplicates: 0 } } } };
const plain = { "GET /configurations/*/review/history": { json: { data: [] } } };
const saves = "POST /configurations/*/objects/batch";
const LOCKED = { status: 409, json: { error: "Configuration is locked for editing in state 'submitted'. Withdraw the submission to edit, or request an admin override.", code: "CONFIG_LOCKED", reviewStatus: "submitted" } };
const FAILED = { status: 500, json: { error: "The server could not save the layout.", code: "INTERNAL_ERROR" } };

const [round] = roundsOfTen(1, PLAN);
const table = (n, x, z) => ({ ...round, id: `a0a0a0a0-0000-4000-8000-00000000000${String(n)}`, configurationId: PLAN, positionX: x, positionZ: z, sortOrder: n, metadata: { displayLabel: `Table ${String(n)}` } });

/** The person's own change, made as they make it: the arrow keys on a desk, a table set down on a phone. */
async function personChanges(page, touch) {
  if (!touch) {
    await page.getByText("Table 1", { exact: true }).first().click();
    await page.waitForTimeout(800);
    for (let n = 0; n < 4; n += 1) { await page.keyboard.press("ArrowRight"); await page.waitForTimeout(120); }
    return;
  }
  await page.getByTestId("planner-toolbar").getByRole("button", { name: "Add", exact: true }).tap();
  const card = page.getByRole("region", { name: "Furniture catalogue" }).getByText("6ft Round Table", { exact: true });
  await card.waitFor({ state: "visible", timeout: 15000 });
  await card.scrollIntoViewIfNeeded();
  await card.tap();
  await page.getByText("Tap to place 6ft Round Table").waitFor({ state: "visible", timeout: 10000 });
  await page.waitForTimeout(500);
  const question = page.locator("[data-testid=chair-count-dialog]");
  const size = page.viewportSize();
  for (const [x, y] of [[0.5, 0.65], [0.5, 0.58], [0.4, 0.62], [0.6, 0.62]]) {
    await page.touchscreen.tap(Math.round(size.width * x), Math.round(size.height * y));
    if (await question.waitFor({ state: "visible", timeout: 4000 }).then(() => true, () => false)) {
      await page.waitForTimeout(900);
      await question.getByRole("button", { name: "Table only" }).tap();
      await question.waitFor({ state: "hidden", timeout: 8000 });
      return;
    }
  }
  throw new Error("no floor point took the table");
}

const words = async (locator) => ((await locator.count()) === 0 ? null : (await locator.first().innerText()).replace(/\s+/gu, " ").trim());

/** Where the notice and its keys are, whether they are in the window, and what is drawn over them. */
const placed = (page, selector) => page.evaluate((one) => {
  const node = document.querySelector(one);
  if (node === null) return null;
  const box = (it) => { const b = it.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; };
  const at = document.activeElement;
  return {
    box: box(node), inside: (() => { const b = node.getBoundingClientRect(); return b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight; })(),
    keys: Object.fromEntries([...node.querySelectorAll("button")].map((key) => {
      const b = key.getBoundingClientRect();
      const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return [key.getAttribute("aria-label") ?? key.innerText.trim(), [...box(key), top !== null && key.contains(top) ? "takes a press" : `UNDER ${top?.className ?? "nothing"}`]];
    })),
    keyboard: at === null ? null : `${at.tagName.toLowerCase()}#${at.id} ${(at.getAttribute("aria-label") ?? at.innerText ?? "").slice(0, 40).replace(/\s+/gu, " ")}`,
    sidewaysScroll: document.documentElement.scrollWidth - innerWidth,
  };
}, selector);

await photograph(async (session) => {
  for (const [size, window, drawnAt] of SIZES.filter(([one]) => (process.env.FRAMES_ONLY ?? one) === one)) {
    const touch = window.device !== undefined;
    const press = (locator) => (touch ? locator.tap() : locator.click());

    await session.open({ name: `clash-${size}`, ...window, objects: touch ? [] : [table(1, "-6.000", "-3.500"), table(2, "-3.000", "-3.500"), table(3, "0.000", "-3.500")], answers: history }, async (shot) => {
      const { page, api } = shot;
      const layout = () => api.layouts.get(PLAN);
      const notice = page.locator(".save-clash");
      const choose = (label) => press(notice.getByRole("button", { name: label, exact: true }));
      const take = async (state, facts = {}) => {
        // Software drawing can be seconds behind the page: the room is photographed once it has long been still.
        await page.waitForTimeout(1500);
        await shot.run.settle(3000, 40000);
        await shot.take(`${state}-${size}`, {
          panel: (await notice.count()) > 0 ? notice : null,
          facts: { revision: layout().revision, tablesHeld: layout().objects.length, says: await words(notice), at: await placed(page, ".save-clash"), receipt: await words(page.getByTestId("placement-notice")), panelSays: await words(page.getByTestId("submit-for-review-panel").getByRole("alert")), ...facts },
        });
      };
      // Somebody else: one table moved, one taken away, one added.
      layout().objects = touch ? [table(8, "-4.000", "0.000"), table(9, "4.000", "0.000")] : [table(1, "-6.000", "-3.500"), table(2, "6.500", "2.500"), table(9, "-8.000", "3.500")];
      layout().revision += 1;
      await personChanges(page, touch);
      if (drawnAt !== undefined) await page.setViewportSize(drawnAt);
      await notice.waitFor({ state: "visible", timeout: 20000 });
      await take("1-choice");

      await choose("Not now");
      await notice.waitFor({ state: "detached", timeout: 5000 });
      await take("2-put-away", { wayBack: await page.getByRole("button", { name: "Choose a version" }).count() });

      // The review panel's Submit, stopped by it, points at the choice and brings it back.
      const summary = page.getByRole("button", { name: /^Review saved plan:/u });
      if ((await summary.getAttribute("aria-expanded")) === "false") await press(summary);
      await press(page.getByTestId("submit-for-review-button"));
      await notice.waitFor({ state: "visible", timeout: 15000 });
      await take("3-submit-stopped");
      // On the smallest phone the choice stands over the panel's own heading: it is put away, the panel folded, and asked for again.
      await choose("Not now");
      if ((await summary.getAttribute("aria-expanded")) === "true") await press(summary);
      await press(page.getByRole("button", { name: "Choose a version" }).first());
      await notice.waitFor({ state: "visible", timeout: 5000 });

      await choose("Show the newer version");
      await notice.waitFor({ state: "detached", timeout: 15000 });
      const undo = page.getByTestId("placement-notice").getByRole("button", { name: "Undo", exact: true });
      await undo.waitFor({ state: "visible", timeout: 5000 });
      // The receipt stays while a pointer is on its key, so the photograph is not a race with its few seconds.
      await undo.dispatchEvent("pointerover", { bubbles: true });
      await take("4-newer-version-open", { at: await placed(page, ".placement-notice") });

      await press(undo);
      await notice.waitFor({ state: "visible", timeout: 5000 });
      if (layout().revision !== 2) throw new Error("Undo saved something");
      await take("5-undone");

      await choose("Keep mine");
      await notice.waitFor({ state: "detached", timeout: 15000 });
      if (layout().revision !== 3) throw new Error("Keep mine did not save");
      await take("6-kept");
    });

    for (const [name, answer] of [["7-locked", LOCKED], ["8-failed", FAILED]]) {
      await session.open({ name: `${name}-${size}`, ...window, objects: touch ? [] : [table(1, "-6.000", "-3.500"), table(2, "-3.000", "-3.500")], answers: { ...plain, [saves]: answer } }, async (shot) => {
        const { page } = shot;
        await personChanges(page, touch);
        if (drawnAt !== undefined) await page.setViewportSize(drawnAt);
        const notice = page.locator(".save-error");
        await notice.waitFor({ state: "visible", timeout: 20000 });
        const summary = page.getByRole("button", { name: /^Review saved plan:/u });
        for (const open of ["false", "true"]) {
          if ((await summary.count()) > 0 && (await summary.getAttribute("aria-expanded")) !== open) await press(summary);
          await shot.take(`${name}-panel-${open === "true" ? "open" : "shut"}-${size}`, { panel: notice, facts: { says: await words(notice), at: await placed(page, ".save-error"), panel: (await summary.count()) === 0 ? "none" : await summary.getAttribute("aria-expanded") } });
        }
      });
    }
  }
});
