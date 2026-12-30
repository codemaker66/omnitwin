import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActivityIndicator, ActivityStatus } from "../Activity.js";

afterEach(cleanup);

describe("shared activity feedback", () => {
  it("announces the actual work once and hides decorative particles", () => {
    const { container } = render(<ActivityStatus>Saving the layout…</ActivityStatus>);
    expect(screen.getByRole("status").textContent).toBe("Saving the layout…");
    expect(screen.getByRole("status").getAttribute("aria-live")).toBe("polite");
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelectorAll(".vv-activity-standing").length).toBeGreaterThan(0);
  });

  it("reports measured progress and never invents a percentage", () => {
    const { rerender } = render(<ActivityStatus>Opening the room…</ActivityStatus>);
    expect(screen.queryByRole("progressbar")).toBeNull();
    rerender(<ActivityStatus progress={37}>Uploading photograph…</ActivityStatus>);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("37");
    expect(screen.getByRole("progressbar").getAttribute("aria-label")).toBe("Uploading photograph…");
    rerender(<ActivityStatus progress={Number.NaN}>Opening the room…</ActivityStatus>);
    expect(screen.queryByRole("progressbar")).toBeNull();
    rerender(<ActivityStatus progress={Infinity}>Opening the room…</ActivityStatus>);
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("bounds measured progress and removes all motion when work ends", () => {
    const { rerender, container } = render(<ActivityStatus progress={-9}>Uploading…</ActivityStatus>);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("0");
    rerender(<ActivityStatus progress={108}>Uploading…</ActivityStatus>);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("100");
    rerender(<span>Saved</span>);
    expect(screen.queryByRole("status")).toBeNull();
    expect(container.querySelector("svg")).toBeNull();
  });

  it("fits an inline button without changing its accessible name", () => {
    const { container } = render(<button disabled aria-busy="true"><ActivityIndicator size={16} />Saving…</button>);
    expect(screen.getByRole("button", { name: "Saving…" })).toBeTruthy();
    expect(container.querySelector("svg")?.getAttribute("width")).toBe("16");
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("a mark whose work has only begun", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const dots = (mark: HTMLElement): readonly Element[] => [...mark.querySelectorAll(".vv-activity-particle")];

  it("stands at once, and moves only when the work lasts", () => {
    const { container } = render(<ActivityIndicator size={28} />);
    expect(container.querySelectorAll(".vv-activity-standing").length).toBeGreaterThan(0);
    vi.advanceTimersByTime(299);
    expect(dots(container)).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(dots(container)).toHaveLength(56);
  });

  it.each([["full", 28, 56], ["small", 16, 28]])("draws every dot of a %s mark where its movement begins", (_kind, size, count) => {
    const { container } = render(<ActivityIndicator size={size} />);
    // A dot begins at its left edge and is as wide as the first half of its outline goes.
    const drawn = [...container.querySelectorAll(".vv-activity-standing")].flatMap((stroke) =>
      [...(stroke.getAttribute("d") ?? "").matchAll(/M(-?[\d.]+) (-?[\d.]+)a([\d.]+)/gu)].map(([, left, y, r]) => ({
        accent: stroke.classList.contains("vv-activity-standing--accent"),
        x: Number(left) + Number(r), y: Number(y), r: Number(r), depth: Number(stroke.getAttribute("opacity")),
      })));
    expect(drawn).toHaveLength(count);
    vi.advanceTimersByTime(300);
    const moving = dots(container).map((dot) => {
      const style = (dot as SVGCircleElement).style;
      const [, x, y, scale] = /translate\((.+)px, (.+)px\) scale\((.+)\)/u.exec(style.getPropertyValue("--vv-sphere-a")) ?? [];
      return {
        accent: dot.classList.contains("vv-activity-particle--accent"),
        x: Number(x), y: Number(y), r: Number(dot.getAttribute("r")) * Number(scale), depth: Number(style.getPropertyValue("--vv-depth")),
      };
    });
    expect(moving).toHaveLength(count);
    for (const dot of moving) {
      const near = drawn.filter((one) => Math.abs(one.x - dot.x) < 0.05 && Math.abs(one.y - dot.y) < 0.05);
      expect(near).toHaveLength(1);
      expect(near[0]?.accent).toBe(dot.accent);
      expect(near[0]?.r).toBeCloseTo(dot.r, 1);
      expect(Math.abs((near[0]?.depth ?? 0) - dot.depth)).toBeLessThan(0.09);
    }
  });

  it("puts nothing in when the work ends first", () => {
    const { container, unmount } = render(<ActivityIndicator size={28} />);
    vi.advanceTimersByTime(100);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(container.innerHTML).toBe("");
  });

  it("has one set of dots, of its own size", () => {
    const { container, rerender } = render(<ActivityIndicator size={28} />);
    vi.advanceTimersByTime(300);
    rerender(<ActivityIndicator size={28} className="is-other" />);
    vi.advanceTimersByTime(300);
    expect(dots(container)).toHaveLength(56);
    rerender(<ActivityIndicator size={16} />);
    expect(dots(container)).toHaveLength(0);
    vi.advanceTimersByTime(300);
    expect(dots(container).map((dot) => dot.getAttribute("r"))).toEqual(Array.from({ length: 28 }, () => "1.8"));
  });

  it("gives each mark dots of its own", () => {
    const { container } = render(<><ActivityIndicator size={56} /><ActivityIndicator size={40} /></>);
    vi.advanceTimersByTime(300);
    expect([...container.querySelectorAll("svg")].map((mark) => mark.querySelectorAll(".vv-activity-particle").length)).toEqual([56, 56]);
  });
});
