// A walk as a person would make it, on both sizes: the office opens the Diary from the front of the workspace.
export default async function walk({ page }) {
  await page.getByRole("link", { name: "Diary", exact: true }).first().click();
  await page.waitForURL(/\/diary/u);
}
