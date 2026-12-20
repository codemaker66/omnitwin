// A table removed by mistake: what does the planner say, and what does it take to have it back?
//   node journey-removed.mjs --build <dist> [--device lap-1366|win-1100|win-960|win-700|phone|phone-320|tablet] [--out <dir>] [--label NAME]
// The production build against the stand-in API held in memory: a saved plan with three rounds of ten. The person chooses one
// (from the list on a laptop, by a tap on a touch screen) and removes it (the Delete key; the bar's Delete). Then: the words on
// the screen, whether they can be read, and the way back: the Undo beside them when there is one, otherwise the planner's own.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Run, FakeApi, roundsOfTen } from "./planner-lib.mjs";

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : fallback;
}
const BUILD = option("build", "dist");
const DEVICE = option("device", "lap-1366");
const OUT = option("out", "removed");
const LABEL = option("label", `removed-${DEVICE}`);
mkdirSync(OUT, { recursive: true });
const ID = "qol-removed";
const sleep = (ms) => new Promise((wake) => { setTimeout(wake, ms); });

const api = new FakeApi();
const run = await Run.start({
  build: BUILD, chrome: "v1", device: DEVICE, out: OUT, label: LABEL, video: false, api,
  storage: [
    { name: "venviewer.planner.eventKind", value: JSON.stringify({ version: 1, entries: [], quiet: true }) },
    { name: "venviewer.assembly", value: "off" },
  ],
});
const { page } = run;
const row = { device: DEVICE, failure: null };
const shot = (what) => page.screenshot({ path: join(OUT, `${LABEL}-${what}.png`) }).catch(() => undefined);
const held = () => api.layouts.get(ID).objects.length;
const until = async (what, done, timeoutMs) => {
  const began = Date.now();
  while (Date.now() - began < timeoutMs) { if (await done()) return Date.now() - began; await sleep(50); }
  throw new Error(`${what}: not within ${String(timeoutMs)} ms`);
};
const line = page.getByTestId("placement-notice").first();
try {
  // Three rounds of ten; the first stands where a touch screen's first view looks.
  const pieces = roundsOfTen(3, ID);
  const at = [[-4, 0], [1.5, 0], [6, 0]];
  let table = -1;
  const centre = [];
  for (const piece of pieces) {
    if (!centre.some((one) => one.groupId === piece.metadata.groupId)) { table += 1; centre.push({ groupId: piece.metadata.groupId, x: Number(piece.positionX), z: Number(piece.positionZ), to: at[table] }); piece.metadata = { ...piece.metadata, displayLabel: `Table ${String(table + 1)}` }; }
    const mine = centre.find((one) => one.groupId === piece.metadata.groupId);
    piece.positionX = (Number(piece.positionX) - mine.x + mine.to[0]).toFixed(3);
    piece.positionZ = (Number(piece.positionZ) - mine.z + mine.to[1]).toFixed(3);
  }
  api.seed({ id: ID, name: "Removed", objects: pieces });
  row.before = held();
  await page.goto(run.url(`/plan/${ID}`), { waitUntil: "domcontentloaded", timeout: 90000 });
  await page.getByTestId(run.touch ? "mobile-planner-topbar" : "cockpit-shell").waitFor({ state: "visible", timeout: 90000 });
  await until("the arrival curtain lifts", () => page.evaluate(() => document.querySelector("[data-testid=planner-threshold]") === null
    && !(document.querySelector("[data-testid=planner-behind-threshold]")?.hasAttribute("inert") ?? false)), 60000);
  await page.waitForTimeout(1000);

  if (run.touch) {
    const size = page.viewportSize();
    const card = page.getByTestId("mobile-object-sheet");
    for (const [x, y] of [[0.28, 0.63], [0.3, 0.62], [0.25, 0.64], [0.35, 0.62], [0.4, 0.6], [0.5, 0.6], [0.2, 0.62]]) {
      await page.touchscreen.tap(Math.round(size.width * x), Math.round(size.height * y));
      if (await card.waitFor({ state: "visible", timeout: 900 }).then(() => true, () => false)) { row.chosenAt = [x, y]; break; }
    }
    if (row.chosenAt === undefined) throw new Error("no tap chose the table");
    await page.waitForTimeout(500);
    await shot("chosen");
    await page.getByTestId("planner-toolbar").getByRole("button", { name: "Delete", exact: true }).tap();
  } else {
    await page.getByText("Table 1", { exact: true }).first().click();
    await page.waitForTimeout(800);
    await page.keyboard.press("Delete");
  }
  await page.waitForTimeout(700);
  row.says = await line.count() > 0 ? await line.evaluate((node) => {
    const own = node.style.pointerEvents;
    node.style.pointerEvents = "auto";
    const box = node.getBoundingClientRect();
    const across = [0.04, 0.27, 0.5, 0.73, 0.96].map((share) => document.elementFromPoint(box.left + box.width * share, box.top + box.height / 2));
    node.style.pointerEvents = own;
    // What the line's box meets, of the things a person presses or reads around it.
    const AROUND = { deck: ".planner-command-deck", viewBar: ".reference-layer-controls", leftColumn: ".reference-left-dock", rightColumn: ".reference-inspector-dock, .lens-panel, .reference-view-switch, [data-testid=save-send-panel]", phoneBar: ".mobile-planner-dock button", topBar: "[data-testid=mobile-planner-topbar]" };
    const meets = Object.entries(AROUND).filter(([, selector]) => [...document.querySelectorAll(selector)].some((other) => {
      const b = other.getBoundingClientRect();
      return b.width > 0 && b.height > 0 && b.left < box.right - 0.5 && b.right > box.left + 0.5 && b.top < box.bottom - 0.5 && b.bottom > box.top + 0.5;
    })).map(([name]) => name);
    // Of five points across a key, those where something else is on top.
    const covered = (one) => { const b = one.getBoundingClientRect(); return [0.1, 0.3, 0.5, 0.7, 0.9].filter((share) => { const hit = document.elementFromPoint(b.left + b.width * share, b.top + b.height / 2); return hit === null || (hit !== one && !one.contains(hit)); }).length; };
    const key = node.querySelector("button");
    const deckKeys = [...document.querySelectorAll(".planner-command-deck button")].filter((one) => one.getBoundingClientRect().width > 0);
    return { words: (node.querySelector("span") ?? node).textContent, undoBeside: key !== null, box: { x: Math.round(box.left), y: Math.round(box.top), w: Math.round(box.width), h: Math.round(box.height) },
      readable: across.every((one) => one !== null && (one === node || node.contains(one))) && box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
      meets, keyCovered: key === null ? null : covered(key), keyBox: key === null ? null : { w: Math.round(key.getBoundingClientRect().width), h: Math.round(key.getBoundingClientRect().height) },
      deckKeysCovered: deckKeys.map((one) => `${one.getAttribute("aria-label") ?? (one.textContent ?? "").trim()}:${String(covered(one))}`).filter((one) => !one.endsWith(":0")), window: { w: innerWidth, h: innerHeight } };
  }) : null;
  // The command deck's own keys, in either build: which have something else on top at any of five points across, and what.
  row.deck = await page.evaluate(() => {
    const AROUND = { viewBar: ".reference-layer-controls", leftColumn: ".reference-left-dock", rightColumn: ".reference-inspector-dock, .lens-panel, .reference-view-switch, [data-testid=save-send-panel]", line: ".placement-notice" };
    const by = (hit) => hit === null ? "nothing" : (Object.entries(AROUND).find(([, selector]) => hit.closest(selector) !== null)?.[0] ?? "other");
    return [...document.querySelectorAll(".planner-command-deck button")].filter((one) => one.getBoundingClientRect().width > 0).map((one) => {
      const b = one.getBoundingClientRect();
      const over = [0.1, 0.3, 0.5, 0.7, 0.9].map((share) => document.elementFromPoint(b.left + b.width * share, b.top + b.height / 2)).filter((hit) => hit === null || (hit !== one && !one.contains(hit))).map(by);
      return over.length === 0 ? null : `${(one.getAttribute("aria-label") ?? (one.textContent ?? "").trim()).replace(/^Undo .*/u, "Undo")}:${String(over.length)}:${[...new Set(over)].sort().join("+")}`;
    }).filter((one) => one !== null);
  });
  await shot("removed");

  // The way back.
  row.presses = [];
  const press = async (what, locator) => { row.presses.push(what); if (run.touch) await locator.tap({ timeout: 8000 }); else await locator.click({ timeout: 8000 }); };
  const beside = line.getByRole("button", { name: "Undo" });
  if (await beside.count() > 0) await press("Undo, beside the words", beside);
  else if (run.touch) {
    const bar = page.getByTestId("planner-toolbar");
    await press("More, on the bar", bar.getByRole("button", { name: "More", exact: true }));
    await page.waitForTimeout(400);
    await press("Undo, in More", page.getByTestId("mobile-more-sheet").getByRole("button", { name: "Undo", exact: true }));
  } else await press("Undo, on the deck", page.getByRole("button", { name: /^Undo/u }).first());
  await page.waitForTimeout(600);
  row.lineGone = await line.count() === 0;
  await shot("back");
  row.savedBackMs = await until("the plan is whole again on the server", async () => held() === row.before, 15000);
  row.after = held();

  // The furniture panel, open, is the widest column over the room, and can cover where the line would stand. With it open
  // and a second table removed: where the line stands against it, and whether the words and the key can be read and pressed.
  if (!run.touch) {
    try {
      await page.getByRole("button", { name: "Add furniture" }).first().click({ timeout: 8000 });
      await page.getByTestId("furniture-panel").waitFor({ state: "visible", timeout: 8000 });
      await page.waitForTimeout(700);
      await page.getByText("Table 2", { exact: true }).first().click();
      await page.waitForTimeout(700);
      await page.keyboard.press("Delete");
      await page.waitForTimeout(900);
      row.panel = await line.count() > 0 ? await page.evaluate(() => {
        const node = document.querySelector("[data-testid=placement-notice]");
        const panel = document.querySelector("[data-testid=furniture-panel]");
        const box = (one) => { const b = one.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; };
        const own = node.style.pointerEvents;
        node.style.pointerEvents = "auto";
        const words = node.querySelector("span").getBoundingClientRect();
        // Of five points across the words, those where the line itself is on top.
        const wordsOnTop = [0.04, 0.27, 0.5, 0.73, 0.96].filter((share) => { const hit = document.elementFromPoint(words.left + words.width * share, words.top + words.height / 2); return hit !== null && node.contains(hit); }).length;
        node.style.pointerEvents = own;
        const key = node.querySelector("button");
        const kb = key.getBoundingClientRect();
        const keyOnTop = [0.1, 0.3, 0.5, 0.7, 0.9].filter((share) => { const hit = document.elementFromPoint(kb.left + kb.width * share, kb.top + kb.height / 2); return hit === key || key.contains(hit); }).length;
        const lb = node.getBoundingClientRect();
        const pb = panel.getBoundingClientRect();
        return {
          words: node.querySelector("span").textContent, panel: box(panel), line: box(node),
          // What else is drawn over the room, and how the line was put among it: for the next reader of a frame.
          sides: [...document.querySelectorAll(".reference-left-dock, .reference-inspector-dock, .cockpit-panel, .lens-panel, .cockpit-truth, .reference-view-switch, .reference-handoff-action")].map((one) => { const b = one.getBoundingClientRect(); return `${String(one.className).split(" ")[0]}:${String(Math.round(b.left))},${String(Math.round(b.top))},${String(Math.round(b.width))}x${String(Math.round(b.height))}`; }).filter((one) => !/,0x|x0$/u.test(one)),
          style: { marginBottom: document.querySelector("[data-testid=placement-notice-region]").style.marginBottom, marginLeft: document.querySelector("[data-testid=placement-notice-region]").style.marginLeft, maxWidth: document.querySelector("[data-testid=placement-notice-region]").style.maxWidth },
          meetsThePanel: pb.width > 0 && lb.left < pb.right - 0.5 && lb.right > pb.left + 0.5 && lb.top < pb.bottom - 0.5 && lb.bottom > pb.top + 0.5,
          wordsOnTop, keyOnTop, insideTheWindow: lb.left >= 0 && lb.top >= 0 && lb.right <= innerWidth && lb.bottom <= innerHeight, window: { w: innerWidth, h: innerHeight },
        };
      }) : null;
      await shot("panel-removed");
      if (await beside.count() > 0) {
        await beside.click({ timeout: 8000 });
        row.panelBackMs = await until("the plan is whole again after the removal with the panel open", async () => held() === row.before, 15000).catch(() => null);
      }
      await page.keyboard.press("Escape");
      await page.waitForTimeout(500);
      if (await page.getByTestId("furniture-panel").isVisible().catch(() => false)) {
        await page.getByRole("button", { name: "Add furniture" }).first().click({ timeout: 8000 });
        await page.waitForTimeout(500);
      }
    } catch (error) {
      row.panelFailure = String(error?.message ?? error).slice(0, 400);
      await shot("panel-failure");
    }
  }

  // On a phone the notice of a failed save stands on the bar's column too. With the save refused and a table removed:
  // whether both stand together, and what each covers of the other.
  if (run.touch && row.chosenAt !== undefined) {
    try {
      api.failSaves = 99;
      api.failStatus = 503;
      const size = page.viewportSize();
      const card = page.getByTestId("mobile-object-sheet");
      let chosenAgain = false;
      // The table where it was chosen the first time, then the other places a finger found it: the view has moved a little.
      for (const [x, y] of [row.chosenAt, [0.28, 0.63], [0.3, 0.62], [0.25, 0.64], [0.35, 0.62], [0.4, 0.6], [0.5, 0.6], [0.2, 0.62]]) {
        await page.touchscreen.tap(Math.round(size.width * x), Math.round(size.height * y));
        if (await card.waitFor({ state: "visible", timeout: 900 }).then(() => true, () => false)) { chosenAgain = true; break; }
      }
      if (!chosenAgain) throw new Error("no tap chose the table again");
      await page.waitForTimeout(400);
      await page.getByTestId("planner-toolbar").getByRole("button", { name: "Delete", exact: true }).tap();
      const both = () => page.evaluate(() => {
        const node = document.querySelector("[data-testid=placement-notice]");
        const toast = [...document.querySelectorAll("[role=status]")].find((one) => /couldn.t save/iu.test(one.textContent ?? ""));
        if (node === null || toast === undefined) return { line: node !== null, toast: toast !== undefined };
        const box = (one) => { const b = one.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; };
        const lb = node.getBoundingClientRect();
        const tb = toast.getBoundingClientRect();
        const own = node.style.pointerEvents;
        node.style.pointerEvents = "auto";
        const words = node.querySelector("span").getBoundingClientRect();
        const wordsOnTop = [0.04, 0.27, 0.5, 0.73, 0.96].filter((share) => { const hit = document.elementFromPoint(words.left + words.width * share, words.top + words.height / 2); return hit !== null && node.contains(hit); }).length;
        node.style.pointerEvents = own;
        const key = node.querySelector("button");
        const kb = key.getBoundingClientRect();
        const keyOnTop = [0.1, 0.3, 0.5, 0.7, 0.9].filter((share) => { const hit = document.elementFromPoint(kb.left + kb.width * share, kb.top + kb.height / 2); return hit === key || key.contains(hit); }).length;
        const dock = document.querySelector(".mobile-planner-dock")?.getBoundingClientRect();
        return {
          line: true, toast: true, lineBox: box(node), toastBox: box(toast), meet: lb.left < tb.right - 0.5 && lb.right > tb.left + 0.5 && lb.top < tb.bottom - 0.5 && lb.bottom > tb.top + 0.5,
          toastOverTheBar: dock !== undefined && tb.bottom > dock.top + 0.5, wordsOnTop, keyOnTop, window: { w: innerWidth, h: innerHeight },
        };
      });
      const began = Date.now();
      row.failedSave = { lineSeenFirst: false };
      while (Date.now() - began < 12000) {
        const now = await both();
        if (now.line === true && now.toast === true) { row.failedSave = { ...now, afterMs: Date.now() - began }; break; }
        if (now.line === true) row.failedSave.lineSeenFirst = true;
        if (now.line !== true && row.failedSave.lineSeenFirst === true) { row.failedSave.lineWentBeforeTheNotice = true; }
        await sleep(150);
      }
      await shot("failed-save");
    } catch (error) {
      row.failedSaveFailure = String(error?.message ?? error).slice(0, 400);
      await shot("failed-save-failure");
    } finally {
      api.failSaves = 0;
    }
  }

  // The 2D plan mounts a line of its own. The same slip there: what is said, and where the key stands among the plan's
  // own controls. A failure here is written down and does not fail the journey above.
  if (!run.touch) {
    try {
      await page.getByRole("button", { name: "2D", exact: true }).click();
      await page.locator("g.bp-furn").first().waitFor({ state: "visible", timeout: 30000 });
      await page.waitForTimeout(1200);
      const drawn = await page.locator("g.bp-furn").count();
      await page.locator("g.bp-furn").first().click();
      await page.waitForTimeout(500);
      await page.keyboard.press("Delete");
      await page.waitForTimeout(700);
      row.flat = { drawn, heldAfterDelete: held(), says: await line.count() > 0 ? await line.evaluate((node) => {
        const box = node.getBoundingClientRect();
        const key = node.querySelector("button");
        const keyBox = key?.getBoundingClientRect() ?? null;
        const covered = key === null || keyBox === null ? null : [0.1, 0.3, 0.5, 0.7, 0.9].filter((share) => { const hit = document.elementFromPoint(keyBox.left + keyBox.width * share, keyBox.top + keyBox.height / 2); return hit === null || (hit !== key && !key.contains(hit)); }).length;
        // What else a person could press or read where the line stands: anything pressable whose box meets the line's.
        const under = [...document.querySelectorAll("button, a[href], input, select, [role=button], [role=slider]")].filter((one) => !node.contains(one)).filter((one) => { const b = one.getBoundingClientRect(); return b.width > 0 && b.height > 0 && b.left < box.right - 0.5 && b.right > box.left + 0.5 && b.top < box.bottom - 0.5 && b.bottom > box.top + 0.5; }).map((one) => (one.getAttribute("aria-label") ?? one.textContent ?? one.tagName).trim().slice(0, 40));
        return { words: (node.querySelector("span") ?? node).textContent, undoBeside: key !== null, box: { x: Math.round(box.left), y: Math.round(box.top), w: Math.round(box.width), h: Math.round(box.height) }, keyCovered: covered, under, insideTheWindow: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight };
      }) : null };
      await shot("flat-removed");
      if (await beside.count() > 0) {
        await beside.click({ timeout: 8000 });
        row.flat.backMs = await until("the plan is whole again after the 2D removal", async () => held() === row.before, 15000).catch(() => null);
        row.flat.lineGone = await line.count() === 0;
      }
      row.flat.heldAtTheEnd = held();
      await shot("flat-back");
    } catch (error) {
      row.flatFailure = String(error?.message ?? error).slice(0, 400);
      await shot("flat-failure");
    }
  }
} catch (error) {
  row.failure = String(error?.stack ?? error).slice(0, 900);
  await shot("failure");
}
row.unknown = api.unknown;
row.pageErrors = run.pageErrors;
writeFileSync(join(OUT, `${LABEL}-result.json`), `${JSON.stringify(row, null, 1)}\n`);
await run.finish({ removed: row }).catch(() => undefined);
console.log(JSON.stringify(row, null, 1).slice(0, 4000));
process.exit(row.failure === null ? 0 : 1);
