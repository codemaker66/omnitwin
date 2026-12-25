import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WaitingWorkLines, type WaitingLine } from "../WaitingWorkLines.js";

// ---------------------------------------------------------------------------
// The lines of work that waits on a device: what is pressed is done once, what
// cannot be brought back is asked about in the line's own place, and neither
// the words of a result nor the keyboard's place is lost when a line goes.
// ---------------------------------------------------------------------------

afterEach(cleanup);

const LIFT = { key: "lift", item: "Issue “Lift”", words: "Elaine wrote the issue “Lift”." };

/** Two lines, of which a removed one goes. */
function Lines({ remove, send = () => Promise.resolve(null) }: { readonly remove: () => Promise<string>; readonly send?: () => Promise<string | null> }): React.ReactElement {
  const [gone, setGone] = useState(false);
  const lines: WaitingLine[] = [
    ...(gone ? [] : [{ ...LIFT, actions: [
      { label: "Send it", onPress: send },
      { label: "Remove it", ask: "Remove it for good?", onPress: () => remove().then((said) => { setGone(true); return said; }) },
    ] }]),
    { key: "hoist", item: "Issue “Hoist”", words: "Elaine wrote the issue “Hoist”.", actions: [] },
  ];
  return <WaitingWorkLines lines={lines} lineClassName="line" buttonClassName="button" />;
}

const lift = (): HTMLElement => screen.getByRole("group", { name: "Issue “Lift” waits on this tablet" });

describe("the lines of work that waits on a device", () => {
  it("asks in place before anything goes for good, with the safe answer under the keyboard", () => {
    const remove = vi.fn(() => Promise.resolve("Removed."));
    render(<Lines remove={remove} />);
    fireEvent.click(within(lift()).getByRole("button", { name: "Remove it: Issue “Lift”" }));
    expect(within(lift()).getByText("Remove it for good?")).toBeTruthy();
    const keep = within(lift()).getByRole("button", { name: "Keep it" });
    expect(document.activeElement).toBe(keep);
    fireEvent.click(keep);
    expect(remove).not.toHaveBeenCalled();
    expect(within(lift()).queryByText("Remove it for good?")).toBeNull();
    expect(within(lift()).getByRole("button", { name: "Send it: Issue “Lift”" })).toBeTruthy();
  });

  it("does it once, says what came of it, and keeps the keyboard's place among the lines", async () => {
    const remove = vi.fn(() => Promise.resolve("Removed."));
    render(<Lines remove={remove} />);
    fireEvent.click(within(lift()).getByRole("button", { name: /^Remove it/u }));
    const sure = within(lift()).getByRole("button", { name: "Remove it" });
    sure.focus();
    fireEvent.click(sure);
    fireEvent.click(sure);
    expect(await screen.findByText("Removed.")).toBeTruthy();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("group", { name: /Lift/u })).toBeNull();
    expect(screen.getByRole("group", { name: /Hoist/u })).toBeTruthy();
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.getByRole("status").textContent).toBe("Removed.");
  });

  it("says so when the device could not do it, and the line stays", async () => {
    render(<Lines remove={() => Promise.reject(new Error("no"))} />);
    fireEvent.click(within(lift()).getByRole("button", { name: /^Remove it/u }));
    fireEvent.click(within(lift()).getByRole("button", { name: "Remove it" }));
    expect(await screen.findByText("That did not work on this tablet. Try again.")).toBeTruthy();
    expect(lift()).toBeTruthy();
  });

  it("never takes the keyboard from somewhere else on the page while its lines are read again", async () => {
    const { rerender } = render(<><input aria-label="Title" /><WaitingWorkLines lines={[{ ...LIFT, actions: [] }]} lineClassName="line" buttonClassName="button" /></>);
    const title = screen.getByRole("textbox", { name: "Title" });
    title.focus();
    await act(async () => {
      rerender(<><input aria-label="Title" /><WaitingWorkLines lines={[]} lineClassName="line" buttonClassName="button" /></>);
      await Promise.resolve();
    });
    expect(document.activeElement).toBe(title);
  });

  it("takes back what it said once that is over, and says nothing of it again", async () => {
    const line = { ...LIFT, actions: [{ label: "Take it", onPress: () => Promise.resolve("The form holds words.") }] };
    const lines = (over: boolean): React.ReactElement => <WaitingWorkLines lines={[line]} lineClassName="line" buttonClassName="button" saidIsOver={over} />;
    const { rerender } = render(lines(false));
    fireEvent.click(within(lift()).getByRole("button", { name: /^Take it/u }));
    expect(await screen.findByText("The form holds words.")).toBeTruthy();
    rerender(lines(true));
    expect(screen.getByRole("status").textContent).toBe("");
    rerender(lines(false));
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("has its status line on the page before there are words in it", () => {
    render(<WaitingWorkLines lines={[]} lineClassName="line" buttonClassName="button" />);
    expect(screen.getByRole("status").textContent).toBe("");
  });
});
