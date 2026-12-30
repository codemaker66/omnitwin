import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { NightPhoto } from "@omnitwin/types";
import { NightPhotos } from "../NightPhotos.js";

afterEach(cleanup);

const photo = (id: string, readUrl: string | null = `https://pictures.example.test/${id}`): NightPhoto => ({ id, readUrl });
const small = (name: string): HTMLElement => screen.getByRole("button", { name });
const CHAIR = "a gilt chair";

describe("the photographs of a thing", () => {
  it("opens one large by a press, and gives the keyboard back when Escape puts it away", async () => {
    const onDeskKey = vi.fn();
    render(<div onKeyDown={(event) => { onDeskKey(event.key, event.defaultPrevented); }}><NightPhotos photos={[photo("one"), photo("two")]} of={CHAIR} /></div>);
    const second = small("Open photograph 2 of 2, large");
    second.focus();
    fireEvent.click(second);
    const large = screen.getByRole("dialog", { name: "Photograph 2 of 2" });
    expect(within(large).getByRole("img").getAttribute("src")).toBe("https://pictures.example.test/two");
    expect(large.textContent).toContain(CHAIR);
    const close = within(large).getByRole("button", { name: "Close" });
    await waitFor(() => { expect(document.activeElement).toBe(close); });
    fireEvent.keyDown(close, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(second);
    // The desk under it is told that this Escape is spent.
    expect(onDeskKey.mock.calls).toEqual([["Escape", true]]);
  });

  it("is put away by a press on the picture, and by Escape where the keyboard is elsewhere", () => {
    render(<NightPhotos photos={[photo("one")]} of={CHAIR} />);
    fireEvent.click(small("Open photograph, large"));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("img"));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(small("Open photograph, large"));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says so where one cannot be shown, and shows it once a read brings an address that answers", () => {
    const { rerender } = render(<NightPhotos photos={[photo("one", null)]} of={CHAIR} />);
    expect(screen.getByText("The photograph cannot be shown just now.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<NightPhotos photos={[photo("one", "https://pictures.example.test/later")]} of={CHAIR} />);
    expect(small("Open photograph, large").querySelector("img")?.getAttribute("src")).toBe("https://pictures.example.test/later");
  });

  it("stays open and says so when the picture stops answering while it is large", () => {
    render(<NightPhotos photos={[photo("one")]} of={CHAIR} />);
    fireEvent.click(small("Open photograph, large"));
    fireEvent.error(within(screen.getByRole("dialog")).getByRole("img"));
    expect(screen.getByRole("dialog").textContent).toContain("This photograph cannot be shown just now.");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("button")).toBeNull();
  });
});
