// Serves packages/studio as it stands, for measuring. Its photographs are not in the repository: each picture that check/manifest.json names as left out is answered by a plain
// stand-in of a made-up size (the oak floor's sizes are the ones the code insists on). Two lines are changed in what is SENT, never in the folder: the page's own view and its insides are
// put where the bench can read them.   node serve.mjs --studio=<folder> --port=5700
import { createServer } from "node:http"; import { existsSync, readFileSync, statSync } from "node:fs"; import { join, normalize } from "node:path"; import { deflateSync, crc32 as zlibCrc } from "node:zlib";
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/u, "").split("=")));
const root = args.studio; const list = JSON.parse(readFileSync(join(root, "check/manifest.json"), "utf8")); const out = new Map(list.elsewhere[0].files.map((f) => [f.path, f.bytes]));
const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { if (typeof zlibCrc === "function") return zlibCrc(b); let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (kind, data) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(kind, 4, "latin1"); const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([Buffer.from(kind, "latin1"), data])), 0); return Buffer.concat([head, data, tail]); };
const drawn = new Map();
function picture(w, h) {
  const name = `${w}x${h}`; if (drawn.has(name)) return drawn.get(name);
  const row = Buffer.alloc(1 + w * 4); for (let x = 0; x < w; x += 1) { row[1 + x * 4] = 150 + (x >> 4) % 40; row[2 + x * 4] = 120 + (x >> 5) % 40; row[3 + x * 4] = 90; row[4 + x * 4] = 255; }
  const all = Buffer.alloc(row.length * h); for (let y = 0; y < h; y += 1) row.copy(all, y * row.length);
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(all, { level: 1 })), chunk("IEND", Buffer.alloc(0))]); drawn.set(name, png); return png;
}
const sizeOf = (path, bytes) => (/floor-detail-/u.test(path) ? [4096, 2048] : /floor-photo-2048/u.test(path) ? [2048, 1024] : bytes > 1_500_000 ? [2048, 2048] : bytes > 400_000 ? [2048, 1024] : bytes > 100_000 ? [1024, 512] : [512, 256]);
const kind = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", json: "application/json", svg: "image/svg+xml", md: "text/plain" };
const swap = (text, from, to, name) => { if (text.split(from).length !== 2) throw new Error(`${name}: the line to open is not there once`); return text.replace(from, to); };
const opened = {
  "scene.js": (t) => swap(t, "enterHall,software:gfx.software,arrange", "__in:{scene,cam,gfx,grand,rooms,project,hit,setRay,onPlane,select,V,state:()=>({selected,chosen,history:history.length,mode,focus,busy:replacing,hand:!!hand,dusk,weather,waiting:!!(raf||quiet||polish),raf:!!raf,quiet:!!quiet,polish:!!polish,refine:!!gfx.refine,software:gfx.software,compact:gfx.compactGPU,fading:fading.size})},enterHall,software:gfx.software,arrange", "scene.js"),
  "app.js": (t) => swap(t, "view=await makeScene(main,ui)", "view=window.__studio=await makeScene(main,ui);window.__studioUi=ui;window.__studioState=state", "app.js"),
};
// Marks around the passes of a frame, so that each can be counted by itself (window.__pass stands in page.mjs). They change nothing in what is drawn.
const mark = (t, pairs) => pairs.reduce((x, [from, name]) => swap(x, from, `__pass('${name}',()=>${from})`, "finish.js"), t);
opened["finish.js"] = (t) => mark(t, [["gl.render(scene,ghostCam)", "sun"], ["gl.render(scene,contactCam)", "contact"], ["pendantShadow(detail)", "lamps"], ["sunlight(detail,cam,ambient.sourceDir.value,inside,preview)", "window light"], ["capture(detail,preview)", "light capture"], ["mirrors(detail,cam,preview,sample)", "mirrors"], ["varnish(cam,detail,detail?plane:undefined,drawReflection)", "floor reflection"], ["glazing(detail,cam,sample,drawReflection)", "glass"]]).replace("return withBanquet(rooms,cam,()=>{", "return __pass('camera',()=>withBanquet(rooms,cam,()=>{").replace(" },true)\n }finally{unbindSash()", " },true))\n }finally{unbindSash()");
// --mend: the candidate that is weighed beside today's code. The light passes of a changed frame (sun, contact print, the lamps' shadows, the window light) draw the same pieces in the
// batches that the camera pass makes already, instead of one by one. Their shaders have the lines for it.
if (args.mend) {
  opened["banquetBatch.js"] = (t) => [
    ["if(!rooms||(layer!==0&&layer!==2)||!cam.layers.isEnabled(layer))return draw()", "if(!rooms||cam&&((layer!==0&&layer!==2)||!cam.layers.isEnabled(layer)))return draw()"],
    ["     if(!ready){", "     if(!ready&&cam){"],
    ["populate(group,d.form,active,layer)\n", "populate(group,d.form,active,layer,!cam)\n"],
    ["function populate(group,form,active,layer){", "function populate(group,form,active,layer,all){"],
    ["(o.frustumCulled&&!frustum.intersectsObject(o))", "(!all&&o.frustumCulled&&!frustum.intersectsObject(o))"],
    [" batch.visible=true\n}", " batch.frustumCulled=!!all // several cameras look at it: each decides for the whole batch\n batch.visible=true\n}"],
  ].reduce((x, [from, to]) => swap(x, from, to, "banquetBatch.js"), t);
  const marked = opened["finish.js"]; opened["finish.js"] = (t) => [
    [" if(directional||cut&&d)updateShadows(d,directional)", " const inBatches=(layer,pass)=>changed?withBanquet(rooms,null,pass,true,layer):pass()\n if(directional||cut&&d)inBatches(0,()=>updateShadows(d,directional))"],
    [" __pass('lamps',()=>pendantShadow(detail))", " inBatches(6,()=>__pass('lamps',()=>pendantShadow(detail)))"],
    [" __pass('window light',()=>sunlight(detail,cam,ambient.sourceDir.value,inside,preview))", " inBatches(7,()=>__pass('window light',()=>sunlight(detail,cam,ambient.sourceDir.value,inside,preview)))"],
    ["capture(detail,preview)", "capture(detail,preview,rooms)"],
  ].reduce((x, [from, to]) => swap(x, from, to, "finish.js"), marked(t));
  // A held group asks only the pieces that stand near it (cells of one metre) instead of every piece in the room. Same answers: 2,000 of 2,000 tries in plain node.
  opened["placement.js"] = (t) => swap(t, " const other=against?against.find(j=>hits(layout[j]))", " const other=against?(against.near?.(moving)??against).find(j=>hits(layout[j]))", "placement.js");
  opened["groupPlacement.js"] = (t) => `${swap(t, "fixed=layout.map((_,i)=>i).filter(i=>!exclude.has(i))", "fixed=nearby(layout,layout.map((_,i)=>i).filter(i=>!exclude.has(i)))", "groupPlacement.js")}
function nearby(layout,fixed){
 const cells=new Map(),each=(b,f)=>{for(let x=Math.floor(b.x-b.dx);x<=b.x+b.dx;x++)for(let z=Math.floor(b.z-b.dz);z<=b.z+b.dz;z++)f(x*1024+z)}
 for(const i of fixed)for(const b of footprint(layout[i]))each(b,k=>{const c=cells.get(k);c?c.add(i):cells.set(k,new Set([i]))})
 fixed.near=parts=>{const found=new Set();for(const b of parts)each(b,k=>{for(const i of cells.get(k)??[])found.add(i)});return [...found].sort((a,b)=>a-b)}
 return fixed
}
`;
  opened["capture.js"] = (t) => [
    ["import * as T from './vendor/three.module.js'", "import * as T from './vendor/three.module.js'\nimport {withBanquet} from './banquetBatch.js'"],
    ["function capture(d,lights){", "function capture(d,lights,rooms){"], ["return function acquire(d,moving){", "return function acquire(d,moving,rooms){"], ["     capture(d,lights)\n", "     capture(d,lights,rooms)\n"],
    ["gl.render(scene,rig.children[i])", "withBanquet(rooms,rig.children[i],()=>gl.render(scene,rig.children[i]),true,2)"],
  ].reduce((x, [from, to]) => swap(x, from, to, "capture.js"), t);
}
for (const [name, change] of Object.entries(opened)) change(readFileSync(join(root, name), "utf8").replaceAll("\r\n", "\n")); // fail at once, not in the page
const missed = new Map();
createServer((ask, answer) => {
  const path = decodeURIComponent(new URL(ask.url, "http://x").pathname).replace(/^\/+/u, "") || "index.html"; const at = normalize(join(root, path)); const ext = path.split(".").pop().toLowerCase();
  const send = (status, type, body) => { answer.writeHead(status, { "content-type": type, "content-length": body.length, "cache-control": "no-cache" }); answer.end(body); };
  if (path === "__blank") return send(200, kind.html, Buffer.from("<!doctype html><title>blank</title><p>blank"));
  if (path === "__missed") return send(200, kind.json, Buffer.from(JSON.stringify([...missed])));
  if (!at.startsWith(normalize(root))) return send(403, "text/plain", Buffer.from("no"));
  if (existsSync(at) && statSync(at).isFile()) { let body = readFileSync(at); if (opened[path]) body = Buffer.from(opened[path](body.toString("utf8").replaceAll("\r\n", "\n"))); return send(200, kind[ext] ?? "application/octet-stream", body); }
  if (out.has(path) && /^(?:webp|png|jpg)$/u.test(ext)) return send(200, "image/png", picture(...sizeOf(path, out.get(path))));
  missed.set(path, (missed.get(path) ?? 0) + 1); return send(404, "text/plain", Buffer.from("not here"));
}).listen(Number(args.port ?? 5700), "127.0.0.1", () => { console.log(JSON.stringify({ ready: true, port: Number(args.port ?? 5700), leftOut: out.size })); });
