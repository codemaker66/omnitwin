// Writes two browser specs for this look alone, on the made-up enquiry and pack of the repository's own specs.
import { readFileSync, writeFileSync } from "node:fs";
const E2E = "packages/web/e2e/";
const head = (file, before) => {
  const text = readFileSync(E2E + file, "utf8").replaceAll("\r\n", "\n");
  const at = text.indexOf(before);
  if (at < 0) throw new Error(`${file}: ${before} not found`);
  return text.slice(0, at);
};
const once = (text, from, to) => {
  if (text.split(from).length !== 2) throw new Error(`${from} stands ${text.split(from).length - 1} times`);
  return text.replace(from, to);
};
const SHOT = `
const OUT = process.env["LAB_OUT"] ?? "test-results";
const SIZES = [["phone", 390, 844], ["desktop", 1440, 900]] as const;
`;

writeFileSync(`${E2E}zz-look-hold.spec.ts`, `${head("enquiries-hand-offs.spec.ts", 'test.describe("Enquiries desk, handing a lead on"')}${SHOT}
for (const [name, width, height] of SIZES) {
  test(\`look: a date held for an enquiry, typed key by key, \${name}\`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.clock.setFixedTime(new Date(NOW));
    const presses = await openDesk(page);
    await page.getByRole("button", { name: /^Elaine Fraser,/u }).click();
    await page.getByRole("region", { name: "Elaine Fraser" }).getByRole("link", { name: "Hold a date in the Diary" }).click();
    const drawer = page.getByRole("dialog", { name: "Hold a date for this enquiry" });
    await expect(drawer).toBeVisible({ timeout: 30_000 });
    await page.setViewportSize({ width, height });
    await drawer.getByLabel("Room").selectOption({ label: "Saloon" });

    // Nothing written: each of the three is called missing, and none invalid.
    await drawer.getByRole("button", { name: "Hold the date" }).click();
    const missing = drawer.getByText("A provisional hold needs a decision date.");
    await expect(missing).toBeVisible();
    await expect(drawer.getByText("A provisional hold needs a date for its next action.")).toBeVisible();
    await expect(drawer.getByText("Enter a valid date and time.")).toHaveCount(0);
    await missing.scrollIntoViewIfNeeded();
    await page.screenshot({ path: \`\${OUT}/hold-\${name}-1-missing.png\` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);

    // The fifth of the fifth, so that it is one date whichever comes first, the day or the month; P is for a clock of twelve hours.
    const decision = drawer.getByLabel("Decision date");
    const typed = async (): Promise<string> => {
      await decision.fill("");
      await decision.evaluate((field) => { (field as HTMLElement).blur(); });
      await decision.focus();
      for (const key of "050520271200p") await page.keyboard.press(key);
      return decision.inputValue();
    };
    expect(await typed()).toBe("2027-05-05T12:00");
    await page.screenshot({ path: \`\${OUT}/hold-\${name}-2-typed.png\` });
    // The same keys without the limit: the hour runs into the year, and the field has no value.
    await decision.evaluate((field) => { field.removeAttribute("max"); });
    const before = await typed();
    console.log(\`without the limit on a \${name}: "\${before}"\`);
    expect(before).not.toBe("2027-05-05T12:00");
    await page.screenshot({ path: \`\${OUT}/hold-\${name}-3-as-it-was.png\` });
    await decision.evaluate((field) => { field.setAttribute("max", "9999-12-31T23:59"); });
    expect(await typed()).toBe("2027-05-05T12:00");

    await drawer.getByLabel("Next action", { exact: true }).fill("Send the wedding brochure.");
    await drawer.getByLabel("Next action due").fill("2026-10-02T09:00");
    await drawer.getByRole("button", { name: "Hold the date" }).click();
    await expect(drawer).toHaveCount(0);
    expect(presses.holdRequests).toHaveLength(1);
    expect(presses.holdRequests[0]).toMatchObject({ enquiryId: ENQUIRY_ID, spaceId: SALOON_ID, decisionAt: "2027-05-05T11:00:00.000Z" });
  });
}
`);

let pack = head("ops-handoff-print.spec.ts", 'test.describe("Ops handoff pack on paper"');
pack = once(pack, '["Set 18 round tables", "From the approved Grand Hall dinner layout."]',
  '["Set 1 x Black\\u00a0Label bar", "Place in Centre during Furniture. Notes: Johnnie Walker Black\\u00a0Label for the toast. Drapes are not fire\\u00a0approved."]');
pack = once(pack, "body: \"Internal BEO from the approved planning snapshot.", "body: \"Special instructions: AV production\\u00a0ready by 17:00. Survey\\u2011grade tape on the floor, please. Internal BEO from the approved planning snapshot.");
writeFileSync(`${E2E}zz-look-handoff.spec.ts`, `${pack}${SHOT}
for (const [name, width, height] of SIZES) {
  test(\`look: the crew's handoff says the planner's words, \${name}\`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    await openPack(page);
    await expect(page.getByText(/Johnnie Walker Black\\sLabel for the toast\\. Drapes are not fire\\sapproved\\./u).first()).toBeVisible();
    await expect(page.getByText(/AV production\\sready by 17:00/u).first()).toBeVisible();
    await expect(page.getByText(/review-gated tier/u)).toHaveCount(0);
    await page.screenshot({ path: \`\${OUT}/handoff-\${name}-1-screen.png\`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    if (name === "desktop") {
      await page.setViewportSize({ width: 794, height: 1123 });
      await page.emulateMedia({ media: "print" });
      await page.screenshot({ path: \`\${OUT}/handoff-paper.png\`, fullPage: true });
    }
  });
}
`);
console.log("two specs written");
