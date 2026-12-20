// Event details as venue staff see it when a colleague changed the same two fields meanwhile: the sheet just before the save,
// with both fields typed in, and the notice with its two choices once the save is refused (409). At 1366 by 641 and 390 by 844.
import { photograph, roundsOfTen, PLAN } from "./frames-lib.mjs";
const { DEVICES } = await import("./planner-lib.mjs");

DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 } };

const opened = {
  specialInstructions: "Board arriving at 18:45.", dayOfContact: null, phaseDeadlines: [], accessNotes: "", accessibility: null, doorSchedule: null,
  dietary: { vegetarian: 4, vegan: 2, glutenFree: 1, nutFree: 0, halal: 0, kosher: 0, otherAllergies: "" },
};
const typed = { words: "Board arriving at 18:45. Piper at 18:40 on the first landing.", allergies: "Table 3: one guest, severe peanut allergy." };
// What the API answers when both fields were changed elsewhere, to other values.
const refusal = { status: 409, times: 1, json: {
  error: "These event details were changed elsewhere after they were opened, in a part this save changes too. Nothing was saved.",
  code: "INSTRUCTIONS_CHANGED",
  details: { sections: ["specialInstructions", "dietary"], collisions: [
    { at: "specialInstructions", stored: "Board arriving at 18:30, side door." }, { at: "dietary.otherAllergies", stored: "Table 5: one guest, shellfish." },
  ] },
} };

await photograph(async (session) => {
  for (const [size, window] of [["1366x641", { viewport: [1366, 641] }], ["390x844", { device: "phone-390" }]]) {
    await session.open({
      name: `event-details-${size}`, as: "staff", ...window, objects: roundsOfTen(12, PLAN),
      plan: { metadata: { instructions: opened, eventKind: "wedding" } }, answers: { "PATCH /configurations/*": refusal },
    }, async (shot) => {
      const { page } = shot;
      const saves = [];
      page.on("response", (response) => {
        if (response.request().method() === "PATCH") saves.push({ status: response.status(), sent: response.request().postDataJSON() });
      });
      await page.getByRole("button", { name: "Event details", exact: true }).click();
      const sheet = page.getByRole("dialog", { name: "Event details" });
      const card = sheet.locator("xpath=./*[1]");
      const words = sheet.getByRole("textbox").first();
      const allergies = sheet.locator("textarea, input").and(sheet.getByLabel(/allerg/iu)).first();
      const footer = sheet.locator("footer");
      await words.waitFor({ state: "visible", timeout: 20000 });
      await words.fill(typed.words);
      await allergies.fill(typed.allergies);

      const facts = () => page.evaluate(() => {
        const box = (node) => { const b = node.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; };
        const dialog = document.querySelector("[role=dialog][aria-label='Event details']");
        const form = dialog.firstElementChild.children[1];
        const at = document.activeElement;
        return {
          window: [innerWidth, innerHeight], sheet: box(dialog.firstElementChild), form: box(form), formWhole: form.scrollHeight, footerBox: box(dialog.querySelector("footer")),
          footer: dialog.querySelector("footer").innerText.replace(/\s+/gu, " "),
          buttons: Object.fromEntries([...dialog.querySelectorAll("footer button")].map((one) => [one.innerText.trim(), [...box(one), getComputedStyle(one).fontSize]])),
          keyboard: `${at.tagName.toLowerCase()} ${(at.innerText ?? "").slice(0, 40)}`,
        };
      });
      // Each state twice: with the first changed field in view, and with the second.
      const take = async (state) => {
        for (const [field, node] of [["instructions", words], ["allergies", allergies]]) {
          await node.evaluate((one) => { one.scrollIntoView({ block: "center" }); });
          const now = await facts();
          for (const [name, [, top, , height]] of Object.entries(now.buttons)) if (top < 0 || top + height > now.window[1]) throw new Error(`${state}: "${name}" is out of the window: ${JSON.stringify(now)}`);
          const held = { words: await words.inputValue(), allergies: await allergies.inputValue() };
          if (held.words !== typed.words || held.allergies !== typed.allergies) throw new Error(`${state}: the sheet no longer holds what was typed: ${JSON.stringify(held)}`);
          await shot.take(`event-details-${size}-${state}-${field}`, { panel: card, facts: { ...now, held } });
        }
      };

      if (await footer.getByRole("button", { name: "Save mine instead" }).count() !== 0) throw new Error("the notice stands before any save");
      await take("1-before-save");
      await footer.getByRole("button", { name: "Save", exact: true }).click();
      await footer.getByRole("button", { name: "Save mine instead" }).waitFor({ state: "visible", timeout: 20000 });
      await footer.getByRole("button", { name: "Discard mine and reload" }).waitFor({ state: "visible" });
      const [save] = saves;
      if (saves.length !== 1 || save.status !== 409) throw new Error(`expected one save, refused with 409: ${JSON.stringify(saves.map((one) => one.status))}`);
      if (save.sent.instructionsBase?.specialInstructions !== opened.specialInstructions || save.sent.metadata.instructions.specialInstructions !== typed.words) throw new Error("the save did not carry the copy it opened beside the edited one");
      const notice = (await footer.getByRole("alert").innerText()).replace(/\s+/gu, " ");
      if (!notice.includes("in Special instructions and Dietary")) throw new Error(`the notice names other sections: ${notice}`);
      // Where the sheet stands at the moment the answer comes, before anything is scrolled.
      await shot.take(`event-details-${size}-2-collision-as-it-appears`, { panel: card, facts: { notice, status: save.status, ...(await facts()) } });
      await take("2-collision");
    });
  }
});
