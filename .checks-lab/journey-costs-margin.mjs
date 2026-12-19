// The planner's Costs lens as venue staff see it, at a margin of 30% and of 100%: first the margin field with what stands
// under it, then the total. At 1366 by 641, and at 980 by 641, where the right-hand dock is at its narrowest (205 px).
import { photograph, roundsOfTen, PLAN } from "./frames-lib.mjs";

await photograph(async (session) => {
  for (const viewport of [[1366, 641], [980, 641]]) {
    const size = viewport.join("x");
    await session.open({ name: `costs-${size}`, as: "staff", viewport, objects: roundsOfTen(12, PLAN) }, async (shot) => {
      const { page } = shot;
      await page.getByTestId("cockpit-rail").getByRole("button", { name: "Costs", exact: true }).click();
      const panel = page.getByTestId("costs-lens-panel");
      const margin = panel.getByTestId("cost-margin");
      const total = panel.getByTestId("cost-total");
      await page.getByText("No room phases this day").first().waitFor({ state: "visible", timeout: 20000 });
      await margin.waitFor({ state: "visible", timeout: 20000 });
      for (const percent of ["30", "100"]) {
        await margin.click();
        await page.keyboard.press("Control+A");
        await page.keyboard.type(percent, { delay: 40 });
        const words = panel.getByTestId("cost-margin-no-total");
        const facts = {
          margin: await margin.inputValue(), total: (await total.innerText()).replace(/\s+/gu, " "),
          underTheField: (await words.count()) > 0 ? await words.innerText() : null,
        };
        if (facts.margin !== percent) throw new Error(`the margin reads ${facts.margin}, not ${percent}`);
        await ((await words.count()) > 0 ? words : margin).evaluate((node) => { node.scrollIntoView({ block: "center" }); });
        await shot.take(`costs-${size}-margin-${percent}-field`, { panel, facts });
        await total.evaluate((node) => { node.scrollIntoView({ block: "center" }); });
        await shot.take(`costs-${size}-margin-${percent}-total`, { panel, facts });
      }
    });
  }
});
