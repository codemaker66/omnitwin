# Lab only: a wait of 6.5 seconds where a slow machine loses its time, in the three cases as they stand.
WAIT = "await page.waitForTimeout(6_500);"
def put(path, *spots):
    text = open(path, encoding="utf-8").read()
    for lines, count in spots:
        found = [line for line in lines if text.count(line) > 0]
        assert len(found) == 1 and text.count(found[0]) == count, (path, [text.count(line) for line in lines])
        indent = found[0][: len(found[0]) - len(found[0].lstrip())]
        text = text.replace(found[0], f"{indent}{WAIT}\n{found[0]}")
    open(path, "w", encoding="utf-8").write(text)
put("packages/web/e2e/public-config-flow.spec.ts", (["    await undo.hover();\n"], 2))
put("packages/web/e2e/editor-mobile-shell.spec.ts", (["      const stands = await line.evaluate(async (said) => {\n"], 1))
put("packages/web/e2e/planner-work-survives.spec.ts", (["  await undo.tap();\n", '  await page.getByTestId("placement-notice").getByRole("button", { name: "Undo", exact: true }).tap();\n'], 1))
print("waits put in")
