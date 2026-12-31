import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetClockForTests, observeServerNow } from "../../../lib/clock-offset.js";
import { BoardStrip, DayUnread } from "../DayBoardFoot.js";
import type { BoardNotice } from "../lib/board-notice.js";

// ---------------------------------------------------------------------------
// No press on the notice's button goes unanswered. A try that lands takes the
// notice away; one that fails leaves the very same words as often as not, and
// the strip then says when it was tried. What the board tries by itself each
// minute it does not tell: a screen reader would say it all again.
// ---------------------------------------------------------------------------

const at = (clock: string): number => Date.parse(`2026-12-30T${clock}:00.000Z`);
const OLD: BoardNotice = { band: false, words: "The suppliers are as read at 13:01; they could not be read since. The board tries again each minute.", only: "suppliers", failed: true };
const words = (): string => screen.getByRole("status").textContent ?? "";
const button = (): HTMLElement => screen.getByRole("button", { name: "Try again" });

describe("a press on the board's notice", () => {
  const onPress = vi.fn();
  const strip = (reading: boolean, notice: BoardNotice | null = OLD): ReactElement => (
    <BoardStrip notice={notice} press={notice === null ? null : { says: "Try again", reading, onPress }} timeZone="Europe/London" focusAfter={() => undefined} />
  );

  beforeEach(() => {
    onPress.mockReset();
    // This device's clock is ten minutes slow, and the venue's time is what is said.
    vi.useFakeTimers({ toFake: ["Date"], now: at("12:55") });
    observeServerNow(at("13:05"));
  });
  afterEach(() => { cleanup(); __resetClockForTests(); vi.useRealTimers(); });

  it("is answered with when it was once its try has failed, and a try nobody pressed for is not told", () => {
    const { rerender } = render(strip(false));
    // The board's own try fails.
    rerender(strip(true));
    rerender(strip(false));
    expect(words()).toBe(OLD.words);

    vi.setSystemTime(at("13:02"));
    fireEvent.click(button());
    expect(onPress).toHaveBeenCalledOnce();
    // The read begins a moment later, and takes a minute: nothing is said to have failed before it has.
    expect(words()).toBe(OLD.words);
    rerender(strip(true));
    vi.setSystemTime(at("13:03"));
    expect(words()).toBe(OLD.words);
    rerender(strip(false));
    expect(words()).toBe(`${OLD.words} Tried again at 13:12.`);
    // The board's own next try fails as well: that says nothing new.
    rerender(strip(true));
    rerender(strip(false));
    expect(words()).toBe(`${OLD.words} Tried again at 13:12.`);

    // Pressed again, the last answer stands until there is another.
    vi.setSystemTime(at("13:10"));
    fireEvent.click(button());
    rerender(strip(true));
    expect(words()).toBe(`${OLD.words} Tried again at 13:12.`);
    rerender(strip(false));
    expect(words()).toBe(`${OLD.words} Tried again at 13:20.`);
  });

  it("is for the read on its way, when there is one", () => {
    const { rerender } = render(strip(true));
    vi.setSystemTime(at("13:02"));
    fireEvent.click(button());
    rerender(strip(false));
    expect(words()).toBe(`${OLD.words} Tried again at 13:12.`);
  });

  it("is answered by the words themselves where they have changed", () => {
    const more: BoardNotice = { ...OLD, words: "Couldn’t read again: the suppliers and the requests. Shown as read at 13:01 or later. The board keeps trying.", only: null };
    const { rerender } = render(strip(false));
    fireEvent.click(button());
    rerender(strip(true, more));
    rerender(strip(false, more));
    expect(words()).toBe(more.words);
  });

  it("is over once the notice has gone, and beside a lost line says nothing of its own", () => {
    const { rerender } = render(strip(false));
    fireEvent.click(button());
    rerender(strip(true));
    rerender(strip(false));
    expect(words()).toContain("Tried again");
    rerender(strip(false, null));
    expect(words()).toBe("");
    // The same words may come again, of another day.
    rerender(strip(false));
    expect(words()).toBe(OLD.words);

    const lost: BoardNotice = { band: true, words: "Offline since 13:02 · reconnecting. Showing the day as last read; the words still stand.", only: null, failed: false };
    rerender(strip(false, lost));
    fireEvent.click(button());
    rerender(strip(true, lost));
    rerender(strip(false, lost));
    expect(words()).toBe(lost.words);
  });
});

describe("a button that shows the board at work", () => {
  afterEach(cleanup);

  // day-board-css.test.ts holds what the class keeps for the sign.
  it("has the sign's place from the start, on the strip and where no day could be read", () => {
    render(<BoardStrip notice={OLD} press={{ says: "Try again", reading: false, onPress: () => undefined }} timeZone="Europe/London" focusAfter={() => undefined} />);
    expect(button().classList.contains("dayboard-strip-press")).toBe(true);
    cleanup();
    render(<DayUnread words="The board could not load." triedAt={null} reading={false} onPress={() => undefined} focusAfter={() => undefined} />);
    expect(button().classList.contains("dayboard-strip-press")).toBe(true);
  });
});
