// What a browser does with a tab that somebody has left for another one of the same plan: when does it stop, does it keep its lock, and when do two tabs see what the other wrote?
// Nothing here waits in the left tab for anything: it only says, once a second, that it still runs. The device's own clock is in every line.
(async () => {
  const who = location.pathname.slice(1), begun = Date.now(), wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const lines = []; let sending = false;
  const say = (what) => { lines.push(`${String(Date.now())} ${document.visibilityState} ${what}`); void flush(); };
  const flush = async () => { if (sending || lines.length === 0) return; sending = true; const now = lines.splice(0); try { await fetch(`/say?who=${who}`, { method: "POST", body: now.join("\n"), keepalive: true }); } catch { lines.unshift(...now); } sending = false; };
  for (const [target, name] of [[document, "visibilitychange"], [window, "pagehide"], [window, "pageshow"], [document, "freeze"], [document, "resume"], [window, "blur"], [window, "focus"]]) target.addEventListener(name, () => { say(`event ${name}`); });
  addEventListener("storage", ({ key, newValue }) => { say(`heard ${key}=${newValue}`); });
  addEventListener("error", (event) => { say(`page error ${event.message}`); });
  const locks = async () => { const { held, pending } = await navigator.locks.query(); return `held ${held.map(({ name }) => name).join()} waiting ${pending.map(({ name }) => name).join()}`; };

  if (who === "first") {
    // First by itself: a page that holds a lock is loaded again, eight times. Does the next page get it, and how soon?
    const turn = Number(sessionStorage.getItem("loaded") ?? "0");
    if (turn === 0) say(`${navigator.userAgent}; counts as safe: ${String(isSecureContext)}, has locks: ${String("locks" in navigator)}`);
    const got = await Promise.race([new Promise((done) => { void navigator.locks.request("over a reload", () => { done(true); return new Promise(() => undefined); }); }), wait(6000).then(() => false)]);
    say(`load ${turn}: ${got ? `has the lock of the page before it after ${Date.now() - begun}` : `NOT GIVEN in 6 seconds, ${await locks()}`}`);
    if (turn < 8) { sessionStorage.setItem("loaded", String(turn + 1)); await wait(300); location.reload(); return; }
    // Then left for another page and come back to: a browser may keep the page asleep meanwhile. Whose is the lock while it sleeps, and is the page told that it is gone?
    if (turn === 8) {
      void navigator.locks.request("asleep", () => { say("the page has asleep"); return new Promise(() => undefined); }).then(() => { say("asleep ended"); }, (error) => { say(`asleep taken away: ${error.name}`); });
      await wait(500);
      const back = new Promise((done) => { addEventListener("pageshow", (event) => { say(`come back, kept asleep: ${event.persisted}`); done(true); }, { once: true }); });
      sessionStorage.setItem("loaded", "9"); location.href = "/away"; await back; await wait(1500); say(`after coming back: ${await locks()}`);
    } else say("come back by a fresh load");
    localStorage.clear();
    // Two locks that this tab never gives back by itself, as the bridge's sender does not.
    for (const name of ["plan", "stolen"]) void navigator.locks.request(name, () => { say(`first has ${name}`); return new Promise(() => undefined); }).catch((error) => { say(`first lost ${name}: ${error.name}`); });
    // One that it gives back the moment it is left, and asks for again when somebody is back.
    let giveBack = () => undefined;
    const ask = () => { void navigator.locks.request("polite", () => { say("first has polite"); return new Promise((done) => { giveBack = done; }); }); };
    ask(); document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") { giveBack(); say("first gave polite back"); } else ask(); });
    await wait(1500);
    await fetch("/open?to=/second", { method: "POST" });
    for (let n = 0; ; n += 1) { localStorage.setItem("first beats", String(n)); say(`beat ${n}, reads second=${localStorage.getItem("second beats")}`); await wait(1000); }
  }
  if (who === "away") {
    const asked = Date.now(); let got = null;
    void navigator.locks.request("asleep", () => { got = Date.now() - asked; return new Promise((done) => setTimeout(done, 200)); }).catch(() => undefined);
    await wait(4000); say(`while the page sleeps: its lock ${got === null ? "NOT GIVEN in 4 seconds" : `came after ${got}`}, ${await locks()}`); await wait(500);
    history.back(); return;
  }
  if (who === "second") {
    say("opened");
    for (const name of ["plan", "polite"]) void navigator.locks.request(name, () => { say(`second has ${name} after ${Date.now() - begun}`); return new Promise(() => undefined); });
    let stole = false;
    for (let n = 0; n < 300; n += 1) {
      localStorage.setItem("second beats", String(n));
      say(`beat ${n}, reads first=${localStorage.getItem("first beats")}${n % 10 === 0 ? `, ${await locks()}` : ""}`);
      if (n === 240 && !stole) { stole = true; void navigator.locks.request("stolen", { steal: true }, () => { say("second has stolen"); return new Promise(() => undefined); }).catch((error) => { say(`steal refused: ${error.name}`); }); }
      await wait(1000);
    }
    say(`the end, ${await locks()}`); await wait(1500);
    await fetch("/end", { method: "POST" });
  }
})();
