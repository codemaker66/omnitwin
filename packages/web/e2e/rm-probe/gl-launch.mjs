// A measurement, not a test. How long does a freshly started browser take to give a page its first WebGL context, with
// the launch options the capture cases use? One browser at a time, no app and no server. Anything slow is printed with
// the browser's own error output.
process.env.DEBUG = "pw:browser*";
process.env.DEBUG_COLORS = "0";
const { chromium } = await import("@playwright/test");
const write = process.stderr.write.bind(process.stderr);
let kept = [];
process.stderr.write = (chunk, ...rest) => {
  const text = String(chunk);
  if (text.includes("pw:browser")) { kept.push(text.trimEnd()); return true; }
  return write(chunk, ...rest);
};
const args = ["--use-gl=angle", "--use-angle=gl", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
const launches = Number(process.argv[2] ?? 300);
const SLOW_MS = 4_000;
const all = []; const renderers = new Map(); let slow = 0; let failed = 0;
for (let i = 1; i <= launches; i += 1) {
  kept = [];
  const began = Date.now();
  let said = "";
  try {
    const browser = await chromium.launch({ args });
    const launched = Date.now() - began;
    const page = await browser.newPage();
    const seen = await page.evaluate(async () => {
      const started = performance.now();
      const canvas = document.createElement("canvas");
      canvas.width = 256; canvas.height = 256;
      document.body.append(canvas);
      let lost = 0;
      canvas.addEventListener("webglcontextlost", () => { lost += 1; });
      const gl = canvas.getContext("webgl2");
      const context = Math.round(performance.now() - started);
      if (gl === null) return { context, renderer: "no context", drawn: null, lost };
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      const renderer = info === null ? "unknown" : String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
      const shader = (type, source) => { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); return s; };
      const program = gl.createProgram();
      gl.attachShader(program, shader(gl.VERTEX_SHADER, "#version 300 es\nvoid main(){gl_Position=vec4(0.,0.,0.,1.);gl_PointSize=64.;}"));
      gl.attachShader(program, shader(gl.FRAGMENT_SHADER, "#version 300 es\nprecision mediump float;out vec4 c;void main(){c=vec4(1.,0.,0.,1.);}"));
      gl.linkProgram(program);
      const linked = gl.getProgramParameter(program, gl.LINK_STATUS) === true;
      gl.useProgram(program);
      gl.drawArrays(gl.POINTS, 0, 1);
      const pixel = new Uint8Array(4);
      gl.readPixels(128, 128, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      await new Promise((done) => { requestAnimationFrame(() => { requestAnimationFrame(done); }); });
      return { context, renderer, drawn: Math.round(performance.now() - started), lost, linked, red: pixel[0] };
    });
    await browser.close();
    const whole = Date.now() - began;
    all.push(whole);
    renderers.set(seen.renderer, (renderers.get(seen.renderer) ?? 0) + 1);
    said = `launch ${launched} ms, context ${seen.context} ms, drawn ${String(seen.drawn)} ms, whole ${whole} ms, lost ${seen.lost}, linked ${String(seen.linked)}, red ${String(seen.red)}, ${seen.renderer}`;
    if (whole < SLOW_MS && seen.lost === 0 && seen.linked === true && seen.red === 255) continue;
    slow += 1;
  } catch (error) {
    failed += 1;
    said = `FAILED after ${Date.now() - began} ms: ${String(error?.message ?? error).split("\n")[0]}`;
  }
  console.log(`GL try ${i}: ${said}`);
  for (const line of kept.filter((l) => /\[err\]|\[out\]/u.test(l)).slice(0, 40)) console.log(`   ${line.replace(/^.*pw:browser /u, "").slice(0, 300)}`);
}
all.sort((a, b) => a - b);
const at = (share) => all[Math.min(all.length - 1, Math.floor(all.length * share))];
console.log(`GL SUMMARY launches ${launches}: slow or odd ${slow}, failed ${failed}; whole time ms min ${all[0]}, median ${at(0.5)}, 95th ${at(0.95)}, 99th ${at(0.99)}, max ${all[all.length - 1]}; renderers ${JSON.stringify([...renderers])}`);
process.exit(0);
