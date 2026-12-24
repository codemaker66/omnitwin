// Played by the page itself. /first plays the cases of one page and asks for /second in a tab of its own; the two then say what each saw of the other.
(async () => {
  const at = location.pathname, who = at.slice(1), wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const say = (what) => fetch(`/say?who=${who}`, { method: "POST", body: what, keepalive: true }).catch(() => undefined);
  const until = async (what, ms) => { const end = Date.now() + ms; while (!(await what())) { if (Date.now() > end) return false; await wait(100); } return true; };
  const check = async (name, run) => {
    try { const said = await Promise.race([run(), wait(30000).then(() => { throw new Error("over half a minute"); })]); await say(`ok   ${name}${said === undefined ? "" : `  [${said}]`}`); } catch (error) { await say(`NOT  ${name}: ${error.message}`); }
  };
  const same = (found, wanted) => { const [a, b] = [JSON.stringify(found), JSON.stringify(wanted)]; if (a !== b) throw new Error(`found ${a}, wanted ${b}`); };
  const { half } = window;
  const PLAN = "11111111-1111-4111-8111-111111111111", OTHER = "99999999-1111-4111-8111-111111111111", SAVE = "22222222-2222-4222-8222-222222222222";
  const person = { token: "a token", claimSecret: null };
  const arrived = async () => (await fetch("/arrived", { cache: "no-store" })).json();
  addEventListener("error", (event) => { void say(`page error: ${event.message}`); });

  if (at === "/first") {
    await say(`${navigator.userAgent}, secure: ${isSecureContext}`);
    await check("a full storage is full, and what was there is there still", async () => {
      localStorage.clear(); half.device.set("local", "vv:a", "1");
      let failure = "never";
      for (let n = 0; n < 40 && failure === "never"; n += 1) { try { half.device.set("local", `fill ${n}`, "x".repeat(1e6)); } catch (error) { failure = `${error.name} ${error.failure} at ${n}`; } }
      same([/ full /.test(failure), half.device.get("local", "vv:a")], [true, "1"]); localStorage.clear(); return failure;
    });
    await check("the larger store takes 1.5 million letters and gives them back", async () => {
      const text = "é".repeat(1.5e6); await half.large.put("vv:a", text); same([(await half.large.get("vv:a")) === text, await half.large.keys("vv:")], [true, ["vv:a"]]); await half.large.remove("vv:a");
    });
    await check("a request's answers are told apart", async () => {
      const said = []; for (const ref of [PLAN, "redirected", "cut"]) said.push(await half.network.load(ref, person, 5000));
      said.push(await half.network.load("silent", person, 700));
      same([said[0].status, said[1].status, said[1].isJson, said[2].isJson === true, said[3]], [200, 0, false, false, { kind: "none", why: "timeout" }]);
      const all = await arrived(); same(all.filter(({ url, cookie, referer }) => url.includes("elsewhere") || cookie !== null || referer !== null), []); return JSON.stringify(said[2]);
    });
    const heard = [], bare = [];
    addEventListener("storage", (event) => bare.push(event.key)); half.device.onOtherTab((key) => heard.push(key));
    let has = 0; const letGo = half.lock.hold("a plan", () => { has += 1; });
    await check("this tab has the lock", async () => { same([half.lock.available, await until(() => has === 1, 5000)], [true, true]); });
    await fetch("/open?to=/second", { method: "POST" });
    await check("another tab's write is heard here, and by a plain page's own listener", async () => {
      const came = await until(() => heard.includes("from the second"), 15000);
      const told = `bridge ${JSON.stringify(heard)}, plain ${JSON.stringify(bare)}, this tab is ${document.visibilityState}, reads ${half.device.get("local", "from the second")}`;
      if (!came) throw new Error(told); return told;
    });
    await wait(1500); letGo(); half.device.set("local", "let go", "1");
    await check("the second tab is done", async () => { same(await until(() => half.device.get("local", "second done") !== null, 25000), true); });
    // The last thing: two saves sent as the page goes, one to an address the API has given leave for already, and one for which it has to ask first.
    await half.network.save(PLAN, SAVE, { document: "first" }, person, 5000);
    half.page.on("hidden", () => { void half.network.save(PLAN, SAVE, { document: "last, leave at hand" }, person, 10000); void half.network.save(OTHER, SAVE, { document: "last, no leave" }, person, 10000); });
    await say(`leaving, this tab is ${document.visibilityState}`);
    location.href = "/after";
    return;
  }
  if (at === "/second") {
    let has = 0; half.lock.hold("a plan", () => { has += 1; });
    await wait(1000);
    half.device.set("local", "from the second", "1");
    await check("the lock is not given while the first tab has it", async () => { same(has, 0); });
    await check("the lock comes here once the first tab lets go", async () => { same([await until(() => half.device.get("local", "let go") !== null, 20000), await until(() => has === 1, 5000)], [true, true]); });
    half.device.set("local", "second done", "1");
    return;
  }
  if (at === "/after") {
    await check("a save sent as the page goes arrives without it", async () => {
      const there = async (text) => (await arrived()).some(({ method, body }) => method === "PUT" && body.includes(text));
      const said = `leave at hand: ${await until(() => there("last, leave at hand"), 5000)}, no leave: ${await until(() => there("last, no leave"), 5000)}`;
      if (!/^leave at hand: true/.test(said)) throw new Error(said); return said;
    });
    await say("all cases played"); await fetch("/end", { method: "POST" });
  }
})();
