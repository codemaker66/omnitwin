// Checks the photographing tool itself. The first two screens must be ok: one route answered with a chosen status, and a
// phone with nobody signed in. The third asks for five things the stand-in was not told about, so this run MUST fail,
// with exactly those five listed.
import { photograph, roundsOfTen, PLAN } from "./frames-lib.mjs";

await photograph(async (session) => {
  await session.open({ name: "schedule-503", as: "manager", viewport: [1366, 641], objects: roundsOfTen(2, PLAN), answers: { "GET /calendar/layout-timeline": { status: 503, times: 1 } } }, async (shot) => {
    await shot.page.getByText("The schedule could not be loaded. Your current layout is unchanged.").waitFor({ state: "visible", timeout: 20000 });
    await shot.take("schedule-503");
    // Answered once so; asked again, the stand-in gives its usual answer, which the page must take.
    await shot.page.getByRole("button", { name: "Retry", exact: true }).click();
    await shot.page.getByText("No room phases this day").first().waitFor({ state: "visible", timeout: 20000 });
    await shot.take("schedule-read-again");
  });
  await session.open({ name: "phone-visitor", as: "visitor", device: "phone", objects: roundsOfTen(2, PLAN) }, async (shot) => { await shot.take("phone-visitor"); });
  await session.open({ name: "asks-for-unknown", as: "staff" }, async (shot) => {
    const got = await shot.page.evaluate(async () => {
      const ask = (address, options) => fetch(address, options).then((answer) => answer.status, () => "refused");
      const socket = new Promise((done) => { const one = new WebSocket("ws://localhost:3001/ws/unknown"); one.onclose = () => { done("closed"); }; });
      return [await ask("http://localhost:3001/not-told"), await ask("http://localhost:3001/not-told", { method: "DELETE" }), await ask("https://example.com/"),
        await ask("/api/not-told", { method: "POST" }), await socket];
    });
    await shot.take("asks-for-unknown", { facts: { got } });
  });
});
