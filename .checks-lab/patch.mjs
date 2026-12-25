// Lays the probe into the cases, on this runner only. Each place must stand exactly once.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const probe = JSON.stringify(resolve(".checks-lab/probe.js"));
const put = (file, was, now) => {
  const text = readFileSync(file, "utf8").replace(/\r\n/gu, "\n"); const parts = text.split(was);
  if (parts.length !== 2) throw new Error(`${file}: ${JSON.stringify(was.slice(0, 60))} stands ${parts.length - 1} times`);
  writeFileSync(file, parts.join(now));
};
put("packages/web/e2e/editor-mobile-shell.spec.ts", "  const space: StoredSpace = standIn.space ?? MOCK_SPACE;\n", `  await page.addInitScript({ path: ${probe} });\n  const space: StoredSpace = standIn.space ?? MOCK_SPACE;\n`);
put("packages/web/e2e/public-config-flow.spec.ts", "\ntest.beforeEach(async ({ page }) => {\n  await page.addInitScript(() => {\n", `\ntest.beforeEach(async ({ page }) => {\n  await page.addInitScript({ path: ${probe} });\n  await page.addInitScript(() => {\n`);
put("packages/web/e2e/support/plan-picture.ts", "const DRAWN_WITHIN_MS = 12_000;", "const DRAWN_WITHIN_MS = 90_000;");
put("packages/web/e2e/support/plan-picture.ts", "  expect(pictures[0]).toMatch(/^data:image\\/jpeg;base64,\\S/u);\n", `  expect(pictures[0]).toMatch(/^data:image\\/jpeg;base64,\\S/u);
  await expect(page.getByRole("dialog").first()).toBeVisible({ timeout: 30_000 });
  const told = await page.evaluate(() => {
    const lab = (window as unknown as { __lab: { press: number; marks: [string, number][]; gl: Record<string, { n: number; ms: number }>; slow: [string, number, number][]; tasks: [number, number][]; frames: number } }).__lab;
    const since = (mark: string): number | null => { const found = lab.marks.filter(([name, when]) => name.startsWith(mark) && when >= lab.press).at(-1); return found === undefined ? null : found[1] - lab.press; };
    const gl = document.createElement("canvas").getContext("webgl2"); const named = gl?.getExtension("WEBGL_debug_renderer_info") ?? null;
    const sum = (names: RegExp): string => { const all = Object.entries(lab.gl).filter(([name]) => names.test(name)).map(([, one]) => one); return \`\${String(all.reduce((n, one) => n + one.n, 0))}x \${String(Math.round(all.reduce((n, one) => n + one.ms, 0)))}ms\`; };
    return {
      form: Math.round(performance.now()) - lab.press, saved: since("objects/batch answered"), readPixels: since("readPixels"), readBack: since("getBufferSubData"), jpeg: lab.marks.find(([name]) => name.startsWith("toDataURL"))?.[0] ?? null, picture: since("thumbnail asked"),
      frames: lab.frames, link: sum(/^linkProgram$/u), compile: sum(/^compileShader$/u), asked: sum(/^get(Program|Shader)Parameter$/u), draws: sum(/^draw/u), upload: sum(/^(tex|buffer)/u),
      slow: lab.slow.slice(0, 12), tasks: lab.tasks.slice(0, 14), renderer: String(gl?.getParameter(named === null ? gl.RENDERER : named.UNMASKED_RENDERER_WEBGL)).slice(0, 90),
    };
  });
  process.stdout.write(\`\\nSENDLAB \${JSON.stringify(told)}\\n\`);
`);
