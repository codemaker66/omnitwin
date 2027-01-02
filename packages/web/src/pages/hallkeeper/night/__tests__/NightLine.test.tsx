import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { SATURDAY } from "../../../../test/night-board.js";
import { NightLines } from "../NightLine.js";
import type { BoardNight } from "../use-board-nights.js";

const { ahead } = vi.hoisted(() => ({ ahead: vi.fn<() => void>() }));
vi.mock("../night-panel-code.js", () => ({ loadNightCloseAhead: ahead }));

const LINE: BoardNight = { day: SATURDAY, last: false, closeWaits: false, title: "Close the night", words: "1 of 2 rooms done · lock-up 4 of 6", calls: null, closed: false, toLookThrough: null };
const onPress = vi.fn<(day: string) => void>();
const focusTheDay = vi.fn<() => void>();

function Sheet({ lines = [LINE], open = null, unplaced = false }: {
  readonly lines?: readonly BoardNight[]; readonly open?: string | null; readonly unplaced?: boolean;
}): ReactElement {
  return (
    <NightLines lines={lines} unplaced={unplaced} left={false} openDay={open} panelId="panel" onPress={onPress} focusTheDay={focusTheDay}>
      <section id="panel"><button type="button">Inside the night</button></section>
    </NightLines>
  );
}

const line = (): HTMLElement => screen.getByRole("button", { name: /^Close the night/u });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the night's line on the sheet", () => {
  it("is one press with its few words, and opens nothing by itself", () => {
    render(<Sheet />);
    expect(screen.getByRole("button", { name: "Close the night 1 of 2 rooms done · lock-up 4 of 6" }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "Inside the night" })).toBeNull();
    fireEvent.click(line());
    expect(onPress.mock.calls).toEqual([[SATURDAY]]);
  });

  it("says in a word what its copper mark means", () => {
    const { rerender } = render(<Sheet lines={[{ ...LINE, calls: "next" }]} />);
    expect(screen.getByRole("button", { name: /lock-up 4 of 6 Next$/u })).toBeTruthy();
    rerender(<Sheet lines={[{ ...LINE, calls: "look" }]} />);
    expect(screen.getByRole("button", { name: /lock-up 4 of 6 Look at it$/u })).toBeTruthy();
  });

  it("has the office's way to look the night through under the line, beside the press and not in it", () => {
    const { container, rerender } = render(<MemoryRouter><Sheet /></MemoryRouter>);
    expect(container.querySelector("a")).toBeNull();
    rerender(<MemoryRouter><Sheet lines={[{ ...LINE, last: true, title: "Last night", words: "Closed at 00:42 by Elaine Kerr", closed: true, toLookThrough: "2 things to look through" }]} /></MemoryRouter>);
    const lead = screen.getByRole("link", { name: "2 things to look through: last night" });
    expect(lead.getAttribute("href")).toBe(`/dashboard?view=nights&night=${SATURDAY}`);
    expect(screen.getByRole("button", { name: "Last night Closed at 00:42 by Elaine Kerr" }).contains(lead)).toBe(false);
    fireEvent.click(lead);
    expect(onPress).not.toHaveBeenCalled();
  });

  it("says that nobody can tell yet which night it is, where its line would stand, and nothing where that is known", () => {
    const { container, rerender } = render(<Sheet lines={[]} unplaced />);
    expect(screen.getByRole("region", { name: "The night" }).textContent)
      .toBe("Which night it is could not be read from the venue yet. It is tried again every half minute. What you pressed before stays on this device.");
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<Sheet lines={[]} />);
    expect(container.textContent).toBe("");
  });

  it("names what it opened, under itself", () => {
    render(<Sheet open={SATURDAY} />);
    expect([line().getAttribute("aria-expanded"), line().getAttribute("aria-controls")]).toEqual(["true", "panel"]);
    expect(line().parentElement?.contains(screen.getByRole("button", { name: "Inside the night" }))).toBe(true);
  });

  it("has the keyboard back when the night is put away from inside it", () => {
    const { rerender } = render(<Sheet open={SATURDAY} />);
    act(() => { screen.getByRole("button", { name: "Inside the night" }).focus(); });
    rerender(<Sheet />);
    expect(document.activeElement).toBe(line());
    expect(focusTheDay).not.toHaveBeenCalled();
  });

  it("takes the keyboard from nobody who has gone on meanwhile", () => {
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    const { rerender } = render(<Sheet open={SATURDAY} />);
    act(() => { elsewhere.focus(); });
    rerender(<Sheet />);
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  it("sends the keyboard to the day where the night that was put away has no line any more", () => {
    const { rerender } = render(<Sheet open={SATURDAY} />);
    act(() => { screen.getByRole("button", { name: "Inside the night" }).focus(); });
    rerender(<Sheet lines={[]} />);
    expect(focusTheDay).toHaveBeenCalledTimes(1);
  });

  it("asks for the panel as soon as somebody comes near it", () => {
    render(<Sheet />);
    expect(ahead).not.toHaveBeenCalled();
    act(() => { line().focus(); });
    expect(ahead).toHaveBeenCalled();
  });
});
