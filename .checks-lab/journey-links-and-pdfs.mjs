// A guest's view-only links and PDF, as the guest sees them and as a keyboard moves through them: the list of working
// links (two made in the same minute), stopping one by the keyboard (Escape on the question keeps it, and the panel
// stays; while the stop goes the keyboard stays on that row's Stop; afterwards it is on the line that says what happened,
// and Tab from that line goes on inside the panel), a link made by Enter (the keyboard stays on Make while it works,
// then goes to Copy again), a copy the browser refuses, a make whose answer never came, a make the limit of five refuses
// and a stop after it (the refusal goes), the PDF prepared by Enter (the keyboard stays on Prepare, Tab reaches Cancel,
// Cancel gives it back, a ready file takes it), and on the desk a PDF drawn while the planner's Save meets another tab's
// newer layout (no file is offered). At a 1366 laptop's
// window (the Share lens) and on a 390 by 844 phone (the "Send your plan" sheet). Taken on the code before the change
// too, so the new parts are looked for with count(), never waited for, and the facts are only checked after.
import { photograph, roundsOfTen, PLAN } from "./frames-lib.mjs";
const { DEVICES } = await import("./planner-lib.mjs");

DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 } };
const SIZES = [["desk", { viewport: [1366, 641] }], ["phone", { device: "phone-390" }]];

const link = (n, prefix, createdAt) => ({
  id: `00000000-0000-4000-8000-00000000c00${String(n)}`, prefix, createdAt,
  expiresAt: new Date(Date.parse(createdAt) + 30 * 86_400_000).toISOString(), timezone: "Europe/London",
});
// Two made in the same minute, as a double press or a lost answer leaves them, and an older one.
const WORKING = [
  link(1, "Qm9va2lu", "2026-12-19T18:42:31.000Z"),
  link(2, "Zx81aB2c", "2026-12-19T18:42:07.000Z"),
  link(3, "Hf3kLm9Q", "2026-12-17T09:15:00.000Z"),
];
const TOKEN = "Qm9va2luZ3NBcmVOb3RUb2tlbnNCdXRUaGlzSXNPbmV";
const MADE = { ...link(4, TOKEN.slice(0, 8), "2026-12-19T19:05:12.000Z"), token: TOKEN };
const LIST = { "GET /public/configurations/*/view-tokens": { json: { data: WORKING } } };
/** The five a plan may have, oldest last. */
const FIVE = [...WORKING, link(5, "Pq7rSt8u", "2026-12-16T11:20:00.000Z"), link(6, "Vw2xYz3a", "2026-12-15T08:05:00.000Z")];
const PDF_HELD_MS = 20_000;
/** Long enough to press the planner's Save while the PDF is drawn. */
const CLASH_HELD_MS = 6_000;
/** Long enough to look at the keyboard while the work goes on. */
const SLOW_MS = 2_500;

const text = async (locator) => ((await locator.count()) > 0 ? (await locator.first().innerText()).replace(/\s+/gu, " ").trim() : null);
const into = async (locator) => { await locator.first().evaluate((node) => { node.scrollIntoView({ block: "center" }); }); };

/** Where the keyboard is, as the browser itself has it: the control's name, and whether it is inside the panel. */
const keyboard = (page, panel) => panel.evaluate((root) => {
  const at = document.activeElement;
  if (at === null || at === document.body) return { on: "the bare page", inside: false };
  const name = at.getAttribute("aria-label") ?? at.getAttribute("data-testid") ?? (at.textContent ?? "").replace(/\s+/gu, " ").trim().slice(0, 60);
  return { on: name, inside: root.contains(at) };
});

/** How a button says it is at work, and how it looks. */
const busyLooks = (locator) => locator.evaluate((node) => ({
  busy: node.getAttribute("aria-busy"), takesNoPress: node.getAttribute("aria-disabled"), switchedOff: node.hasAttribute("disabled"),
  opacity: getComputedStyle(node).opacity, cursor: getComputedStyle(node).cursor,
}));

await photograph(async (session) => {
  const after = session.label === "after";
  const expect = (what, seen, wanted) => {
    if (after && JSON.stringify(seen) !== JSON.stringify(wanted)) throw new Error(`${what} reads ${JSON.stringify(seen)}, not ${JSON.stringify(wanted)}`);
  };
  for (const [size, window] of SIZES) {
    /** The Share lens on a desk, the "Send your plan" sheet on a phone. */
    const openPanel = async (page) => {
      if (size === "desk") {
        await page.getByTestId("cockpit-rail").getByRole("button", { name: "Share", exact: true }).click();
        const panel = page.getByTestId("share-lens-panel");
        await panel.waitFor({ state: "visible", timeout: 20000 });
        return panel;
      }
      await page.getByRole("button", { name: "Send your plan" }).click();
      const panel = page.getByRole("dialog", { name: "Send your plan" });
      await panel.waitFor({ state: "visible", timeout: 20000 });
      return panel;
    };
    const screen = (name, answers, work) => session.open({
      name: `links-${size}-${name}`, as: "visitor", ...window, objects: roundsOfTen(6, PLAN), answers,
    }, work);

    // The working links, then stopping one, by the keyboard.
    await screen("stop", { ...LIST, "POST /public/configurations/*/view-tokens/*/revoke": { status: 204, delayMs: SLOW_MS } }, async (shot) => {
      const { page } = shot;
      const panel = await openPanel(page);
      const list = panel.getByTestId("visitor-link-list");
      await list.waitFor({ state: "visible", timeout: 20000 });
      const rows = list.getByRole("listitem");
      const rowWords = async () => (await rows.allInnerTexts()).map((row) => row.replace(/\s+/gu, " ").trim());
      await into(list);
      const facts = { rows: await rowWords() };
      expect("the first row", facts.rows[0], "Made 19 Dec, 18:42:31 · works until 18 January 2027 Stop");
      expect("the third row", facts.rows[2], "Made 17 Dec, 09:15 · works until 16 January 2027 Stop");
      await shot.take(`links-${size}-list`, { panel, facts });

      await rows.nth(1).getByTestId("visitor-link-stop").focus();
      await page.keyboard.press("Enter");
      const asked = panel.getByRole("group", { name: "Stop this link? Whoever has it can no longer open the plan." });
      if ((await asked.count()) === 0) {
        if (after) throw new Error("Stop did not ask first");
        // Where Stop does not ask, it has stopped the link: its answer comes before the page is closed.
        await page.waitForTimeout(SLOW_MS + 1000);
        return;
      }
      await into(asked);
      const question = { asked: await text(asked), keyboard: await keyboard(page, panel) };
      expect("the keyboard on the question", question.keyboard, { on: "Keep it", inside: true });
      await shot.take(`links-${size}-asking`, { panel, facts: question });

      // Escape answers "Keep it" and goes no further: the panel (on a phone, the sheet) stays open.
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
      const kept = { asking: await asked.count(), panelOpen: await panel.isVisible(), keyboard: await keyboard(page, panel), rows: await rowWords() };
      expect("the question after Escape", kept.asking, 0);
      expect("the panel after Escape", kept.panelOpen, true);
      expect("the keyboard after Escape", kept.keyboard, { on: "Stop the link made 19 Dec, 18:42:07", inside: true });
      await shot.take(`links-${size}-kept`, { panel, facts: kept });

      // Asked again, and answered "Stop it", all by the keyboard: Enter, Shift Tab back to "Stop it", Enter.
      await page.keyboard.press("Enter");
      await asked.waitFor({ state: "visible", timeout: 5000 });
      await page.keyboard.press("Shift+Tab");
      const onStopIt = await keyboard(page, panel);
      expect("the keyboard before stopping", onStopIt, { on: "Stop it", inside: true });
      await page.keyboard.press("Enter");
      await page.waitForTimeout(400);
      const busy = rows.nth(1).getByTestId("visitor-link-stop");
      const stopping = {
        keyboard: await keyboard(page, panel),
        looks: (await busy.count()) > 0 ? await busyLooks(busy) : null,
        others: (await rows.nth(0).getByTestId("visitor-link-stop").count()) > 0 ? await busyLooks(rows.nth(0).getByTestId("visitor-link-stop")) : null,
      };
      expect("the keyboard while the link stops", stopping.keyboard, { on: "Stopping the link made 19 Dec, 18:42:07", inside: true });
      expect("the stopping row's Stop", stopping.looks?.switchedOff, false);
      expect("the busy Stop that has the keyboard, undimmed", stopping.looks?.opacity, "1");
      expect("another row's Stop while one stops", stopping.others?.takesNoPress, "true");
      expect("another row's Stop, dimmed as before", stopping.others?.opacity, "0.6");
      await shot.take(`links-${size}-stopping`, { panel, facts: stopping });

      const note = panel.getByTestId("visitor-link-stop-note");
      await note.waitFor({ state: "visible", timeout: 20000 });
      await page.waitForTimeout(300);
      const stopped = {
        note: await text(note),
        rows: await rowWords(),
        keyboard: await keyboard(page, panel),
        spoken: await text(panel.getByTestId("visitor-link").locator("[role=status]")),
        ring: await note.evaluate((node) => `${getComputedStyle(node).outlineStyle} ${getComputedStyle(node).outlineOffset}`),
      };
      expect("the line after stopping", stopped.note, "Stopped the link made 19 Dec, 18:42:07. Anyone holding it now sees that it no longer works.");
      expect("the link left", stopped.rows[0], "Made 19 Dec, 18:42:31 · works until 18 January 2027 Stop");
      expect("the keyboard after stopping", stopped.keyboard, { on: "visitor-link-stop-note", inside: true });
      expect("the polite region after stopping", stopped.spoken, "");
      await shot.take(`links-${size}-stopped`, { panel, facts: stopped });

      // Tab from that line: on a phone the sheet is a dialog, and the keyboard must not leave it for the page behind.
      await page.keyboard.press("Tab");
      await page.waitForTimeout(200);
      const next = { keyboard: await keyboard(page, panel) };
      expect("the keyboard after Tab from the line", next.keyboard, { on: "visitor-link-make", inside: true });
      await shot.take(`links-${size}-tab-from-the-line`, { panel, facts: next });
    });

    // A link made by Enter, where the browser copies it.
    await screen("make", {
      ...LIST, "POST /public/configurations/*/view-tokens": { status: 201, json: { data: MADE }, delayMs: SLOW_MS },
    }, async (shot) => {
      const { page } = shot;
      await page.evaluate(() => {
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.resolve() } });
      });
      const panel = await openPanel(page);
      await panel.getByTestId("visitor-link-list").waitFor({ state: "visible", timeout: 20000 });
      const make = panel.getByTestId("visitor-link-make");
      await into(make);
      await make.focus();
      await page.keyboard.press("Enter");
      await page.waitForTimeout(500);
      const making = { words: await text(make), keyboard: await keyboard(page, panel), looks: await busyLooks(make) };
      expect("the keyboard while the link is made", making.keyboard, { on: "visitor-link-make", inside: true });
      expect("Make while it works", making.looks.switchedOff, false);
      expect("Make while it works, with the keyboard, undimmed", making.looks.opacity, "1");
      await shot.take(`links-${size}-making`, { panel, facts: making });

      const result = panel.getByTestId("visitor-link-result");
      await result.waitFor({ state: "visible", timeout: 20000 });
      await page.waitForTimeout(300);
      await into(result);
      const made = { label: await text(result.locator("span").first()), keyboard: await keyboard(page, panel) };
      expect("the keyboard once the link is made", made.keyboard, { on: "visitor-link-copy", inside: true });
      await shot.take(`links-${size}-made`, { panel, facts: made });
    });

    // A link made where the browser will not copy.
    await screen("copy", {
      ...LIST, "POST /public/configurations/*/view-tokens": { status: 201, json: { data: MADE } },
    }, async (shot) => {
      const { page } = shot;
      await page.evaluate(() => {
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: { writeText: () => Promise.reject(new DOMException("Write permission denied.", "NotAllowedError")) },
        });
      });
      const panel = await openPanel(page);
      await panel.getByTestId("visitor-link-list").waitFor({ state: "visible", timeout: 20000 });
      await panel.getByTestId("visitor-link-make").click();
      const result = panel.getByTestId("visitor-link-result");
      await result.waitFor({ state: "visible", timeout: 20000 });
      await into(result);
      const refused = panel.getByTestId("visitor-link-copy-refused");
      const until = panel.getByTestId("visitor-link-until");
      await page.waitForTimeout(300);
      const looks = (locator) => locator.evaluate((node) => {
        const style = getComputedStyle(node);
        return `${style.color} ${style.fontSize}`;
      });
      const facts = {
        label: await text(result.locator("span").first()),
        refused: await text(refused),
        until: await text(until),
        selected: await panel.getByTestId("visitor-link-url").evaluate((field) => document.activeElement === field
          && field.selectionStart === 0 && field.selectionEnd === field.value.length),
        direction: await panel.getByTestId("visitor-link-url").evaluate((field) => field.selectionDirection),
        scrolledFrom: await panel.getByTestId("visitor-link-url").evaluate((field) => field.scrollLeft),
        refusedLooks: (await refused.count()) > 0 ? await looks(refused) : null,
        untilLooks: await looks(until),
      };
      expect("the refused copy", facts.refused, `The browser did not allow copying. The link is selected: ${size === "desk" ? "press Ctrl C to copy it." : "copy it from the box."}`);
      expect("the link selected", facts.selected, true);
      expect("the selection's direction", facts.direction, "backward");
      expect("the box's start in view", facts.scrolledFrom, 0);
      await shot.take(`links-${size}-copy-refused`, { panel, facts });
    });

    // A make whose answer never came, pressed by Enter: the link may exist, and the list is read again.
    await screen("no-answer", {
      ...LIST, "POST /public/configurations/*/view-tokens": { status: 502 },
    }, async (shot) => {
      const { page } = shot;
      const panel = await openPanel(page);
      await panel.getByTestId("visitor-link-list").waitFor({ state: "visible", timeout: 20000 });
      const make = panel.getByTestId("visitor-link-make");
      await make.focus();
      await page.keyboard.press("Enter");
      const error = panel.getByTestId("visitor-link-error");
      await error.waitFor({ state: "visible", timeout: 20000 });
      await page.waitForTimeout(800);
      await into(error);
      const facts = {
        error: await text(error),
        mayBeListed: await text(panel.getByTestId("visitor-link-may-be-listed")),
        button: await text(make),
        keyboard: await keyboard(page, panel),
      };
      expect("the alert when no answer came", facts.error, "No link came back. Check the connection and try again.");
      expect("the line after it", facts.mayBeListed, "If one was made, it is listed below, where you can stop it.");
      expect("the keyboard after the refusal", facts.keyboard, { on: "visitor-link-make", inside: true });
      await shot.take(`links-${size}-no-answer`, { panel, facts });
    });

    // Five working links, a make the limit refuses, and one of the five stopped by the keyboard, as the refusal asks:
    // the refusal goes with it, and Make is offered again.
    await screen("limit", {
      "GET /public/configurations/*/view-tokens": { json: { data: FIVE } },
      "POST /public/configurations/*/view-tokens": { status: 409, json: { error: "This plan already has 5 working view-only links", code: "VIEW_LINK_LIMIT", details: { limit: 5 } } },
      "POST /public/configurations/*/view-tokens/*/revoke": { status: 204 },
    }, async (shot) => {
      const { page } = shot;
      const panel = await openPanel(page);
      const list = panel.getByTestId("visitor-link-list");
      await list.waitFor({ state: "visible", timeout: 20000 });
      const rows = list.getByRole("listitem");
      const make = panel.getByTestId("visitor-link-make");
      const error = panel.getByTestId("visitor-link-error");
      await into(make);
      await make.focus();
      await page.keyboard.press("Enter");
      await error.waitFor({ state: "visible", timeout: 20000 });
      await page.waitForTimeout(500);
      await into(error);
      const refused = { error: await text(error), button: await text(make), rows: await rows.count(), keyboard: await keyboard(page, panel) };
      expect("the limit's refusal", refused.error, "This plan already has five working links. Stop one below to make another.");
      expect("the working links", refused.rows, 5);
      await shot.take(`links-${size}-limit`, { panel, facts: refused });

      // Enter on the oldest link's Stop; where Stop asks, Shift Tab to "Stop it" and Enter.
      await rows.nth(4).getByTestId("visitor-link-stop").focus();
      await page.keyboard.press("Enter");
      const asked = panel.getByRole("group", { name: "Stop this link? Whoever has it can no longer open the plan." });
      await page.waitForTimeout(300);
      if ((await asked.count()) > 0) {
        await page.keyboard.press("Shift+Tab");
        await page.keyboard.press("Enter");
      }
      await page.waitForTimeout(1200);
      await into(list);
      const stopped = {
        note: await text(panel.getByTestId("visitor-link-stop-note")),
        error: await text(error),
        button: await text(make),
        rows: await rows.count(),
        keyboard: await keyboard(page, panel),
      };
      expect("the line after the stop", stopped.note, "Stopped the link made 15 Dec, 08:05. Anyone holding it now sees that it no longer works.");
      expect("the refusal after a stop", stopped.error, null);
      expect("Make after a stop", stopped.button, "Copy a view-only link");
      expect("the working links after a stop", stopped.rows, 4);
      expect("the keyboard after the stop", stopped.keyboard, { on: "visitor-link-stop-note", inside: true });
      await shot.take(`links-${size}-limit-stopped`, { panel, facts: stopped });
    });

    // On the desk only: the Share lens leaves the planner's Save in reach, so a Save pressed while the PDF is drawn can
    // meet another tab's newer layout. (On a phone the "Send your plan" sheet covers the planner, so nothing can.)
    if (size === "desk") {
      await screen("pdf-clash", { ...LIST }, async (shot) => {
        const { page } = shot;
        await page.route(/\/public\/configurations\/[^/]+\/plan\.pdf$/u, async (route) => {
          await new Promise((wake) => { setTimeout(wake, CLASH_HELD_MS); });
          await route.fulfill({ status: 200, contentType: "application/pdf", headers: { "access-control-allow-origin": "*" }, body: "%PDF-1.4\n%%EOF\n" });
        });
        const panel = await openPanel(page);
        const prepare = panel.getByTestId("visitor-pdf-prepare");
        await into(prepare);
        // Once the PDF is being drawn, not before: a clash met before it is asked for is the other path.
        const drawing = page.waitForRequest(/\/public\/configurations\/[^/]+\/plan\.pdf$/u, { timeout: 30000 });
        await prepare.click();
        await drawing;
        // Another tab moves a table and saves this plan meanwhile, so the next save of this tab's meets a newer layout.
        const stored = shot.api.layouts.get(PLAN);
        stored.revision += 1;
        stored.objects = stored.objects.map((piece, at) => (at === 0 ? { ...piece, positionX: (Number(piece.positionX) + 2).toFixed(3) } : piece));
        await page.locator("header.reference-room-header button.reference-save").click();
        await panel.locator("[data-testid=visitor-pdf-error], [data-testid=visitor-pdf-download]").first().waitFor({ state: "visible", timeout: 20000 });
        await page.waitForTimeout(300);
        const facts = {
          error: await text(panel.getByTestId("visitor-pdf-error")),
          offered: (await panel.getByTestId("visitor-pdf-download").count()) > 0,
          saves: shot.api.log.filter((one) => one.method === "POST" && one.path.endsWith("/objects/batch")).map((one) => one.status),
        };
        expect("the PDF after a clash met while it was drawn", facts.error, "This layout was changed in another tab, so a PDF can't show what is on your screen until that is settled.");
        expect("the file offered", facts.offered, false);
        await shot.take(`pdf-${size}-clash`, { panel, facts });
      });
    }

    // The PDF prepared by Enter, with its Cancel reached by Tab, and the panel after Cancel.
    await screen("pdf", { ...LIST, "GET /public/configurations/*/plan.pdf": { delayMs: PDF_HELD_MS } }, async (shot) => {
      const { page } = shot;
      const panel = await openPanel(page);
      const prepare = panel.getByTestId("visitor-pdf-prepare");
      await into(prepare);
      await prepare.focus();
      await page.keyboard.press("Enter");
      const pressed = Date.now();
      await panel.getByText("Preparing the PDF…").first().waitFor({ state: "visible", timeout: 10000 });
      await page.waitForTimeout(300);
      const cancel = panel.getByTestId("visitor-pdf-cancel");
      const facts = { button: await text(prepare), cancel: await text(cancel), keyboard: await keyboard(page, panel), looks: await busyLooks(prepare) };
      expect("Cancel", facts.cancel, "Cancel");
      expect("the keyboard while the PDF is prepared", facts.keyboard, { on: "visitor-pdf-prepare", inside: true });
      expect("Prepare while it works", facts.looks.switchedOff, false);
      expect("Prepare while it works, with the keyboard, undimmed", facts.looks.opacity, "1");
      await shot.take(`pdf-${size}-preparing`, { panel, facts });
      await page.keyboard.press("Tab");
      const onCancel = { keyboard: await keyboard(page, panel) };
      expect("the keyboard after Tab", onCancel.keyboard, { on: "Cancel preparing the PDF", inside: true });
      await shot.take(`pdf-${size}-tab-to-cancel`, { panel, facts: onCancel });
      if ((await cancel.count()) > 0 && onCancel.keyboard.on === "Cancel preparing the PDF") {
        await page.keyboard.press("Enter");
      } else if ((await cancel.count()) > 0) {
        await cancel.click();
      }
      await page.waitForTimeout(300);
      const back = {
        button: await text(prepare),
        keyboard: await keyboard(page, panel),
        consequence: await text(panel.getByTestId("visitor-pdf-consequence")),
      };
      expect("the button after Cancel", back.button, "Prepare the PDF");
      expect("the keyboard after Cancel", back.keyboard, { on: "visitor-pdf-prepare", inside: true });
      await shot.take(`pdf-${size}-cancelled`, { panel, facts: back });
      // The held answer goes while the page is still open.
      await page.waitForTimeout(Math.max(0, PDF_HELD_MS + 1500 - (Date.now() - pressed)));
    });

    // A PDF that is made: the file takes Prepare's place, and the keyboard goes to its first offer.
    await screen("pdf-ready", { ...LIST }, async (shot) => {
      const { page } = shot;
      // Answered here, before the stand-in, which answers only in JSON: a small PDF, after a moment.
      await page.route(/\/public\/configurations\/[^/]+\/plan\.pdf$/u, async (route) => {
        await new Promise((wake) => { setTimeout(wake, SLOW_MS); });
        await route.fulfill({ status: 200, contentType: "application/pdf", headers: { "access-control-allow-origin": "*" }, body: "%PDF-1.4\n%%EOF\n" });
      });
      const panel = await openPanel(page);
      const prepare = panel.getByTestId("visitor-pdf-prepare");
      await into(prepare);
      await prepare.focus();
      await page.keyboard.press("Enter");
      const offer = panel.getByTestId("visitor-pdf-download");
      await offer.waitFor({ state: "visible", timeout: 20000 });
      await page.waitForTimeout(300);
      const shares = (await panel.getByTestId("visitor-pdf-share").count()) > 0;
      const ready = { shares, keyboard: await keyboard(page, panel), file: await text(panel.getByTestId("visitor-pdf-file")) };
      expect("the keyboard once the PDF is ready", ready.keyboard, { on: shares ? "visitor-pdf-share" : "visitor-pdf-download", inside: true });
      await shot.take(`pdf-${size}-ready`, { panel, facts: ready });
    });
  }
});
