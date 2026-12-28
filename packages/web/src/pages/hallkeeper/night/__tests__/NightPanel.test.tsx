import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { stalePage } from "../../../../route-error-boundary.js";
import { ELAINE } from "../../../../test/floor-people.js";
import { HALL_CLOCK, SATURDAY, TWENTY_TO_ONE } from "../../../../test/night-board.js";
import type { NightCloseProps } from "../NightClose.js";
import { NightPanel } from "../NightPanel.js";

// The panel's own code, fetched when the first night is opened: here, or not to be had; and whether the app's own server answers.
const code = vi.hoisted(() => ({ offline: false, serverAnswers: false }));
vi.mock("../../../../route-error-boundary.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../route-error-boundary.js")>(),
  loadAhead: (load: () => Promise<unknown>) => (code.offline ? Promise.reject(new Error("no connection")) : load()),
  serverAnswers: () => Promise.resolve(code.serverAnswers),
}));
vi.mock("../NightClose.js", () => ({ NightClose: ({ day }: { readonly day: string }) => <p>{`The night itself, ${day}`}</p> }));

const NIGHT: NightCloseProps = {
  venueId: ELAINE.venueId, day: SATURDAY, last: false, person: ELAINE, office: false, clock: HALL_CLOCK, nowMs: TWENTY_TO_ONE,
  nights: { of: () => ({ night: null, status: "loading", reading: false, asOfMs: null }), refresh: () => undefined, put: () => undefined },
  board: { observations: null, checks: null, suppliers: null, roomNames: new Map() },
};
const onClose = vi.fn<() => void>();

interface Shown { readonly night?: NightCloseProps; readonly closed?: boolean; readonly closeWaits?: boolean; readonly takesFocus?: boolean }

function Panel({ night = NIGHT, closed = false, closeWaits = false, takesFocus = false }: Shown): ReactElement {
  return <NightPanel id="panel" night={night} closed={closed} closeWaits={closeWaits} closeLabel="Hide, back to the board" takesFocus={{ current: takesFocus }} onClose={onClose} />;
}

afterEach(() => {
  cleanup();
  code.offline = false;
  code.serverAnswers = false;
  onClose.mockClear();
  vi.restoreAllMocks();
});

const NOT_OPENED = "The night could not be opened here. The connection may be gone. What you have pressed before stays on this device.";
const ONLY_A_NEW_PAGE = "The night could not be opened here, though there is a connection. Load the page again to open it. What you have pressed before stays on this device.";

describe("the night's place on the board", () => {
  // The first two, while nothing has been fetched in this file yet.
  it("offers a new page once its code would not come twice and the server answers, and not before", async () => {
    const reload = vi.spyOn(stalePage, "reload").mockReturnValue(undefined);
    code.offline = true;
    // Somewhere between two bars and none: one failure says nothing yet, whoever answers.
    code.serverAnswers = true;
    render(<Panel />);
    expect(await screen.findByText(NOT_OPENED)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Load the page again" })).toBeNull();
    // Nor does a second one while the server does not answer either.
    code.serverAnswers = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByText("Opening the night…")).toBeTruthy();
    expect(await screen.findByText(NOT_OPENED)).toBeTruthy();
    // The connection is back, and the browser still holds on to the failure.
    code.serverAnswers = true;
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(await screen.findByText(ONLY_A_NEW_PAGE)).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Load the page again" }));
    await waitFor(() => { expect(reload).toHaveBeenCalledTimes(1); });
  });

  it("answers the press at once, says so where its code cannot be had, and fetches it when asked again", async () => {
    code.offline = true;
    render(<Panel />);
    expect(screen.getByText("Opening the night…")).toBeTruthy();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(NOT_OPENED)).toBeTruthy();
    code.offline = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(`The night itself, ${SATURDAY}`)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is named for its night and for what is to be done, with the way back", async () => {
    const { rerender } = render(<Panel />);
    expect(screen.getByRole("region", { name: "Close the night" }).id).toBe("panel");
    expect(screen.getByText("The night of Sat 5 Jun")).toBeTruthy();
    rerender(<Panel night={{ ...NIGHT, last: true }} />);
    expect(screen.getByRole("region", { name: "Close last night" })).toBeTruthy();
    // A close that is only on this device is not the venue's yet.
    rerender(<Panel night={{ ...NIGHT, last: true }} closed closeWaits />);
    expect(screen.getByRole("region", { name: "Closed here, not sent yet" })).toBeTruthy();
    rerender(<Panel night={{ ...NIGHT, last: true }} closed />);
    expect(screen.getByRole("region", { name: "The night is closed" })).toBeTruthy();
    // Its words are not the night's: only one button here says "Close".
    expect(screen.getByRole("button", { name: "Hide, back to the board" }).textContent).toBe("Hide");
    fireEvent.click(screen.getByRole("button", { name: "Hide, back to the board" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(`The night itself, ${SATURDAY}`)).toBeTruthy();
  });

  it("takes the keyboard only from the press that asks for it", () => {
    render(<Panel />);
    expect(document.activeElement).toBe(document.body);
    cleanup();
    render(<Panel takesFocus />);
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "Close the night" }));
  });
});
