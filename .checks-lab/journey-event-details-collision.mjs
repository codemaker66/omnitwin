// Event details as venue staff see it when a save meets a change made elsewhere: the notice with its two choices, the same
// with the close question up, and the same while the day-of contact waits for a name. At 1366 by 641 and on a phone.
import { photograph, roundsOfTen, PLAN } from "./frames-lib.mjs";

const refusal = { status: 409, times: 1, json: {
  error: "These event details were changed elsewhere after they were opened, in a part this save changes too. Nothing was saved.",
  code: "INSTRUCTIONS_CHANGED",
  details: { sections: ["specialInstructions", "dietary"], collisions: [{ at: "specialInstructions", stored: "Board arriving at 18:30, side door." }, { at: "dietary.otherAllergies", stored: "One guest: peanuts." }] },
} };
const metadata = { instructions: {
  specialInstructions: "Board arriving at 18:45.", dayOfContact: null, phaseDeadlines: [], accessNotes: "", accessibility: null, doorSchedule: null,
  dietary: { vegetarian: 4, vegan: 0, glutenFree: 0, nutFree: 0, halal: 0, kosher: 0, otherAllergies: "" },
}, eventKind: "wedding" };

await photograph(async (session) => {
  for (const [name, size] of [["desktop", { viewport: [1366, 641] }], ["phone", { device: "phone" }]]) {
    await session.open({ name: `event-details-${name}`, as: "staff", ...size, objects: roundsOfTen(2, PLAN), plan: { metadata }, answers: { "PATCH /configurations/*": refusal } }, async (shot) => {
      const { page } = shot;
      await page.getByRole("button", { name: "Event details", exact: true }).click();
      const sheet = page.getByRole("dialog", { name: "Event details" });
      const words = sheet.getByRole("textbox").first();
      await words.waitFor({ state: "visible", timeout: 20000 });
      await words.fill("Board arriving at 18:45. Piper at 18:40.");
      const footer = sheet.getByRole("contentinfo").or(sheet.locator("footer"));
      await footer.getByRole("button", { name: "Save", exact: true }).click();
      const mine = footer.getByRole("button", { name: "Save mine instead" });
      await mine.waitFor({ state: "visible", timeout: 20000 });
      const facts = async () => ({ footer: (await footer.first().innerText()).replace(/\s+/gu, " "), typed: await words.inputValue(), saveMineDisabled: await mine.isDisabled(), saveMineHeight: Math.round((await mine.boundingBox()).height) });
      await shot.take(`event-details-${name}-notice`, { panel: footer.first(), facts: await facts() });
      await footer.getByRole("button", { name: "Close", exact: true }).click();
      await footer.getByRole("alertdialog").waitFor({ state: "visible" });
      await shot.take(`event-details-${name}-notice-and-question`, { panel: footer.first(), facts: await facts() });
      await page.keyboard.press("Escape");
      await sheet.getByRole("button", { name: "+ Add day-of contact" }).click();
      await shot.take(`event-details-${name}-contact-without-a-name`, { panel: footer.first(), facts: await facts() });
      await sheet.getByLabel(/^Name/u).fill("Sarah Reid");
      await mine.click();
      await footer.getByText(/^Saved at /u).waitFor({ state: "visible", timeout: 20000 });
      await shot.take(`event-details-${name}-saved`, { panel: footer.first(), facts: { footer: (await footer.first().innerText()).replace(/\s+/gu, " ") } });
    });
  }
});
