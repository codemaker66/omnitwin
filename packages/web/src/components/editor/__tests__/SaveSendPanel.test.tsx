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

  it("is not offered before anything is placed", () => {
    useEditorStore.setState({ objects: [] });
    render(<SaveSendPanel embedded />);
    expect(screen.queryByRole("button", { name: "Send to Events Team" })).toBeNull();
  });
});
