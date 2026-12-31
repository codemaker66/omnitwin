import { useRef, useState, type ReactElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useFocusTrap } from "../use-focus-trap.js";

function Dialog(props: { readonly onClose: () => void }): ReactElement {
  const trapRef = useFocusTrap<HTMLDivElement>();

  return (
    <div role="dialog" aria-modal="true" aria-label="Focus test dialog">
      <div ref={trapRef}>
        <button type="button">First action</button>
        <button type="button">Last action</button>
        <button type="button" onClick={props.onClose}>Close dialog</button>
      </div>
    </div>
  );
}

function Harness(): ReactElement {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" onClick={() => { setOpen(true); }}>Open dialog</button>
      {open ? <Dialog onClose={() => { setOpen(false); }} /> : null}
    </>
  );
}

/** A dialog whose action moves focus on purpose, as the Diary palette does. */
function PickingHarness(): ReactElement {
  const [open, setOpen] = useState(false);
  const picked = useRef<HTMLButtonElement>(null);

  return (
    <>
      <button type="button" onClick={() => { setOpen(true); }}>Open dialog</button>
      <button type="button" ref={picked}>Picked booking</button>
      {open ? <Dialog onClose={() => { picked.current?.focus(); setOpen(false); }} /> : null}
    </>
  );
}

function DisclosureDialog(): ReactElement {
  const trapRef = useFocusTrap<HTMLDivElement>();
  return <div ref={trapRef} role="dialog" aria-label="Inventory disclosures">
    <button type="button">First field</button>
    <button type="button">Done</button>
    <details data-testid="history"><summary>Recent adjustments</summary>
      <button type="button">Read receipt</button>
      <details data-testid="audit"><summary>Audit identifiers</summary><button type="button">Copy receipt</button></details>
      <summary>Secondary summary</summary>
    </details>
  </div>;
}

/** A dialog that answers with a heading it puts focus on, as a sent form does. */
function AnsweredDialog(): ReactElement {
  const trapRef = useFocusTrap<HTMLDivElement>();
  return <div ref={trapRef} role="dialog" aria-label="Answered dialog">
    <h2 tabIndex={-1}>Enquiry sent</h2>
    <button type="button">Copy the address</button>
    <h3 tabIndex={-1}>What happens next</h3>
    <button type="button">Done</button>
  </div>;
}

/** A form whose fields a fieldset holds while a save is out: before the button
 *  that stays on, or after it, and with a button in its legend or without. */
function SavingDialog({ saving, fieldsLast = false, help = false }: {
  readonly saving: boolean;
  readonly fieldsLast?: boolean;
  readonly help?: boolean;
}): React.ReactElement {
  const trapRef = useFocusTrap<HTMLDivElement>();
  const stop = <button type="button">Stop waiting</button>;
  return <div ref={trapRef} role="dialog" aria-label="Saving dialog">
    {fieldsLast ? stop : null}
    <fieldset disabled={saving}>
      <legend>Details {help ? <button type="button">What is this?</button> : null}</legend>
      <input aria-label="Name" />
      <button type="submit">Save</button>
    </fieldset>
    {fieldsLast ? null : stop}
  </div>;
}

afterEach(() => {
  cleanup();
});

describe("useFocusTrap", () => {
  it("moves focus into the dialog and restores focus to the opener", async () => {
    render(<Harness />);

    const opener = screen.getByRole("button", { name: "Open dialog" });
    opener.focus();
    fireEvent.click(opener);

    const first = screen.getByRole("button", { name: "First action" });
    await waitFor(() => {
      expect(document.activeElement).toBe(first);
    });

    fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
    await waitFor(() => {
      expect(document.activeElement).toBe(opener);
    });
  });

  it("leaves focus where the dialog's own action put it", async () => {
    render(<PickingHarness />);

    const opener = screen.getByRole("button", { name: "Open dialog" });
    opener.focus();
    fireEvent.click(opener);
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "First action" }));
    });

    fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
    const picked = screen.getByRole("button", { name: "Picked booking" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(document.activeElement).toBe(picked);
  });

  it("wraps Tab and Shift+Tab inside the mounted trap", async () => {
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "Open dialog" }));
    const first = screen.getByRole("button", { name: "First action" });
    const last = screen.getByRole("button", { name: "Close dialog" });

    await waitFor(() => {
      expect(document.activeElement).toBe(first);
    });

    last.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(first);

    first.focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it("opens past the fields a fieldset holds, and Tab does not go back to them", async () => {
    render(<SavingDialog saving />);
    const stop = screen.getByRole("button", { name: "Stop waiting" });
    await waitFor(() => { expect(document.activeElement).toBe(stop); });
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(stop);
  });

  it("does not step back with Shift+Tab to a button that a fieldset holds", async () => {
    render(<SavingDialog saving fieldsLast />);
    const stop = screen.getByRole("button", { name: "Stop waiting" });
    await waitFor(() => { expect(document.activeElement).toBe(stop); });
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(stop);
  });

  it("goes to the first field again once the fieldset lets it go", async () => {
    const { rerender } = render(<SavingDialog saving />);
    const stop = screen.getByRole("button", { name: "Stop waiting" });
    await waitFor(() => { expect(document.activeElement).toBe(stop); });
    rerender(<SavingDialog saving={false} />);
    expect(document.activeElement).toBe(stop);
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Name" }));
  });

  it("does not pass over the button in a held fieldset's legend, which the browser leaves on", async () => {
    render(<SavingDialog saving help />);
    const inLegend = screen.getByRole("button", { name: "What is this?" });
    const last = screen.getByRole("button", { name: "Stop waiting" });
    await waitFor(() => { expect(document.activeElement).toBe(inLegend); });
    last.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(inLegend);
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it("keeps Shift+Tab inside from a heading that holds focus before the first stop", async () => {
    render(<AnsweredDialog />);
    const first = screen.getByRole("button", { name: "Copy the address" });
    await waitFor(() => { expect(document.activeElement).toBe(first); });
    const heading = screen.getByRole("heading", { name: "Enquiry sent" });
    heading.focus();
    expect(document.activeElement).toBe(heading);
    const back = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
    heading.dispatchEvent(back);
    expect(back.defaultPrevented, "the browser's own step back, out of the dialog").toBe(true);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Done" }));
  });

  it("leaves Shift+Tab to the browser from a heading that stands after a stop, and Tab from any heading", async () => {
    render(<AnsweredDialog />);
    const first = screen.getByRole("button", { name: "Copy the address" });
    await waitFor(() => { expect(document.activeElement).toBe(first); });
    const between = screen.getByRole("heading", { name: "What happens next" });
    between.focus();
    const back = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
    between.dispatchEvent(back);
    expect(back.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(between);
    const heading = screen.getByRole("heading", { name: "Enquiry sent" });
    heading.focus();
    const on = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    heading.dispatchEvent(on);
    expect(on.defaultPrevented).toBe(false);
  });

  it("leaves native Tab free to reach a closed disclosure summary after Done", async () => {
    render(<DisclosureDialog />);
    const first = screen.getByRole("button", { name: "First field" });
    await waitFor(() => { expect(document.activeElement).toBe(first); });
    const done = screen.getByRole("button", { name: "Done" });
    done.focus();
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    done.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
    first.focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(screen.getByText("Recent adjustments"));
  });

  it("excludes closed nested content and secondary summaries from the focus cycle", async () => {
    render(<DisclosureDialog />);
    const first = screen.getByRole("button", { name: "First field" });
    await waitFor(() => { expect(document.activeElement).toBe(first); });
    screen.getByTestId("history").setAttribute("open", "");
    first.focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(screen.getByText("Audit identifiers"));
    screen.getByTestId("audit").setAttribute("open", "");
    first.focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Copy receipt" }));
    screen.getByTestId("history").removeAttribute("open");
    first.focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(screen.getByText("Recent adjustments"));
  });
});
