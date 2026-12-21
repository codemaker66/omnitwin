// A guest's view-only links and PDF, as the guest sees them: the list of working links (two made in the same minute),
// stopping one (Escape on the question keeps it, and the panel stays), a copy the browser refuses, a make whose answer
// never came, and the PDF being prepared with its Cancel. At a 1366 laptop's window (the
// Share lens) and on a 390 by 844 phone (the "Send your plan" sheet). Taken on the code before the change too, so the
// new parts are looked for with count(), never waited for.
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
const PDF_HELD_MS = 20_000;

const text = async (locator) => ((await locator.count()) > 0 ? (await locator.first().innerText()).replace(/\s+/gu, " ").trim() : null);
const into = async (locator) => { await locator.first().evaluate((node) => { node.scrollIntoView({ block: "center" }); }); };

await photograph(async (session) => {
  const after = session.label === "after";
  const expect = (what, seen, wanted) => {
    if (after && seen !== wanted) throw new Error(`${what} reads ${JSON.stringify(seen)}, not ${JSON.stringify(wanted)}`);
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

    // The working links, then stopping one.
    await screen("stop", { ...LIST, "POST /public/configurations/*/view-tokens/*/revoke": { status: 204 } }, async (shot) => {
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

      await rows.nth(1).getByTestId("visitor-link-stop").click();
      const asked = panel.getByRole("group", { name: "Stop this link? Whoever has it can no longer open the plan." });
      if ((await asked.count()) > 0) {
        await into(asked);
        const question = { asked: await text(asked), focused: await page.evaluate(() => document.activeElement?.textContent ?? null) };
        expect("the answer the keyboard is on", question.focused, "Keep it");
        await shot.take(`links-${size}-asking`, { panel, facts: question });

        // Escape answers "Keep it" and goes no further: the panel (on a phone, the sheet) stays open.
        await page.keyboard.press("Escape");
        await page.waitForTimeout(300);
        const kept = {
          asking: await asked.count(),
          panelOpen: await panel.isVisible(),
          focused: await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? null),
          rows: await rowWords(),
        };
        expect("the question after Escape", kept.asking, 0);
        expect("the panel after Escape", kept.panelOpen, true);
        expect("the keyboard after Escape", kept.focused, "Stop the link made 19 Dec, 18:42:07");
        await shot.take(`links-${size}-kept`, { panel, facts: kept });

        await rows.nth(1).getByTestId("visitor-link-stop").click();
        await asked.getByRole("button", { name: "Stop it" }).click();
      } else if (after) {
        throw new Error("Stop did not ask first");
      }
      const note = panel.getByTestId("visitor-link-stop-note");
      await note.waitFor({ state: "visible", timeout: 20000 });
      await into(note);
      const stopped = {
        note: await text(note),
        rows: await rowWords(),
        focused: await page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? null),
        spoken: await text(panel.getByTestId("visitor-link").locator("[role=status]")),
      };
      expect("the line after stopping", stopped.note, "Stopped the link made 19 Dec, 18:42:07. Anyone holding it now sees that it no longer works.");
      expect("the link left", stopped.rows[0], "Made 19 Dec, 18:42:31 · works until 18 January 2027 Stop");
      expect("the keyboard after stopping", stopped.focused, "visitor-link-stop-note");
      expect("the polite region after stopping", stopped.spoken, "");
      await shot.take(`links-${size}-stopped`, { panel, facts: stopped });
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

    // A make whose answer never came: the link may exist, and the list is read again.
    await screen("no-answer", {
      ...LIST, "POST /public/configurations/*/view-tokens": { status: 502 },
    }, async (shot) => {
      const { page } = shot;
      const panel = await openPanel(page);
      await panel.getByTestId("visitor-link-list").waitFor({ state: "visible", timeout: 20000 });
      await panel.getByTestId("visitor-link-make").click();
      const error = panel.getByTestId("visitor-link-error");
      await error.waitFor({ state: "visible", timeout: 20000 });
      await page.waitForTimeout(500);
      await into(error);
      const facts = { error: await text(error), button: await text(panel.getByTestId("visitor-link-make")) };
      expect("the line when no answer came", facts.error,
        "No link came back. Check the connection and try again. If one was made, it is listed below, where you can stop it.");
      await shot.take(`links-${size}-no-answer`, { panel, facts });
    });

    // The PDF being prepared, with its Cancel, and the panel after Cancel.
    await screen("pdf", { ...LIST, "GET /public/configurations/*/plan.pdf": { delayMs: PDF_HELD_MS } }, async (shot) => {
      const { page } = shot;
      const panel = await openPanel(page);
      const prepare = panel.getByTestId("visitor-pdf-prepare");
      await prepare.click();
      const pressed = Date.now();
      await panel.getByText("Preparing the PDF…").first().waitFor({ state: "visible", timeout: 10000 });
      await into(prepare);
      const cancel = panel.getByTestId("visitor-pdf-cancel");
      const facts = { button: await text(prepare), cancel: await text(cancel) };
      expect("Cancel", facts.cancel, "Cancel");
      await shot.take(`pdf-${size}-preparing`, { panel, facts });
      if ((await cancel.count()) > 0) {
        await cancel.click();
        const back = {
          button: await text(prepare),
          focused: await page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? null),
          consequence: await text(panel.getByTestId("visitor-pdf-consequence")),
        };
        expect("the button after Cancel", back.button, "Prepare the PDF");
        expect("the keyboard after Cancel", back.focused, "visitor-pdf-prepare");
        await shot.take(`pdf-${size}-cancelled`, { panel, facts: back });
      }
      // The held answer goes while the page is still open.
      await page.waitForTimeout(Math.max(0, PDF_HELD_MS + 1500 - (Date.now() - pressed)));
    });
  }
});
