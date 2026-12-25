// The new planner's everyday acts, weighed: choosing, moving one piece and half of the plan, turning, undo, choosing everything, typing a name card, saving it.
//   node acts.mjs --label=x --plans=dinner:195,theatre:229 [--cpu=4] [--repeat=3] [--profile] [--shot]
// Times are the page's own processor time in script, not the clock.
import { chromium, args, OUT, label, cpu, wait, r1, middle, span, results, save, browserArgs, newPage, mouse, slide, perMove, settled, made } from "./shared.mjs";
const browser = await chromium.launch({ channel: "chromium", headless: true, args: browserArgs }); const repeat = Number(args.repeat ?? 3);
for (const plan of (args.plans ?? "dinner:22").split(",")) {
  const row = { plan, cpu }; results.push(row); const tab = await newPage(browser, plan); const { page } = tab; const said = [];
  const step = async (name, what) => { try { row[name] = await what(); } catch (error) { row[name] = { failed: String(error.message ?? error).slice(0, 300) }; console.log(`${label} ${plan} ${name} FAILED: ${row[name].failed}`); } save(); return row[name]; };
  const keys = async (k) => { await page.keyboard.press(k); };
  const state = () => page.evaluate(() => window.__lab.state());
  const act = async (what) => { const one = await tab.during(async () => { await what(); await wait(60); await tab.quiet(); }); return { ...settled(one), got: one.got }; };
  const drag = async (hold, moves, profile) => {
    // hold = { i, at, dx, dz }: pressed at `at`, led round a loop and let go dx, dz metres from where it stood.
    const was = await page.evaluate((i) => window.__lab.place(i), hold.i); const end = await page.evaluate(({ i, at, dx, dz }) => window.__lab.away(i, at, dx, dz), hold);
    await mouse(tab, "mouseMoved", hold.at.x, hold.at.y, false); await wait(120);
    const press = await tab.during(async () => { await mouse(tab, "mousePressed", hold.at.x, hold.at.y, true); await wait(150); });
    let moved; const go = async () => { moved = await tab.during(() => slide(tab, hold.at, moves, true, end)); }; const seen = profile ? await tab.profiled(go) : (await go(), null);
    const held = (await state()).hand; const drop = await act(async () => { await mouse(tab, "mouseReleased", end.x, end.y, false); });
    const now = await page.evaluate((i) => window.__lab.place(i), hold.i); return { ...perMove(moved), got: undefined, held, press: r1(press.script), drop, from: was, to: now, stands: JSON.stringify(was) !== JSON.stringify(now), profile: seen };
  };
  try {
    row.open = await tab.open(); const w = await tab.weigh(); await tab.sweep(); const clean = await tab.weigh(); const s = await state();
    row.open = { ...row.open, script: r1(w.script), task: r1(w.task), heapMb: r1(clean.heap), nodes: clean.nodes, listeners: clean.listeners, longest: await page.evaluate(() => Math.max(0, ...window.__lab.long.map(([, d]) => d))), made: await page.evaluate(() => window.__lab.made), state: s, storedKb: r1((await page.evaluate((k) => localStorage.getItem(k)?.length ?? 0, made.key)) / 1024) };
    console.log(`${label} ${plan} x${cpu} open: there ${row.open.there} ms by the clock, script ${row.open.script}, longest ${row.open.longest}, heap ${row.open.heapMb} MB, items ${s.items}, linked ${s.linked}, refine ${s.refine}, software ${s.software}, shapes ${s.info.geometries}, pictures ${s.info.textures}, programs ${s.info.programs}, scene ${s.scene}, stored ${row.open.storedKb} kB`);
    if (args.shot) await page.screenshot({ path: `${OUT}/${label}-${plan.replaceAll(":", "-")}.png`, timeout: 60_000 }).catch((e) => console.log(`no picture: ${String(e).slice(0, 120)}`));
    const middleOf = { x: 720, y: 450 };
    await slide(tab, middleOf, 20, false); await tab.quiet();
    await step("hover", async () => perMove(await tab.during(() => slide(tab, middleOf, 60, false))));
    await step("still", async () => { const list = []; for (let i = 0; i < repeat; i += 1) list.push(await act(() => page.evaluate(() => { window.__studio.refresh(); }))); return list; });
    const kind = plan.startsWith("theatre") ? "chair" : "table"; let hold = await page.evaluate((k) => window.__lab.movable(k), kind); row.hold = hold;
    if (hold === null) throw new Error("no piece can be pressed");
    const back = () => { hold = { ...hold, dx: -hold.dx, dz: -hold.dz }; };
    const again = async () => { const at = await page.evaluate((i) => window.__lab.where(i), hold.i); if (at === null) throw new Error("the piece is out of reach"); hold = { ...hold, at }; };
    await step("warm", async () => { const d = await drag(hold, 25); back(); await again(); return { stands: d.stands }; }); // the first drag is not timed
    await step("one", async () => { const list = []; for (let i = 0; i < repeat; i += 1) { list.push(await drag(hold, 80)); if (list.at(-1).stands) back(); await again(); } return list; });
    if (args.profile) await step("oneProfile", async () => { const d = await drag(hold, 80, true); if (d.stands) back(); await again(); return d; });
    await step("undo", async () => { const list = []; for (let i = 0; i < repeat; i += 1) { const before = (await state()).history; const u = await act(() => keys("Control+z")); list.push({ ...u, before, after: (await state()).history }); } return list; });
    if (args.profile) await step("undoProfile", async () => { let u; const p = await tab.profiled(async () => { u = await act(() => keys("Control+z")); }); return { ...u, profile: p }; });
    await keys("Escape"); await tab.quiet();
    await step("choose", async () => { const list = []; for (let i = 0; i < repeat; i += 1) { const at = await page.evaluate((n) => window.__lab.where(n), hold.i); const c = await act(async () => { await mouse(tab, "mousePressed", at.x, at.y, true); await wait(40); await mouse(tab, "mouseReleased", at.x, at.y, false); }); const dialog = await page.evaluate(() => document.querySelector("dialog[open]")?.className ?? null); list.push({ ...c, chosen: (await state()).chosen, dialog }); if (dialog !== null) await keys("Escape"); await wait(100); await keys("Escape"); await tab.quiet(); } return list; });
    await step("half", async () => { const list = []; for (let i = 0; i < Math.min(2, repeat); i += 1) { const h = await page.evaluate(() => window.__lab.half()); if (h === null) throw new Error("no half"); await tab.quiet(); const d = await drag(i % 2 ? { ...h, dz: -h.dz } : h, 60); list.push({ ...d, chosen: h.chosen }); } return list; });
    if (args.profile) await step("halfProfile", async () => { const h = await page.evaluate(() => window.__lab.half()); await tab.quiet(); return { ...(await drag(h, 60, true)), chosen: h.chosen }; });
    await step("halfUndo", async () => act(() => keys("Control+z")));
    await keys("Escape"); await tab.quiet();
    if (!args.quick) await step("all", async () => { await page.evaluate(() => { document.getElementById("stage").focus({ preventScroll: true }); }); const a = await act(() => keys("Control+a")); const n = (await state()).chosen; await keys("Escape"); await tab.quiet(); return { ...a, chosen: n }; });
    if (!args.quick) await step("box", async () => { const f = await page.evaluate(() => window.__lab.floor()); if (f === null) throw new Error("no bare floor in view"); const b = await tab.during(async () => { await mouse(tab, "mousePressed", f.from.x, f.from.y, true); const began = Date.now(); for (let i = 1; i <= 60; i += 1) { void mouse(tab, "mouseMoved", f.from.x + (f.to.x - f.from.x) * i / 60, f.from.y + (f.to.y - f.from.y) * i / 60, true); const left = began + i * 16.7 - Date.now(); if (left > 0) await wait(left); } await mouse(tab, "mouseReleased", f.to.x, f.to.y, false); await wait(150); }); const n = (await state()).chosen; await keys("Escape"); await tab.quiet(); return { ...perMove(b), chosen: n }; });
    if (!args.quick) await step("turn", async () => { const t = await tab.during(async () => { await mouse(tab, "mousePressed", middleOf.x, middleOf.y, true, "right"); await slide(tab, middleOf, 60, true, middleOf, "right"); await mouse(tab, "mouseReleased", middleOf.x, middleOf.y, false, "right"); }); await tab.quiet(); await keys("0"); await wait(300); await tab.quiet(); return perMove(t); });
    if (kind === "table" && Number(plan.split(":")[1]) <= 880) await step("type", async () => {
      await page.evaluate(() => { document.getElementById("stage").focus({ preventScroll: true }); }); await keys("1"); await tab.quiet(); await page.locator("#cards").click({ timeout: 5000 }); await page.locator("#nc-name").waitFor({ timeout: 5000 }); await tab.quiet(); await page.locator("#nc-name").focus();
      const words = "Anna Example"; const typed = await tab.during(async () => { for (const c of words) { await page.keyboard.press(c === " " ? "Space" : c); await wait(70); } });
      const kept = await act(() => page.locator(".nc-submit").click({ timeout: 5000 })); const open = await page.evaluate(() => document.querySelector("dialog.nc[open]") !== null); if (open) { await keys("Escape"); await wait(200); await keys("Escape"); }
      return { perKey: r1(typed.script / words.length), taskPerKey: r1(typed.task / words.length), layoutPerKey: r1((typed.layout + typed.style) / words.length), save: kept, stillOpen: open, cards: await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes("cards/")).map((k) => localStorage.getItem(k).length)) };
    });
    row.end = await state(); row.toast = await page.evaluate(() => document.getElementById("toast")?.textContent ?? "");
    const o = (f) => span((Array.isArray(row.one) ? row.one : []).map(f)), h = (f) => span((Array.isArray(row.half) ? row.half : []).map(f)), u = (f) => span((Array.isArray(row.undo) ? row.undo : []).map(f));
    console.log(`${label} ${plan} x${cpu} acts: nothing held ${row.hover.msPerMove} ms a move (${row.hover.frames} frames); one ${kind} ${o((d) => d.msPerMove)} a move, handler ${o((d) => d.handlerPerMove)}, a frame ${o((d) => d.msPerFrame)}, ${o((d) => d.moves)} of 80 moves, ${o((d) => d.drawsPerFrame)} draws, ${o((d) => Math.round(d.trianglesPerFrame / 1000))} k triangles, stands ${Array.isArray(row.one) ? row.one.map((d) => d.stands) : "-"}; let go: handler ${o((d) => d.drop.handler)}, first frame ${o((d) => d.drop.firstFrame)}, then ${o((d) => d.drop.laterFrames)} frames ${o((d) => d.drop.laterMs)}`);
    console.log(`${label} ${plan} x${cpu}: half ${h((d) => d.msPerMove)} a move (${h((d) => d.chosen)} chosen, handler ${h((d) => d.handlerPerMove)}, stands ${Array.isArray(row.half) ? row.half.map((d) => d.stands) : "-"}), its drop ${h((d) => d.drop.handler)}; undo handler ${u((d) => d.handler)}, first frame ${u((d) => d.firstFrame)}, then ${u((d) => d.laterMs)}; half back ${row.halfUndo?.handler} + ${row.halfUndo?.firstFrame}; choose ${span((Array.isArray(row.choose) ? row.choose : []).map((c) => c.handler + c.firstFrame))}; all ${row.all?.handler} + ${row.all?.firstFrame} (${row.all?.chosen}); box ${row.box?.msPerMove} a move (${row.box?.chosen}); turn ${row.turn?.msPerFrame} a frame; still ${span((Array.isArray(row.still) ? row.still : []).map((c) => c.firstFrame))} then ${span((Array.isArray(row.still) ? row.still : []).map((c) => c.laterMs))}; a key ${row.type?.perKey}, cards saved ${row.type?.save?.handler}`);
    const pass = (x) => Object.entries(x ?? {}).filter(([, v]) => v[0] > 0).map(([k, v]) => `${k} ${v[0]} draws ${v[1]}k ${v[2]} ms`).join(", "); const last = Array.isArray(row.one) ? row.one.at(-1) : null;
    if (last) console.log(`   a drag frame: ${pass(last.passes)}\n   the frame after letting go: ${pass(last.drop.firstPasses)}\n   a still frame: ${pass(last.drop.laterPasses)}`);
    for (const p of ["oneProfile", "halfProfile", "undoProfile"]) if (row[p]?.profile) console.log(`   ${p} (${row[p].moves ?? 1} moves, busy ${row[p].profile.busy}): ${row[p].profile.whole.slice(0, 26).map(([k, v]) => `${k} ${v}`).join(" | ")}`);
  } catch (error) { row.failed = String(error.stack ?? error).slice(0, 900); console.log(`${label} ${plan} FAILED: ${row.failed.slice(0, 600)}`); row.where = await page.evaluate(() => ({ busy: document.getElementById("busy")?.textContent?.trim().slice(0, 200), hidden: document.getElementById("busy")?.hidden, toast: document.getElementById("toast")?.textContent, studio: !!window.__studio })).catch(() => null); console.log(`   ${JSON.stringify(row.where)}`); await page.screenshot({ path: `${OUT}/${label}-${plan.replaceAll(":", "-")}-failed.png`, timeout: 30_000 }).catch(() => undefined); }
  row.faults = tab.faults; if (tab.faults.length) console.log(`   said: ${tab.faults.join(" | ").slice(0, 700)}`); row.missed = await (await fetch(`${args.site ?? "http://127.0.0.1:5700"}/__missed`)).json().catch(() => null);
  save(); await tab.context.close();
}
await browser.close(); save();
