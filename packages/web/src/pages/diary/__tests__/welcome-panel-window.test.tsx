import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WelcomePanel } from "../components/WelcomePanel.js";

// ---------------------------------------------------------------------------
// The Diary's first-visit panel keeps its one button in the window: at
// 1366 x 641 the button sat 82 px below the window's edge, reached only by
// scrolling inside the panel. The panel is a column whose words scroll and
// whose button stays put; and the button, which has the focus from the
// moment the panel opens, wears the house's ring whenever it has it.
// What the window shows is measured in a browser; this is the sheet and the
// panel's own shape, which a change would break first.
// ---------------------------------------------------------------------------

/** The declarations of the rule written for exactly this selector. */
async function rule(selector: string): Promise<string> {
  const css = await readFile(resolve("src/pages/diary/diary-board.css"), "utf-8");
  for (const block of css.split("}")) {
    const [head, body] = block.split("{");
    const selectors = (head ?? "").replace(/\/\*[\s\S]*?\*\//gu, "").split(",").map((part) => part.trim().replace(/\s+/gu, " "));
    if (selectors.includes(selector)) return (body ?? "").replace(/\s+/gu, " ");
  }
  throw new Error(`no rule for ${selector}`);
}

afterEach(cleanup);

describe("the Diary's first-visit panel keeps its button in the window", () => {
  it("scrolls its words, never the button", async () => {
    const panel = await rule(".diary-welcome");
    expect(panel).toContain("display: flex;");
    expect(panel).toContain("flex-direction: column;");
    expect(panel).toContain("overflow: hidden;");
    expect(panel).toContain("max-height: calc(100dvh - 40px);");
    const words = await rule(".diary-welcome-body");
    expect(words).toContain("min-height: 0;");
    expect(words).toContain("overflow-y: auto;");
    expect(await rule(".diary-welcome > .diary-button")).toContain("flex: none;");
  });

  it("shows where the focus is on its one button, with the house's ring", async () => {
    const ring = await rule(".diary-page .diary-welcome > .diary-button:focus");
    expect(ring).toContain("outline: var(--vv-focus-ring);");
    expect(ring).toContain("outline-offset: var(--vv-focus-ring-offset);");
    expect(ring).toContain("box-shadow: var(--vv-focus-halo);");
  });

  it("draws the button beside the words, not among them, and gives it the focus", () => {
    render(<div className="diary-page"><WelcomePanel onDismiss={vi.fn()} /></div>);
    const dialog = screen.getByRole("dialog", { name: "Using the Diary" });
    const button = screen.getByRole("button", { name: "Open Diary" });
    expect(button.parentElement).toBe(dialog);
    expect(dialog.querySelector(".diary-welcome-body")?.contains(button)).toBe(false);
    expect(document.activeElement).toBe(button);
  });

  // Where the window is short the words scroll; a keyboard reaches them from
  // the button with Tab and scrolls them with the arrow keys.
  it("lets Tab go from the button to its words, a region named by its title", () => {
    render(<div className="diary-page"><WelcomePanel onDismiss={vi.fn()} /></div>);
    const button = screen.getByRole("button", { name: "Open Diary" });
    const words = screen.getByRole("region", { name: "Using the Diary" });
    expect(words.classList.contains("diary-welcome-body")).toBe(true);
    expect(words.tabIndex).toBe(0);
    expect(document.activeElement).toBe(button);
    fireEvent.keyDown(button, { key: "Tab" });
    expect(document.activeElement).toBe(words);
    fireEvent.keyDown(words, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(button);
  });
});
