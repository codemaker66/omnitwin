// A walk as a person would make it: the office opens the Diary from the front of the workspace.
export default async function walk({ page, size }) {
  const diary = page.getByRole("link", { name: "Diary", exact: true }).first();
  if (size === "computer") { await diary.click(); await page.waitForURL(/\/diary/u); }
}
