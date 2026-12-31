import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { WelcomePanel } from "../WelcomePanel.js";

// On a short window the words are longer than the panel: they scroll, and the
// button that opens the Diary stands below them, always in view (the browser
// story e2e/diary-timetable.spec.ts looks at both).
afterEach(cleanup);

describe("the Diary's first page", () => {
  it("keeps its button out of the words that scroll, and lets the keyboard reach them", () => {
    render(<WelcomePanel onDismiss={vi.fn()} />);
    const panel = screen.getByRole("dialog", { name: "Using the Diary" });
    const words = within(panel).getByRole("region", { name: "How the Diary works" });
    const open = within(panel).getByRole("button", { name: "Open Diary" });
    expect(words.contains(open)).toBe(false);
    expect(within(words).getByRole("heading", { name: "Using the Diary" })).toBeTruthy();
    expect(words.tabIndex).toBe(0);
    expect(document.activeElement).toBe(open);

    // Tab goes from the button to the words and back, never out of the panel.
    fireEvent.keyDown(open, { key: "Tab" });
    expect(document.activeElement).toBe(words);
    fireEvent.keyDown(words, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(open);
  });
});
