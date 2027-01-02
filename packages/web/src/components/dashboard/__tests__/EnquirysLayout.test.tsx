import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EnquiryPlan } from "@omnitwin/types/enquiry-plan";
import { ApiError } from "../../../api/client.js";
import { LayoutTheySent } from "../enquiries/EnquirysLayout.js";
import { PANEL_OPENING_MS } from "../enquiries/enquiry-landing.js";

// ---------------------------------------------------------------------------
// The layout that came with an enquiry, drawn at the enquiries' desk: the
// version its sender had on screen, and not the layout as it stands now.
// ---------------------------------------------------------------------------

const { getEnquiryPlan } = vi.hoisted(() => ({ getEnquiryPlan: vi.fn<(id: string, signal?: AbortSignal) => Promise<EnquiryPlan>>() }));
vi.mock("../../../api/enquiries.js", () => ({ getEnquiryPlan }));

const SENT = { version: 2, sentAt: "2026-12-28T10:06:00.000Z", savedSince: false };
const piece = (n: number, category: string, collisionType: "box" | "cylinder", x: number) => ({
  objectId: `f1c70000-0022-4000-9000-00000000000${String(n)}`, assetDefinitionId: "a1ef4d89-7786-5878-bee1-87b3fac28200",
  name: category === "table" ? "6ft Round Table" : "Chiavari Chair", category, x, z: 0, rotationY: 0, scale: 1, widthM: 1.83, depthM: 1.83, collisionType,
});
const PLAN: EnquiryPlan = {
  version: 2, sentAt: SENT.sentAt,
  drawing: {
    room: "Grand Hall",
    floorPlan: { coordinateSpace: "real_m_v1", outline: [{ x: -10, z: -5 }, { x: 10, z: -5 }, { x: 10, z: 5 }, { x: -10, z: 5 }], objects: [piece(1, "table", "cylinder", -4), piece(2, "table", "cylinder", 4), piece(3, "chair", "box", 0)] },
    items: [{ name: "6ft Round Table", category: "table", qty: 2 }, { name: "Chiavari Chair", category: "chair", qty: 1 }],
  },
};
const drawn = (): HTMLElement | null => screen.queryByRole("img", { name: "The layout as they sent it: 3 pieces in the Grand Hall" });
/** What a screen reader is told of it: the one line that is in the section from the start. */
const told = (): string | null | undefined => document.querySelector("p[role=status]")?.textContent;
const layout = (id = "enquiry-a", layoutAsSent: boolean | null = null, planSent = SENT) =>
  <LayoutTheySent key={id} enquiryId={id} configurationId={`plan-of-${id}`} planSent={planSent} layoutAsSent={layoutAsSent} />;

beforeEach(() => { getEnquiryPlan.mockReset(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("the layout that came with an enquiry", () => {
  it("is drawn with its version, when it went and how many of each it has", async () => {
    getEnquiryPlan.mockResolvedValue(PLAN);
    render(layout());
    // Which version it is stands before the drawing has come.
    expect(screen.getByText("Version 2, sent Mon 28 Dec, 10:06")).toBeTruthy();
    expect(screen.getByText("Reading the layout they sent…")).toBeTruthy();
    await waitFor(() => { expect(drawn()).not.toBeNull(); });
    expect(getEnquiryPlan.mock.calls.map(([id]) => id)).toEqual(["enquiry-a"]);
    expect([...document.querySelectorAll(".rev-plan__items > div")].map((item) => item.textContent)).toEqual(["6ft Round Table2", "Chiavari Chair1"]);
    // Two round tables, and the room's own outline beside the one chair.
    expect([drawn()?.querySelectorAll("ellipse").length, drawn()?.querySelectorAll("polygon").length]).toEqual([2, 2]);
    expect(screen.queryByText("Reading the layout they sent…")).toBeNull();
    expect(screen.getByRole("link", { name: "Open their layout (opens in a new tab)" }).getAttribute("href")).toBe("/plan/plan-of-enquiry-a");
  });

  it.each([[5, null], [6, "and 1 more kind of item"], [9, "and 4 more kinds of item"]])("of %i kinds the five there are most of are listed, and the others counted", async (kinds, others) => {
    const items = Array.from({ length: kinds }, (_, kind) => ({ name: `Kind ${String(kind + 1)}`, category: "furniture", qty: kind + 1 }));
    getEnquiryPlan.mockResolvedValue({ ...PLAN, drawing: { room: "Grand Hall", floorPlan: null, items } });
    render(layout());
    await waitFor(() => { expect(document.querySelectorAll(".rev-plan__items dt")).toHaveLength(5); });
    expect([...document.querySelectorAll(".rev-plan__items dd")].map((item) => item.textContent)).toEqual([0, 1, 2, 3, 4].map((down) => String(kinds - down)));
    expect(screen.queryByText(/more kinds? of item$/u)?.textContent ?? null).toBe(others);
    // A version of before the drawings were kept still says what was on it.
    expect(screen.getByText("It cannot be drawn here. This is what was on it:")).toBeTruthy();
  });

  it("one that could not be read says so and is read again, and the keyboard keeps its place", async () => {
    getEnquiryPlan.mockRejectedValueOnce(new Error("no answer")).mockResolvedValueOnce(PLAN);
    render(layout());
    const again = await screen.findByRole("button", { name: "Try again" });
    expect(told()).toBe("The layout they sent could not be read.");
    expect(screen.getByRole("link", { name: /^Open their layout/u })).toBeTruthy();
    again.focus();
    fireEvent.click(again);
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "The layout they sent" }));
    await waitFor(() => { expect(drawn()).not.toBeNull(); });
    expect(getEnquiryPlan).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("The layout they sent could not be read.")).toBeNull();
  });

  it("how the reading ended is said in a line that was there before its words, and nothing round it is said to be busy", async () => {
    let answer = (_plan: EnquiryPlan): void => undefined;
    getEnquiryPlan.mockRejectedValueOnce(new Error("no answer")).mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    render(layout());
    const line = document.querySelector("p[role=status]");
    expect(line?.textContent).toBe("");
    await waitFor(() => { expect(line?.textContent).toBe("The layout they sent could not be read."); });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(line?.textContent).toBe("");
    answer(PLAN);
    await waitFor(() => { expect(line?.textContent).toBe("The layout they sent is shown."); });
    expect(document.contains(line)).toBe(true);
    expect(line?.closest("[aria-busy]")).toBeNull();
  });

  describe("the place of the drawing", () => {
    /** Whether what came has closed the place that was held for it. */
    const isSettled = (): boolean => document.querySelector(".enq-sent--settled") !== null;
    const REMOVED = new ApiError(404, "No layout came with this enquiry, or it was removed since", "NO_LAYOUT_SENT"), REFUSED = new ApiError(403, "Insufficient permissions", "FORBIDDEN");

    it.each([
      ["a drawing", PLAN, 0, true], ["a drawing at the last moment", PLAN, PANEL_OPENING_MS, true], ["a drawing that came late", PLAN, PANEL_OPENING_MS + 1, false],
      ["a layout removed since", REMOVED, 0, true], ["the same, late", REMOVED, PANEL_OPENING_MS + 1, false], ["a role that may not see it", REFUSED, 0, true],
      ["one that can be asked for again", new Error("no answer"), 0, false], ["a sign-in that has ended", new ApiError(401, "Session expired", "UNAUTHORIZED"), 0, false],
    ] as const)("closes round what comes while the panel is opening, and moves nothing after that: %s", async (_what, answer, after, settles) => {
      const clock = vi.spyOn(performance, "now").mockReturnValue(5_000);
      let answers = (): void => undefined;
      getEnquiryPlan.mockImplementation(() => new Promise((resolve, reject) => { answers = () => { if (answer instanceof Error) reject(answer); else resolve(answer); }; }));
      render(layout());
      expect(isSettled()).toBe(false);
      clock.mockReturnValue(5_000 + after);
      answers();
      await waitFor(() => { expect(screen.queryByText("Reading the layout they sent…")).toBeNull(); });
      expect(isSettled()).toBe(settles);
    });

    it("what a second try brings moves nothing, however soon it comes", async () => {
      vi.spyOn(performance, "now").mockReturnValue(5_000);
      getEnquiryPlan.mockRejectedValueOnce(new Error("no answer")).mockResolvedValueOnce(PLAN);
      render(layout());
      fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
      await waitFor(() => { expect(drawn()).not.toBeNull(); });
      expect(isSettled()).toBe(false);
    });
  });

  it("a sign-in that has ended is said, with what to do about it", async () => {
    getEnquiryPlan.mockRejectedValueOnce(new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED")).mockResolvedValueOnce(PLAN);
    render(layout());
    await waitFor(() => { expect(told()).toBe("Your sign-in has expired. Sign in again, then try again."); });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(drawn()).not.toBeNull(); });
  });

  it("a role that may not see it is told so, and is offered no second try", async () => {
    getEnquiryPlan.mockRejectedValue(new ApiError(403, "Insufficient permissions", "FORBIDDEN"));
    render(layout());
    await waitFor(() => { expect(told()).toBe("The layout they sent is not open to your role."); });
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("the keyboard is not lost with the way to a layout that turns out to be removed", async () => {
    let refuse = (_error: Error): void => undefined;
    getEnquiryPlan.mockImplementation(() => new Promise((_resolve, reject) => { refuse = reject; }));
    render(layout());
    screen.getByRole("link", { name: /^Open their layout/u }).focus();
    refuse(new ApiError(404, "No layout came with this enquiry, or it was removed since", "NO_LAYOUT_SENT"));
    await waitFor(() => { expect(told()).toBe("Their layout has been removed since, so it cannot be shown."); });
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "The layout they sent" }));
  });

  it("whoever is at work elsewhere on the desk keeps the keyboard where it is", async () => {
    getEnquiryPlan.mockRejectedValue(new ApiError(404, "No layout came with this enquiry, or it was removed since", "NO_LAYOUT_SENT"));
    render(<><textarea aria-label="Reply" />{layout()}</>);
    const reply = screen.getByRole("textbox", { name: "Reply" });
    reply.focus();
    await waitFor(() => { expect(told()).toBe("Their layout has been removed since, so it cannot be shown."); });
    expect(document.activeElement).toBe(reply);
  });

  it("one that was removed since says so, and neither a second try nor a way to it is offered", async () => {
    getEnquiryPlan.mockRejectedValue(new ApiError(404, "No layout came with this enquiry, or it was removed since", "NO_LAYOUT_SENT"));
    render(layout("enquiry-a", true));
    expect(await screen.findByText("Their layout has been removed since, so it cannot be shown.")).toBeTruthy();
    expect(screen.getByText("Version 2, sent Mon 28 Dec, 10:06")).toBeTruthy();
    for (const role of ["button", "link", "img"]) expect(screen.queryByRole(role)).toBeNull();
    // Nobody says of it any longer that it is as it was.
    expect(screen.queryByText(/^Their layout is as it was/u)).toBeNull();
  });

  it("an answer that says nothing of the layout is not taken for one: it can be asked for again", async () => {
    getEnquiryPlan.mockRejectedValue(new ApiError(404, "Route not found", "NOT_FOUND"));
    render(layout());
    expect(await screen.findByText("The layout they sent could not be read.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /^Open their layout/u })).toBeTruthy();
  });

  it("a version that cannot be read any more is not offered a second try, and leads to the layout as it stands", async () => {
    getEnquiryPlan.mockResolvedValue({ ...PLAN, drawing: null });
    render(layout());
    expect(await screen.findByText("It cannot be shown here. Open their layout to see it as it stands now.")).toBeTruthy();
    expect(screen.getByText("Version 2, sent Mon 28 Dec, 10:06")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("an answer that comes after the next enquiry was opened is not drawn there", async () => {
    const answers = new Map<string, (plan: EnquiryPlan) => void>();
    getEnquiryPlan.mockImplementation((id) => new Promise((resolve) => { answers.set(id, resolve); }));
    const { rerender } = render(layout("enquiry-a"));
    rerender(layout("enquiry-b"));
    expect(getEnquiryPlan.mock.calls[0]?.[1]?.aborted).toBe(true);
    answers.get("enquiry-a")?.(PLAN);
    await Promise.resolve();
    expect(drawn()).toBeNull();
    answers.get("enquiry-b")?.({ ...PLAN, drawing: { room: "Saloon", floorPlan: null, items: [] } });
    expect(await screen.findByText("The plan has no furniture on it.")).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("what came to be known of the layout since does not read the drawing again", async () => {
    getEnquiryPlan.mockResolvedValue(PLAN);
    const { rerender } = render(layout());
    await waitFor(() => { expect(drawn()).not.toBeNull(); });
    expect(screen.queryByText(/^Their layout/u)).toBeNull();
    rerender(layout("enquiry-a", false));
    const note = "Their layout has been changed since they sent this enquiry.";
    expect(screen.getByText(note)).toBeTruthy();
    const link = screen.getByRole("link", { name: /^Open their layout/u });
    expect(document.getElementById(link.getAttribute("aria-describedby") ?? "")?.textContent).toBe(note);
    expect(within(document.body).getAllByRole("img")).toHaveLength(1);
    expect(getEnquiryPlan).toHaveBeenCalledTimes(1);
  });
});
