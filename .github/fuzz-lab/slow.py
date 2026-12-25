# Lab only: 6.5 seconds after the press that brings a line with an Undo, where a slow machine loses its time, in the three cases as they stand.
import sys
WAIT = "await page.waitForTimeout(6_500);"
PRESSES = {
    "public-config-flow": '      await deck.getByTestId("planner-command-action-delete").click();\n      expect(await pieces()).toBe(0);\n',
    "editor-mobile-shell": '      await bar.getByRole("button", { name: "Delete", exact: true }).tap();\n      const line = page.getByTestId("placement-notice");\n',
    "planner-work-survives": '  await choice.getByRole("button", { name: "Show the newer version" }).tap();\n  await expect.poll(() => tables(page)).toEqual([5, 8]);\n',
}
pattern = sys.argv[1] if len(sys.argv) > 1 else "packages/web/e2e/{}.spec.ts"
for name, lines in PRESSES.items():
    path = pattern.format(name)
    text = open(path, encoding="utf-8", newline="").read().replace("\r\n", "\n")
    assert text.count(lines) == 1, (path, text.count(lines))
    press, rest = lines.split("\n", 1)
    indent = press[: len(press) - len(press.lstrip())]
    text = text.replace(lines, f"{press}\n{indent}{WAIT}\n{rest}")
    if "--dry" not in sys.argv: open(path, "w", encoding="utf-8", newline="").write(text)
print("waits put in")
