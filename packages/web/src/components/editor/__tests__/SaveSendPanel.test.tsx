import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SaveSendPanel } from "../SaveSendPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";

const mocks = vi.hoisted(() => ({ prepare: vi.fn<(configId: string) => Promise<boolean>>() }));
vi.mock("../send-layout-flow.js", () => ({ prepareLayoutForGuestEnquiry: mocks.prepare }));
vi.mock("../GuestEnquiryModal.js", () => ({ GuestEnquiryModal: () => <div data-testid="enquiry-ready" /> }));
vi.mock("../../../hooks/use-media-query.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../hooks/use-media-query.js")>(),
  useIsNarrowViewport: () => false,
  useIsCoarsePointer: () => false,
}));

beforeEach(() => {
  mocks.prepare.mockReset();
  useEditorStore.getState().reset();
  useEditorStore.setState({ configId: "cfg-send", isPublicPreview: true });
  useEditorStore.getState().addObject("test-chair", 0, 0, 0);
});
afterEach(() => { cleanup(); useEditorStore.getState().reset(); });

describe("SaveSendPanel", () => {
  it("offers a guest's draft to the events team", () => {
    render(<SaveSendPanel embedded />);
    expect(screen.getByRole("button", { name: "Send to Events Team" })).toBeTruthy();
  });

  // POST /public/enquiries accepts only a guest's draft (public preview), so the
  // button could only fail for a plan saved to an account; that plan goes to the
  // venue through its review instead (QoL E-01).
  it("is not offered for a plan saved to an account", () => {
    useEditorStore.setState({ isPublicPreview: false });
    render(<SaveSendPanel embedded />);
    expect(screen.queryByRole("button", { name: "Send to Events Team" })).toBeNull();
  });

  it("says beside the button why a layout did not go, and opens the form once it can", async () => {
    mocks.prepare.mockImplementationOnce(() => {
      useEditorStore.setState({ saveError: "Request failed (HTTP 503)." });
      return Promise.resolve(false);
    });
    render(<SaveSendPanel embedded />);
    // The region is there from the start, and says nothing.
    expect(screen.getByRole("alert").textContent).toBe("");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send to Events Team" })); await Promise.resolve(); });

    expect(screen.getByRole("alert").textContent).toBe("Not sent: your latest changes did not save. Send again to try once more.");
    expect(screen.queryByTestId("enquiry-ready")).toBeNull();

    mocks.prepare.mockResolvedValueOnce(true);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send to Events Team" })); await Promise.resolve(); });
    expect(screen.getByTestId("enquiry-ready")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("");
  });

  // The foot of the window under the button is not Send's: the planner's own notice of a failed save stands there,
  // and so does a schedule card. So the words stand over the button, and the column above is told to make room.
  it("stands its words over the button in the desk's corner, and tells the stylesheet their height for as long as they stand", async () => {
    const rise = (): string => document.documentElement.style.getPropertyValue("--send-words-rise");
    mocks.prepare.mockImplementationOnce(() => {
      useEditorStore.setState({ saveError: "Request failed (HTTP 503)." });
      return Promise.resolve(false);
    });
    render(<SaveSendPanel embedded />);
    expect(rise()).toBe("");
    const button = screen.getByRole("button", { name: "Send to Events Team" });
    await act(async () => { fireEvent.click(button); await Promise.resolve(); });

    const said = screen.getByRole("alert");
    expect(said.textContent).toBe("Not sent: your latest changes did not save. Send again to try once more.");
    // Over the button: before it in the column, which is anchored by its foot, so the button does not move.
    const column = [...(button.parentElement?.children ?? [])];
    expect(column.indexOf(said)).toBeGreaterThanOrEqual(0);
    expect(column.indexOf(said)).toBeLessThan(column.indexOf(button));
    expect(said.style.position).toBe("");
    expect(rise()).toMatch(/^\d+px$/u);

    // Sent at the next press: the words go, and so does the room made for them.
    mocks.prepare.mockResolvedValueOnce(true);
    await act(async () => { fireEvent.click(button); await Promise.resolve(); });
    expect(screen.getByRole("alert").textContent).toBe("");
    expect(rise()).toBe("");
  });

  it("takes back the room it asked for when the panel leaves the page with its words still standing", async () => {
    const rise = (): string => document.documentElement.style.getPropertyValue("--send-words-rise");
    mocks.prepare.mockImplementationOnce(() => {
      useEditorStore.setState({ saveError: "Request failed (HTTP 503)." });
      return Promise.resolve(false);
    });
    const { unmount } = render(<SaveSendPanel embedded />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send to Events Team" })); await Promise.resolve(); });
    expect(rise()).toMatch(/^\d+px$/u);
    unmount();
    expect(rise()).toBe("");
  });

  it("is not offered before anything is placed", () => {
    useEditorStore.setState({ objects: [] });
    render(<SaveSendPanel embedded />);
    expect(screen.queryByRole("button", { name: "Send to Events Team" })).toBeNull();
  });
});
