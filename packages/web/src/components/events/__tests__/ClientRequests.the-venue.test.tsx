import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientEventScheduleSlot, ConversationSnapshot } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { __resetClockForTests } from "../../../lib/clock-offset.js";
import { forgetUnsentWords } from "../../../lib/unsent-words.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { RIBBON_COPY } from "../../editor/cockpit/when-ribbon-copy.js";
import { ClientRequests } from "../ClientRequests.js";

// ---------------------------------------------------------------------------
// How the client's event page speaks of the venue, and what it calls the place
// where the client writes to it: "Questions for the venue" until the event's
// day, and "Requests" once that day has come, by the venue's own clock.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({ conversation: vi.fn(), list: vi.fn() }));
vi.mock("../../../api/conversations.js", () => ({
  getEventConversation: mocks.conversation,
  listEventRequests: mocks.list,
  createEventRequest: vi.fn(),
  reopenEventRequest: vi.fn(),
  sendMessage: vi.fn(),
}));

const EVENT = "00000000-0000-4000-8000-00000000e001";
/** 18:00 on Saturday 5 June 2027 in Glasgow, 13:00 in New York. */
const STARTS = "2027-06-05T17:00:00.000Z";
const slot: ClientEventScheduleSlot = {
  bookingId: "00000000-0000-4000-8000-0000000000b1", kind: "ink", title: "Chamber dinner",
  space: { id: "00000000-0000-4000-8000-0000000000a1", name: "Grand Hall" }, startsAt: STARTS, endsAt: "2027-06-05T22:00:00.000Z",
};
const BEFORE = "Questions for the venue";
const ON_THE_DAY = "Requests";

/** What the place is called: its heading, and the name a screen reader gives it. */
function called(): { readonly heading: string | null; readonly region: string | null } {
  return {
    heading: screen.getByRole("heading", { level: 2 }).textContent,
    region: document.querySelector(".client-requests")?.getAttribute("aria-label") ?? null,
  };
}
const both = (name: string): ReturnType<typeof called> => ({ heading: name, region: name });

function show(startsAt: string | null = STARTS, timeZone = "Europe/London"): void {
  render(<ClientRequests eventId={EVENT} startsAt={startsAt} slots={[slot]} timeZone={timeZone} />);
}
const pass = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const MINUTE = 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  forgetUnsentWords();
  __resetClockForTests();
  mocks.list.mockResolvedValue([]);
  mocks.conversation.mockImplementation((): Promise<ConversationSnapshot> => Promise.resolve({ eventId: EVENT, threads: [], messages: [], cursor: 0, serverNowMs: Date.now() }));
  useAuthStore.getState().setUser({ id: "00000000-0000-4000-8000-0000000000aa", name: "Morag", email: "morag@example.test", role: "client", platformRole: "none", venueId: null });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  __resetClockForTests();
  useAuthStore.getState().setUser(null);
});

describe("what the place to write to the venue is called", () => {
  it.each([
    ["weeks before", "2027-05-01T12:00:00.000Z", BEFORE],
    ["a minute to midnight on the eve", "2027-06-04T22:59:00.000Z", BEFORE],
    ["a minute past midnight on the day, which by the world's clock is still the eve", "2027-06-04T23:01:00.000Z", ON_THE_DAY],
    ["during the event", "2027-06-05T19:00:00.000Z", ON_THE_DAY],
    ["past midnight, with the event's day over", "2027-06-05T23:30:00.000Z", ON_THE_DAY],
  ])("%s", (_when, now, name) => {
    vi.setSystemTime(now);
    show();
    expect(called()).toEqual(both(name));
  });

  it("goes by the clock of the venue the event is at", () => {
    // Half past eleven on the eve in New York, and the day itself in Glasgow.
    vi.setSystemTime("2027-06-05T03:30:00.000Z");
    show(STARTS, "America/New_York");
    expect(called()).toEqual(both(BEFORE));
    cleanup();
    vi.setSystemTime("2027-06-05T04:30:00.000Z");
    show(STARTS, "America/New_York");
    expect(called()).toEqual(both(ON_THE_DAY));
  });

  it("is a place for questions while the event has no day", () => {
    vi.setSystemTime("2027-06-05T19:00:00.000Z");
    show(null);
    expect(called()).toEqual(both(BEFORE));
  });

  it("changes over at the venue's midnight on a page that stays open, also with no connection, and takes nothing that is being written", async () => {
    vi.setSystemTime("2027-06-04T22:50:00.000Z");
    show();
    await pass(0);
    fireEvent.click(screen.getByRole("button", { name: "Ask for something" }));
    const words = screen.getByLabelText<HTMLInputElement>("Anything to add");
    fireEvent.change(words, { target: { value: "By the north door." } });
    words.focus();
    // From here on nothing answers, so no reading brings the page the new day.
    mocks.list.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    mocks.conversation.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    await pass(9 * MINUTE);
    expect(called()).toEqual(both(BEFORE));
    await pass(2 * MINUTE);
    expect(called()).toEqual(both(ON_THE_DAY));
    expect(screen.getByLabelText("Anything to add")).toBe(words);
    expect(words.value).toBe("By the north door.");
    expect(document.activeElement).toBe(words);
  });

  it("goes by the venue's clock and not by a phone's that is an hour fast", async () => {
    // The phone says half past midnight on the day; the venue, half past eleven on the eve.
    vi.setSystemTime("2027-06-04T23:30:00.000Z");
    mocks.conversation.mockImplementation(() => Promise.resolve({ eventId: EVENT, threads: [], messages: [], cursor: 0, serverNowMs: Date.now() - 60 * MINUTE }));
    show();
    await pass(0);
    expect(called()).toEqual(both(BEFORE));
  });
});

describe("how the client's event page speaks of the venue", () => {
  it("asks the venue, in what is read and in what a screen reader says", async () => {
    vi.setSystemTime("2027-05-01T12:00:00.000Z");
    show();
    await pass(0);
    expect(screen.getByText("Ask the venue for something on the day: more chairs, the sound, the room temperature. It reaches the team on the floor within a second, and you will see who has it.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ask for something" }));
    expect(within(screen.getByRole("region", { name: BEFORE })).getByRole("form", { name: "Ask the venue for something" })).toBeTruthy();
  });

  it("is found by what the planner calls it, whatever the day", async () => {
    for (const now of ["2027-05-01T12:00:00.000Z", STARTS]) {
      vi.setSystemTime(now);
      show();
      await pass(0);
      const press = within(document.querySelector<HTMLElement>(".client-requests") ?? document.body).getByRole("button").textContent ?? "";
      for (const line of [RIBBON_COPY.secondTimeClient("19:30"), RIBBON_COPY.secondTimeSent("19:30"), RIBBON_COPY.secondTimeUnasked("19:30", true), RIBBON_COPY.secondTimeUnasked("19:30", false)]) {
        expect(line).toContain(`“${press}”`);
      }
      cleanup();
    }
  });

  // Every sentence the page can draw, also those that no other case brings up.
  it("says \"the house\" nowhere", () => {
    const src = join(import.meta.dirname, "../../..");
    const files = [
      ...readdirSync(join(src, "components/events")).filter((name) => /(?<!\.test)\.tsx?$/u.test(name)).map((name) => `components/events/${name}`),
      "pages/ClientEventPage.tsx", "hooks/use-event-conversation.ts", "hooks/use-event-requests.ts",
    ];
    expect(files).toEqual(expect.arrayContaining(["components/events/ClientRequests.tsx", "components/events/ClientReply.tsx"]));
    const said: string[] = [];
    for (const path of files) {
      const file = ts.createSourceFile(path, readFileSync(join(src, path), "utf8"), ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const look = (node: ts.Node): void => {
        if ((ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) && /\bhouse\b/iu.test(node.text)) {
          said.push(`${path}: ${node.text.trim()}`);
        }
        ts.forEachChild(node, look);
      };
      look(file);
    }
    expect(said).toEqual([]);
  });
});
