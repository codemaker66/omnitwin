import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import type { NextSetupSheet, NextSetupSheets } from "@omnitwin/types";
import { NextSheets } from "../NextSheets.js";

// ---------------------------------------------------------------------------
// The next setup sheets as the first screen's panel says them (T-1159): the
// day in the desk's own words on the venue's clock, the room, what the event
// is called, and one link for all of it.
// ---------------------------------------------------------------------------

const NOW = Date.parse("2026-12-28T09:40:00.000Z");

const id = (last: number): string => `00000000-0000-4000-8000-${String(last).padStart(12, "0")}`;

let made = 0;
function sheet(values: Partial<NextSetupSheet> = {}): NextSetupSheet {
  made += 1;
  return {
    configurationId: id(made), eventId: id(500 + made), title: "Sinclair wedding", room: "Grand Hall", layout: null,
    startsAt: "2026-12-29T17:00:00.000Z", endsAt: "2026-12-29T23:30:00.000Z", ...values,
  };
}

function show(sheets: readonly NextSetupSheet[], rest: Partial<NextSetupSheets> = {}, nowMs = NOW): void {
  render(<MemoryRouter><NextSheets answer={{ timeZone: "Europe/London", sheets: [...sheets], more: 0, ...rest }} nowMs={nowMs} /></MemoryRouter>);
}

const rows = (): readonly (readonly (string | null)[])[] =>
  within(screen.getByRole("list")).getAllByRole("link").map((link) => [...link.children].map((part) => part.textContent));

afterEach(cleanup);

describe("the next setup sheets", () => {
  it("are each one link to the sheet of that event, with when, where and what", () => {
    const wedding = sheet();
    const lunch = sheet({ title: "Guild lunch", room: "Saloon", startsAt: "2027-01-02T13:00:00.000Z", endsAt: "2027-01-02T16:00:00.000Z" });
    show([wedding, lunch]);
    expect(screen.getByRole("region", { name: "Setup sheets, next seven days" })).toBeDefined();
    expect(rows()).toEqual([["Tomorrow 17:00 · Grand Hall", "Sinclair wedding"], ["Sat 2 Jan 13:00 · Saloon", "Guild lunch"]]);
    expect(screen.getByRole("link", { name: "Setup sheet: Sinclair wedding, tomorrow, Tuesday 29 December, 17:00, Grand Hall" }).getAttribute("href"))
      .toBe(`/hallkeeper/${wedding.configurationId}?eventId=${wedding.eventId}`);
    expect(screen.getByRole("link", { name: "Setup sheet: Guild lunch, Saturday 2 January, 13:00, Saloon" }).getAttribute("href"))
      .toBe(`/hallkeeper/${lunch.configurationId}?eventId=${lunch.eventId}`);
  });

  it("say the day on the venue's clock, whatever the reader's own is", () => {
    // 23:30 on Tuesday in Glasgow is Wednesday in Helsinki; and past midnight, last night's wedding is yesterday's.
    const late = sheet({ startsAt: "2026-12-29T23:30:00.000Z", endsAt: "2026-12-30T02:00:00.000Z" });
    show([late]);
    expect(rows()[0]?.[0]).toBe("Tomorrow 23:30 · Grand Hall");
    cleanup();
    show([late], { timeZone: "Europe/Helsinki" });
    expect(rows()[0]?.[0]).toBe("Wed 30 Dec 01:30 · Grand Hall");
    cleanup();
    show([late], {}, Date.parse("2026-12-29T12:00:00.000Z"));
    expect(rows()[0]?.[0]).toBe("Today 23:30 · Grand Hall");
    cleanup();
    show([late], {}, Date.parse("2026-12-30T00:15:00.000Z"));
    expect(rows()[0]?.[0]).toBe("Yesterday 23:30 · Grand Hall");
  });

  it("tell two sheets of one booking apart by the layout's name", () => {
    show([sheet({ layout: "Ceremony" }), sheet({ layout: "Dinner" })]);
    expect(rows().map(([where]) => where)).toEqual(["Tomorrow 17:00 · Grand Hall · Ceremony", "Tomorrow 17:00 · Grand Hall · Dinner"]);
    expect(screen.getByRole("link", { name: /, 17:00, Grand Hall, Dinner$/u })).toBeDefined();
  });

  it.each([
    [3, "And 3 more on the Day Board"],
    [1, "And 1 more on the Day Board"],
    [null, "The Day Board has the rest"],
  ])("lead to the Day Board for the rest: %s", (more, words) => {
    show([sheet()], { more });
    expect(screen.getByRole("link", { name: words }).getAttribute("href")).toBe("/hallkeeper/today");
  });

  it("say nothing of a rest that there is not", () => {
    show([sheet()]);
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });

  it("leave out one that is over since it was read, and are not there once all are", () => {
    const morning = sheet({ title: "Breakfast", startsAt: "2026-12-28T08:00:00.000Z", endsAt: "2026-12-28T10:00:00.000Z" });
    const wedding = sheet();
    show([morning, wedding], {}, Date.parse("2026-12-28T09:59:59.000Z"));
    expect(rows().map(([, title]) => title)).toEqual(["Breakfast", "Sinclair wedding"]);
    cleanup();
    show([morning, wedding], {}, Date.parse("2026-12-28T10:00:00.000Z"));
    expect(rows().map(([, title]) => title)).toEqual(["Sinclair wedding"]);
    cleanup();
    show([morning], {}, Date.parse("2026-12-28T10:00:00.000Z"));
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("are not there with none to name", () => {
    show([]);
    expect(document.body.textContent).toBe("");
  });

  it("stand on a zone that this browser does not know, and with a long name whole for a screen reader", () => {
    const title = "The Incorporation of Bonnetmakers and Dyers of Glasgow, annual dinner and prize-giving with their guests";
    show([sheet({ title })], { timeZone: "Nowhere/Known" });
    expect(rows()).toEqual([["Tomorrow 17:00 · Grand Hall", title]]);
    expect(screen.getByRole("link").getAttribute("aria-label")).toContain(title);
  });
});
