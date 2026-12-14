// T-876 probe only, never to be merged: what CI's software renderer says it supports.
import { test } from "@playwright/test";

test("T-876 probe: what the software renderer supports", async ({ page }) => {
  await page.goto("/");
  const info = await page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (gl === null) return null;
    const names = gl.getSupportedExtensions() ?? [];
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    return {
      renderer: String(debug === null ? gl.getParameter(gl.RENDERER) : gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)),
      parallelShaderCompile: names.includes("KHR_parallel_shader_compile"),
      extensions: names,
    };
  });
  console.log(`T876WEBGL ${JSON.stringify(info)}`);
});
