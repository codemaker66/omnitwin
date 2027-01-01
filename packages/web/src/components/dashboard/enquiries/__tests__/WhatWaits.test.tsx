import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { WhatWaits, type WaitingItem } from "../WhatWaits.js";

const DEPOSITS: WaitingItem = { key: "deposits-not-on-record", words: "3 deposits not on record", leads: "show them on the Proposals desk", href: "/dashboard?view=proposals&deposit=to_come" };
const REQUESTS: WaitingItem = { key: "requests-waiting", words: "1 request waiting", leads: "open it", href: "/hallkeeper/today" };

function draw(items: readonly (WaitingItem | null)[]): void {
  render(<MemoryRouter><WhatWaits items={items} /></MemoryRouter>);
}

afterEach(cleanup);

describe("what waits elsewhere, on the first screen", () => {
  it("is one line of links in the order given, each with its number and where it leads", () => {
    draw([REQUESTS, null, DEPOSITS]);
    const links = within(screen.getByRole("list", { name: "Waiting on other desks" })).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(["1 request waiting", "3 deposits not on record"]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([REQUESTS.href, DEPOSITS.href]);
    expect(screen.getByRole("link", { name: "3 deposits not on record: show them on the Proposals desk" })).toBe(links[1]);
  });

  it("says nothing where nothing waits or nothing is known, and keeps its place", () => {
    draw([null, null]);
    expect(screen.getByTestId("what-waits").textContent).toBe("");
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("with all four at once on a phone, is swiped sideways, and makes the page neither taller nor wider", () => {
    // jsdom lays nothing out, so this holds the rules themselves: a grid takes what cannot get narrower as its own least width.
    const css = readFileSync(resolve("src/components/dashboard/enquiries/EnquiriesDesk.css"), "utf8").replaceAll(/\/\*[\s\S]*?\*\//gu, "");
    const rule = (selector: string): string => css.split(`\n${selector} {`)[1]?.split("}")[0] ?? "";
    expect(rule(".enq-waits")).toMatch(/\bmin-width: 0;/u);
    expect(rule(".enq-waits ul")).toMatch(/\boverflow-x: auto;/u);
    expect(rule(".enq-waits li")).toMatch(/\bmin-width: \d+px;/u);
  });
});
