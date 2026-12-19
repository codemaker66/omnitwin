// The note and dressing fields of a chosen table, as venue staff see them: words typed in the note and the chair style,
// another table chosen straight from the chair style field, then the first table chosen again. At 1366 by 641 with a
// mouse (tables chosen in the list), and at 390 by 844 with a finger (tables chosen by a tap in the room).
import { photograph, roundsOfTen, PLAN } from "./frames-lib.mjs";

// The shared library has one name in the lane and another beside this file.
const { DEVICES } = await import("./planner-lib.mjs").catch(() => import("./qol-lib.mjs"));
DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 } };
const NOTE = "One guest uses a wheelchair: leave the seat nearest the door free, and keep the aisle clear.";
const CHAIR = "Chiavari gold, ivory pads";
// The room's middle row, clear of every door, so that no notice about a door stands in the frames. The tables are the
// plain round table under a white cloth: the catalogue's table that comes with its cloth has no chair style field.
const PLAIN_ROUND = "a1ef4d89-7786-5878-bee1-87b3fac28200";
const tables = () => roundsOfTen(8, PLAN).filter((one) => Number(one.metadata.groupId.split("-").pop()) >= 4)
  .map((one, index) => (index % 11 === 0 ? { ...one, assetDefinitionId: PLAIN_ROUND, metadata: { ...one.metadata, clothed: true, clothStyle: "white" } } : one));
// The record of what staff change, sent after each change.
const answers = { [`POST /configurations/${PLAN}/actions`]: { json: { data: { accepted: 1, duplicates: 0 } } } };

/** What the fields hold, and what the stand-in has been sent for the table the words were typed on. */
async function read(shot, section) {
  const stored = [...shot.api.layouts.get(PLAN).objects].filter((one) => (one.metadata?.notes ?? "") !== "" || (one.metadata?.chairStyle ?? null) !== null);
  return {
    note: await section.getByRole("textbox", { name: "Note for the hallkeeper" }).inputValue(),
    chair: await section.getByLabel("Chair style").inputValue(),
    status: (await section.getByTestId("object-note-status").innerText()).trim(),
    stored: stored.map((one) => ({ id: one.id.slice(-4), note: (one.metadata.notes ?? "").length, chair: one.metadata.chairStyle ?? null })),
  };
}

/** Drawn in software, the room shows a new choice some time after the panel does: it is given until it has drawn since the
 *  last click or tap, and then nothing has moved for three seconds (which is also time enough for the save). */
async function drawn(shot) {
  const ok = await shot.page.waitForFunction(() => {
    const clicks = window.__qol.inputs.filter((one) => one.type === "pointerdown");
    return window.__qol.draws.some((at) => at > clicks[clicks.length - 1].at);
  }, null, { timeout: 20000, polling: 250 }).then(() => true, () => false);
  const still = await shot.run.settle(3000, 30000);
  if (!ok || !still) console.log(`    the room: drawn since the last click ${String(ok)}, at rest ${String(still)}`);
}

/** One frame with the foot of the fields in view, and one more with the chair style where it did not fit. */
async function fields(shot, name, panel, section, facts) {
  await drawn(shot);
  await panel.evaluate((node) => { node.scrollTop = node.scrollHeight; });
  await shot.take(name, { panel, facts: { ...facts, ...await read(shot, section) } });
  const chair = section.getByLabel("Chair style");
  const [inside, field] = [await panel.boundingBox(), await chair.boundingBox()];
  if (field.y - 20 >= inside.y) return;
  await chair.evaluate((node) => { node.closest("label").scrollIntoView({ block: "center" }); });
  await shot.take(`${name}-chair`, { panel, facts: { chair: await chair.inputValue() } });
}

/** Opens the fields if they are folded away; says whether they were. */
async function unfold(panel) {
  const summary = panel.getByText("Notes and styling details").first();
  await summary.waitFor({ state: "visible", timeout: 20000 });
  const folded = !(await summary.evaluate((node) => node.parentElement.open));
  if (folded) await summary.click();
  return folded;
}

async function typeWords(page, section) {
  await section.getByRole("textbox", { name: "Note for the hallkeeper" }).click();
  await page.keyboard.type(NOTE, { delay: 15 });
  await section.getByLabel("Chair style").click();
  await page.keyboard.type(CHAIR, { delay: 15 });
}

/** The new code must show the words again; the old code's answer is only recorded. */
function mustHoldTheWords(session, held) {
  if (session.label === "after" && (held.note !== NOTE || held.chair !== CHAIR)) throw new Error(`the words did not come back: ${JSON.stringify(held)}`);
}

await photograph(async (session) => {
  const objects = tables();
  await session.open({ name: "note-1366x641", as: "staff", viewport: [1366, 641], objects, answers }, async (shot) => {
    const { page } = shot;
    const [first, second] = objects.filter((one) => one.assetDefinitionId === objects[0].assetDefinitionId).map((one) => one.id);
    const choose = (id) => page.locator(`.reference-tree-item[data-furniture-id="${id}"]`).click();
    const panel = page.locator(".reference-inspector-dock");
    const section = panel.getByRole("region", { name: "Dressing and note for the hallkeeper" });
    await page.getByText("No room phases this day").first().waitFor({ state: "visible", timeout: 20000 });
    await choose(first);
    await unfold(panel);
    await typeWords(page, section);
    await fields(shot, "note-1366x641-1-typed", panel, section, {});
    await section.getByLabel("Chair style").click();
    await choose(second);
    const folded = await unfold(panel);
    const other = await read(shot, section);
    if (other.note !== "" || other.chair !== "") throw new Error(`the other table shows words: ${JSON.stringify(other)}`);
    await fields(shot, "note-1366x641-2-another-table", panel, section, { foldedAgain: folded });
    await choose(first);
    const foldedAgain = await unfold(panel);
    mustHoldTheWords(session, await read(shot, section));
    await fields(shot, "note-1366x641-3-chosen-again", panel, section, { foldedAgain });
  });

  await session.open({ name: "note-390x844", as: "staff", device: "phone-390", objects, answers }, async (shot) => {
    const { page } = shot;
    const panel = page.getByTestId("mobile-object-sheet");
    const section = panel.getByRole("region", { name: "Dressing and note for the hallkeeper" });
    /** Places in the room with nothing over them, the middle of the window first. */
    const open = () => page.evaluate(() => {
      const found = [];
      for (let y = 20; y < innerHeight; y += 36) for (let x = 15; x < innerWidth; x += 36) if (document.elementFromPoint(x, y)?.tagName === "CANVAS") found.push({ x, y });
      return found.sort((a, b) => Math.hypot(a.x - innerWidth / 2, a.y - innerHeight * 0.63) - Math.hypot(b.x - innerWidth / 2, b.y - innerHeight * 0.63));
    });
    const tapped = [];
    /** Taps about the room until `wanted` is true of the table that is then chosen. */
    const find = async (wanted) => {
      const tried = new Set();
      for (let taps = 1; taps <= 60; taps += 1) {
        const at = (await open()).find((one) => !tried.has(`${one.x},${one.y}`));
        if (at === undefined) break;
        tried.add(`${at.x},${at.y}`);
        await page.touchscreen.tap(at.x, at.y);
        tapped.push(at);
        // The card of a chosen table, or a second and a half with none.
        await page.waitForTimeout(500);
        if (!(await panel.waitFor({ state: "visible", timeout: 1000 }).then(() => true, () => false))) continue;
        const folded = await unfold(panel);
        if ((await section.getByLabel("Chair style").count()) > 0 && await wanted()) return { at, taps, folded };
      }
      throw new Error(`no such table was found in ${String(tapped.length)} taps`);
    };
    const first = await find(async () => true);
    await drawn(shot);
    await shot.take("note-390x844-0-table-chosen", { panel, facts: { taps: first.taps } });
    await typeWords(page, section);
    await fields(shot, "note-390x844-1-typed", panel, section, {});
    // Straight from the chair style field to the room: the first tap is the way out of the fields.
    await section.getByLabel("Chair style").click();
    const second = await find(async () => (await read(shot, section)).note === "");
    await fields(shot, "note-390x844-2-another-table", panel, section, { taps: second.taps, foldedAgain: second.folded });
    // Back to the first table, where it was tapped before; the card is put away first if it stands over it.
    const over = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName !== "CANVAS", first.at);
    if (over) { await page.getByTestId("planner-toolbar").getByRole("button", { name: "Done", exact: true }).tap(); await panel.waitFor({ state: "hidden", timeout: 10000 }); }
    await page.waitForTimeout(900);
    await page.touchscreen.tap(first.at.x, first.at.y);
    await panel.waitFor({ state: "visible", timeout: 10000 });
    const foldedAgain = await unfold(panel);
    mustHoldTheWords(session, await read(shot, section));
    await fields(shot, "note-390x844-3-chosen-again", panel, section, { cardPutAwayFirst: over, foldedAgain });
  });
});
