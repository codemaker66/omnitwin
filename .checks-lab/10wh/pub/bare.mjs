// A page with none of our code: one block that stands, and a script that puts an equal one in its place (and, asked for "more", seven pictures 80 ms later, as the page does).
//   node bare.mjs <folder> [more]
import { mkdirSync, writeFileSync } from "node:fs";
const [out, more] = process.argv.slice(2);
mkdirSync(`${out}/assets`, { recursive: true });
const rooms = ["reception-room", "saloon-room", "robert-adam-room", "trades-hall-exterior", "facade-art", "reception-room", "saloon-room"];
const block = (now) => `<div class="rooms${now}"><header><b>Bare page</b><small>Not one line of the site</small><nav><a href="#a">Plan an event</a><a href="#b">Ask about a date</a><a href="#c">Log in</a></nav></header>
<section class="rooms__hero"><img src="/images/venue/ladder/grand-hall-room-768.webp" alt="" width="1280" height="720" decoding="sync"><i></i><div><h1 class="rooms__heroName">Grand Hall</h1><p>Weddings, dinners and conferences in Robert Adam's Glasgow hall.</p><p><a href="#d">Plan Grand Hall</a><a href="#e">Take the panorama tour</a></p></div></section>
<section class="rail"><h2>More rooms</h2><ul>${rooms.map((r) => `<li><span class="pic" data-room="${r}"></span><strong>${r}</strong></li>`).join("")}</ul></section></div>`;
writeFileSync(`${out}/index.html`, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Bare</title><style>
*{box-sizing:border-box}body{margin:0;background:#14110d;color:#f3eee4;font:16px/1.5 Georgia,serif}header{background:#f3eee4;color:#1d3329;padding:16px;height:135px}header b,header small{display:block}nav a{display:inline-block;padding:10px 14px;color:inherit}
.rooms__hero{position:relative;height:520px;overflow:hidden;z-index:0}.rooms__hero img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:-2}.rooms__hero i{position:absolute;inset:0;z-index:-1;background:linear-gradient(transparent 30%,#14110d)}
.rooms__hero div{position:absolute;left:24px;bottom:24px;right:24px}h1{font-size:40px;font-weight:400;margin:0}a{color:inherit}.rail{padding:16px;overflow:hidden}ul{display:flex;gap:16px;list-style:none;margin:0;padding:0}li{flex:0 0 208px;height:260px;border:1px solid #3a332a}.pic{display:block;height:180px}.pic img{width:100%;height:100%;object-fit:cover}
</style></head><body><div id="vv-front-door">${block("")}</div><div id="root"></div><script defer src="/assets/RoomsHomePage-bare.js"></script></body></html>`);
writeFileSync(`${out}/assets/RoomsHomePage-bare.js`, `const root = document.querySelector("#root"), standing = document.querySelector("#vv-front-door");
root.innerHTML = ${JSON.stringify(block(" rooms--resolved"))}; standing.remove();
${more === "more" ? `setTimeout(() => { for (const p of root.querySelectorAll(".pic")) { const i = new Image(); i.src = "/images/venue/ladder/" + p.dataset.room + "-480.webp"; p.append(i); } }, 80);` : ""}
`);
