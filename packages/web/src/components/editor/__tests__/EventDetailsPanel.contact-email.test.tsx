import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emptyEventInstructions } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { layoutStandIn, type LayoutStandIn } from "../../../test/event-details-layout.js";

// T-1016: an address the API won't take was only found out by its refusal of the
// whole sheet. The sheet says so beside the field, by the API's own rule. What
// slips through all the same is still told in the sheet's words (T-935).

const { getConfigMock, patchMock } = vi.hoisted(() => ({ getConfigMock: vi.fn(), patchMock: vi.fn() }));
vi.mock("../../../api/configurations.js", () => ({ getConfig: getConfigMock, patchConfigMetadata: patchMock }));

const address = (name: string, host: string): string => [name, host].join("@");
const CONTACT = { name: "Anna Reid", role: "Planner", phone: "", email: "" };

let layout: LayoutStandIn;
beforeEach(() => {
  vi.clearAllMocks();
  layout = layoutStandIn({ ...emptyEventInstructions(), specialInstructions: "Old text", dayOfContact: CONTACT });
  getConfigMock.mockReset().mockImplementation(() => layout.read());
  patchMock.mockReset().mockImplementation((...save: Parameters<LayoutStandIn["lands"]>) => layout.lands(...save));
  useAuthStore.getState().setUser(null);
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.setState({ configId: "cfg-evt", isPublicPreview: false });
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
});
afterEach(cleanup);

const footer = (): HTMLElement => screen.getByRole("contentinfo");
const save = (): HTMLElement => within(footer()).getByRole("button", { name: "Save" });
const email = (): HTMLElement => screen.getByLabelText("Email");
const type = (field: HTMLElement, value: string): void => { fireEvent.change(field, { target: { value } }); };
const saidOf = (field: HTMLElement): string => (field.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();

async function openSheet(): Promise<void> {
  render(<EventDetailsPanel open onClose={() => undefined} />);
  await screen.findByDisplayValue("Old text");
}

describe("the day-of contact's email (T-1016)", () => {
  it.each(["anna", address("anna", ""), address("anna", "example"), address("anna reid", "example.test"), address(address("anna", "x"), "example.test")])("is held at the field while it is %j", async (typed) => {
    await openSheet();
    type(email(), typed);
    expect(saidOf(email())).toBe("Not a whole email address yet. Finish it, or leave this empty.");
    expect(email().getAttribute("aria-invalid")).toBe("true");
    expect(save()).toHaveProperty("disabled", true);
    expect(within(footer()).getByRole("status").textContent).toBe("The day-of contact's email needs finishing before this can be saved.");
    // The line is not part of the field's name: it is still called Email.
    expect(screen.getByRole("textbox", { name: "Email" })).toBe(email());
  });

  it("is not told at the first letter that it is unfinished: by the field once that is left, and by Save meanwhile", async () => {
    await openSheet();
    fireEvent.focus(email());
    type(email(), "a");
    expect(saidOf(email())).toBe("");
    expect(save()).toHaveProperty("disabled", true);
    expect(within(footer()).getByRole("status").textContent).toBe("The day-of contact's email needs finishing before this can be saved.");
    fireEvent.blur(email());
    expect(saidOf(email())).toBe("Not a whole email address yet. Finish it, or leave this empty.");
  });

  it("is saved once it is whole, and so is none", async () => {
    await openSheet();
    type(email(), "anna");
    type(email(), address("anna", "example.test"));
    expect(saidOf(email())).toBe("");
    fireEvent.click(save());
    await waitFor(() => { expect(layout.details().dayOfContact?.email).toBe(address("anna", "example.test")); });
    await waitFor(() => { expect(save()).toHaveProperty("disabled", false); });

    type(email(), "");
    expect(save()).toHaveProperty("disabled", false);
    fireEvent.click(save());
    await waitFor(() => { expect(layout.details().dayOfContact?.email).toBe(""); });
  });

  it("is still told in the sheet's words where the API refuses it all the same", async () => {
    await openSheet();
    type(email(), address("anna", "example.test"));
    patchMock.mockRejectedValueOnce(new ApiError(400, "Request body validation failed", "VALIDATION_ERROR", [{ path: ["metadata", "instructions", "dayOfContact", "email"], message: "Invalid email" }]));
    fireEvent.click(save());
    const said = await within(footer()).findByRole("alert");
    expect(said.textContent).toContain("Day-of contact, Email");
  });
});
