import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { JobState, SelfTestResult, StuckJob, StuckWork as StuckWorkReading } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { StuckWork } from "../StuckWork.js";

const mocks = vi.hoisted(() => ({
  getStuckWork: vi.fn<(signal?: AbortSignal) => Promise<StuckWorkReading>>(),
  retryStuckJob: vi.fn<(id: string) => Promise<void>>(),
  closeStuckJob: vi.fn<(id: string, note: string) => Promise<void>>(),
  runSelfTest: vi.fn<() => Promise<SelfTestResult>>(),
}));

vi.mock("../../../api/jobs.js", () => ({
  getStuckWork: mocks.getStuckWork,
  retryStuckJob: mocks.retryStuckJob,
  closeStuckJob: mocks.closeStuckJob,
  runSelfTest: mocks.runSelfTest,
}));

const THREE_MINUTES_MS = 3 * 60_000;

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

const J1 = uuid(1);
const J2 = uuid(2);
const STALE = uuid(9);
const SELF_TEST = uuid(100);
const VENUE = uuid(900);

function job(id: string, overrides: Partial<StuckJob> = {}): StuckJob {
  return {
    id,
    kind: "email.send",
    venueId: VENUE,
    venueName: "Test Hall",
    attempts: 6,
    lostClaims: 0,
    reason: "The address was refused.",
    dueAt: "2026-11-10T11:00:00.000Z",
    gaveUpAt: "2026-11-10T12:00:00.000Z",
    ...overrides,
  };
}

/** A reading of the list. Counts follow the jobs, and the worker's last pass the server's clock, unless a test sets them. */
function stuck(overrides: Partial<StuckWorkReading> = {}): StuckWorkReading {
  const jobs = overrides.jobs ?? [];
  const serverNowMs = overrides.serverNowMs ?? Date.now();
  return {
    jobs,
    counts: { queued: 0, running: 0, dead: jobs.length, oldPendingSends: 0 },
    // A little over three minutes before the server's now, so that "3 minutes" survives a slow machine.
    worker: {
      started: true, lastPassAt: serverNowMs - THREE_MINUTES_MS - 5_000, nextWakeAt: null,
      currentJob: null, abandonedHandlers: 0, fault: null, passRunning: false,
    },
    serverNowMs,
    ...overrides,
  };
}

/** A row's note box, named for its job: its kind and its venue. */
function noteBox(kind = "email.send", venue = "Test Hall"): HTMLInputElement {
  return screen.getByLabelText<HTMLInputElement>(`Note for ${kind}, ${venue}`);
}

/** The text an element is described by, from the elements its aria-describedby names, in order. */
function descriptionOf(element: HTMLElement): string {
  return (element.getAttribute("aria-describedby") ?? "").split(" ").filter((id) => id !== "")
    .map((id) => document.getElementById(id)?.textContent ?? `(missing ${id})`).join(" ");
}

/** The page's one polite live region for verdicts and outcomes. */
function newsRegion(): HTMLElement {
  // A div: the working states beside it are ActivityStatus spans.
  const region = document.querySelector<HTMLElement>('header div[role="status"][aria-live="polite"]');
  if (region === null) throw new Error("The page has no live region in its header");
  return region;
}

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function selfTestAnswer(state: JobState): SelfTestResult {
  return { id: SELF_TEST, state };
}

beforeEach(() => {
  mocks.getStuckWork.mockReset();
  mocks.retryStuckJob.mockReset();
  mocks.closeStuckJob.mockReset();
  mocks.runSelfTest.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("StuckWork", () => {
  it("says nothing is stuck when the list is empty", async () => {
    mocks.getStuckWork.mockResolvedValue(stuck());
    render(<StuckWork />);
    expect(await screen.findByText("Nothing is stuck.")).toBeDefined();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText("The worker last ran 3 minutes ago.")).toBeDefined();
  });

  it("counts in a sentence, and lists each job with its venue and reason", async () => {
    mocks.getStuckWork.mockResolvedValue(stuck({
      jobs: [job(J1, { kind: "email.send", venueName: "Test Hall", reason: "The address was refused." })],
      counts: { queued: 1, running: 0, dead: 1, oldPendingSends: 0 },
    }));
    render(<StuckWork />);
    expect(await screen.findByText("1 job gave up.")).toBeDefined();
    expect(screen.getByText("1 is waiting.")).toBeDefined();
    expect(screen.getByText("The worker last ran 3 minutes ago.")).toBeDefined();
    const row = screen.getByRole("row", { name: /^email\.send/ });
    expect(within(row).getByText("Test Hall")).toBeDefined();
    expect(within(row).getByText("The address was refused.")).toBeDefined();
    expect(within(row).getByText("6")).toBeDefined();
    expect(within(row).getByText(/10 Nov 2026/)).toBeDefined();
  });

  it("is a real table with a caption and column headings", async () => {
    mocks.getStuckWork.mockResolvedValue(stuck({ jobs: [job(J1)] }));
    render(<StuckWork />);
    const table = await screen.findByRole("table", { name: "Jobs that gave up, newest first" });
    const headings = within(table).getAllByRole("columnheader");
    expect(headings.map((heading) => heading.textContent)).toEqual(["What kind", "Venue", "Gave up", "Tries", "Reason", "Actions"]);
    for (const heading of headings) {
      expect(heading.getAttribute("scope")).toBe("col");
    }
  });

  it("names a job with no venue and no reason in plain words, and says 2 jobs gave up", async () => {
    mocks.getStuckWork.mockResolvedValue(stuck({
      jobs: [job(J1, { kind: "sheet.send", venueName: null, venueId: null, reason: null }), job(J2)],
    }));
    render(<StuckWork />);
    expect(await screen.findByText("2 jobs gave up.")).toBeDefined();
    const row = screen.getByRole("row", { name: /^sheet\.send/ });
    expect(within(row).getByText("The platform")).toBeDefined();
    expect(within(row).getByText("No reason was recorded.")).toBeDefined();
  });

  it.each([
    ["off", { worker: "off" as const }, "The worker is switched off."],
    ["a database fault", { started: true, lastPassAt: 1, nextWakeAt: null, currentJob: null, abandonedHandlers: 0, fault: "database" as const, passRunning: false }, "The worker's calls to the database are failing."],
    ["a loop fault", { started: true, lastPassAt: 1, nextWakeAt: null, currentJob: null, abandonedHandlers: 0, fault: "loop" as const, passRunning: false }, "The worker has stopped after an error."],
    ["not yet run", { started: true, lastPassAt: null, nextWakeAt: null, currentJob: null, abandonedHandlers: 0, fault: null, passRunning: false }, "The worker has not run yet."],
  ])("says when the worker is %s", async (_state, worker, sentence) => {
    mocks.getStuckWork.mockResolvedValue(stuck({ worker }));
    render(<StuckWork />);
    expect(await screen.findByText(sentence)).toBeDefined();
    expect(screen.queryByText(/The worker last ran/)).toBeNull();
  });

  it("Try again calls the route, reads the list again, and the row is gone", async () => {
    mocks.getStuckWork.mockResolvedValueOnce(stuck({ jobs: [job(J1)] })).mockResolvedValueOnce(stuck({ jobs: [] }));
    mocks.retryStuckJob.mockResolvedValue(undefined);
    render(<StuckWork />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(mocks.retryStuckJob).toHaveBeenCalledWith(J1); });
    expect(await screen.findByText("Nothing is stuck.")).toBeDefined();
    expect(screen.queryByRole("row", { name: /^email\.send/ })).toBeNull();
    expect(mocks.getStuckWork).toHaveBeenCalledTimes(2);
  });

  it("a job someone else already put back says so, and the list is read again", async () => {
    mocks.getStuckWork.mockResolvedValue(stuck({ jobs: [job(J1)] }));
    mocks.retryStuckJob.mockRejectedValue(new ApiError(409, "This job is already back on the list.", "JOB_NOT_STUCK"));
    render(<StuckWork />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("This job is already back on the list.")).toBeDefined();
    await waitFor(() => { expect(mocks.getStuckWork).toHaveBeenCalledTimes(2); });
  });

  it("says so, still naming the job's kind, when the job has left the list by the time it is read again", async () => {
    mocks.getStuckWork.mockResolvedValueOnce(stuck({ jobs: [job(J1)] })).mockResolvedValueOnce(stuck({ jobs: [] }));
    mocks.retryStuckJob.mockRejectedValue(new ApiError(409, "This job is already back on the list.", "JOB_NOT_STUCK"));
    render(<StuckWork />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Nothing is stuck.")).toBeDefined();
    const alert = screen.getByRole("alert");
    // One run of text, at the start of the alert: the server's words exactly, a space, the kind in brackets.
    expect([...alert.childNodes].map((node) => node.textContent)).toEqual(["This job is already back on the list. (email.send)"]);
  });

  it("after a refusal because the server cannot run the kind, the row stays and Close with a note works", async () => {
    mocks.getStuckWork.mockResolvedValue(stuck({ jobs: [job(J1)] }));
    mocks.retryStuckJob.mockRejectedValue(new ApiError(
      409, "This server can no longer run this kind of job. Close it with a note.", "JOB_KIND_UNREADABLE",
    ));
    mocks.closeStuckJob.mockResolvedValue(undefined);
    render(<StuckWork />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("This server can no longer run this kind of job. Close it with a note.")).toBeDefined();
    await waitFor(() => { expect(mocks.getStuckWork).toHaveBeenCalledTimes(2); });
    expect(screen.getByRole("row", { name: /^email\.send/ })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Close with a note" }));
    fireEvent.change(noteBox(), { target: { value: "Retired kind" } });
    fireEvent.click(screen.getByRole("button", { name: "Close the job" }));
    await waitFor(() => { expect(mocks.closeStuckJob).toHaveBeenCalledWith(J1, "Retired kind"); });
  });

  it("a 500 from Try again shows the server's words and the row is still there", async () => {
    mocks.getStuckWork.mockResolvedValue(stuck({ jobs: [job(J1)] }));
    mocks.retryStuckJob.mockRejectedValue(new ApiError(
      500, "This job could not be made ready for another try. It is still stuck.", "JOB_RETRY_PREPARATION_FAILED",
    ));
    render(<StuckWork />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("This job could not be made ready for another try. It is still stuck.")).toBeDefined();
    await waitFor(() => { expect(mocks.getStuckWork).toHaveBeenCalledTimes(2); });
    expect(screen.getByRole("row", { name: /^email\.send/ })).toBeDefined();
    await waitFor(() => {
      expect(screen.getByRole<HTMLButtonElement>("button", { name: "Try again" }).disabled).toBe(false);
    });
  });

  it("Close asks for a note and will not send an empty one", async () => {
    mocks.getStuckWork.mockResolvedValueOnce(stuck({ jobs: [job(J1)] })).mockResolvedValueOnce(stuck({ jobs: [] }));
    mocks.closeStuckJob.mockResolvedValue(undefined);
    render(<StuckWork />);
    fireEvent.click(await screen.findByRole("button", { name: "Close with a note" }));
    const note = noteBox();
    expect(document.activeElement).toBe(note);
    const close = screen.getByRole<HTMLButtonElement>("button", { name: "Close the job" });
    expect(close.disabled).toBe(true);
    fireEvent.change(note, { target: { value: "   " } });
    expect(close.disabled).toBe(true);
    fireEvent.change(note, { target: { value: "  Sent by hand " } });
    expect(close.disabled).toBe(false);
    fireEvent.click(close);
    await waitFor(() => { expect(mocks.closeStuckJob).toHaveBeenCalledWith(J1, "Sent by hand"); });
    expect(await screen.findByText("Nothing is stuck.")).toBeDefined();
    expect(screen.queryByLabelText(/^Note for /)).toBeNull();
  });

  it("a note can be no longer than 500 characters", async () => {
    mocks.getStuckWork.mockResolvedValue(stuck({ jobs: [job(J1)] }));
    render(<StuckWork />);
    fireEvent.click(await screen.findByRole("button", { name: "Close with a note" }));
    const note = noteBox();
    expect(note.maxLength).toBe(500);
    fireEvent.change(note, { target: { value: "x".repeat(501) } });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Close the job" }).disabled).toBe(true);
    fireEvent.change(note, { target: { value: "x".repeat(500) } });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Close the job" }).disabled).toBe(false);
  });

  it("Escape and Cancel put the row back and return focus to its button", async () => {
    mocks.getStuckWork.mockResolvedValue(stuck({ jobs: [job(J1)] }));
    render(<StuckWork />);
    const open = await screen.findByRole("button", { name: "Close with a note" });
    const leaveByEscape = (): void => { fireEvent.keyDown(noteBox(), { key: "Escape" }); };
    const leaveByCancel = (): void => { fireEvent.click(screen.getByRole("button", { name: "Cancel" })); };
    for (const leave of [leaveByEscape, leaveByCancel]) {
      fireEvent.click(open);
      fireEvent.change(noteBox(), { target: { value: "Half written" } });
      leave();
      expect(screen.queryByLabelText(/^Note for /)).toBeNull();
      expect(document.activeElement).toBe(open);
    }
    expect(mocks.closeStuckJob).not.toHaveBeenCalled();
    // Opened again, the note starts empty.
    fireEvent.click(open);
    expect(noteBox().value).toBe("");
  });

  it("shows the server's words when Close is refused, and keeps the note", async () => {
    mocks.getStuckWork.mockResolvedValue(stuck({ jobs: [job(J1)] }));
    mocks.closeStuckJob.mockRejectedValue(new ApiError(404, "There is no such job.", "JOB_NOT_FOUND"));
    render(<StuckWork />);
    fireEvent.click(await screen.findByRole("button", { name: "Close with a note" }));
    fireEvent.change(noteBox(), { target: { value: "Sent by hand" } });
    fireEvent.click(screen.getByRole("button", { name: "Close the job" }));
    expect(await screen.findByText("There is no such job.")).toBeDefined();
    await waitFor(() => { expect(mocks.getStuckWork).toHaveBeenCalledTimes(2); });
    expect(noteBox().value).toBe("Sent by hand");
  });

  it("puts focus back in the note when a Close is refused, after focus went with its disabled button", async () => {
    const refused = deferred<undefined>();
    mocks.getStuckWork.mockResolvedValue(stuck({ jobs: [job(J1)] }));
    mocks.closeStuckJob.mockReturnValueOnce(refused.promise.then(() => {
      throw new ApiError(409, "This job is already back on the list.", "JOB_NOT_STUCK");
    }));
    render(<StuckWork />);
    const row = await screen.findByRole("row", { name: /^email\.send/ });
    fireEvent.click(within(row).getByRole("button", { name: "Close with a note" }));
    const note = noteBox();
    fireEvent.change(note, { target: { value: "Sent by hand" } });
    // Chromium moves focus to the body when the focused control is disabled while the Close is out (and fires
    // no blur). This test environment keeps it on a disabled control and will not blur one, so focus is let go
    // before the press, from the note box, and the press itself moves none.
    note.blur();
    expect(document.activeElement).toBe(document.body);
    const close = screen.getByRole<HTMLButtonElement>("button", { name: "Close the job" });
    fireEvent.click(close);
    expect(close.disabled).toBe(true);
    expect(document.activeElement).toBe(document.body);

    await act(async () => { refused.resolve(undefined); await refused.promise; });
    await screen.findByText("This job is already back on the list.");
    await waitFor(() => {
      expect(within(screen.getByRole("row", { name: /^email\.send/ })).getByRole<HTMLButtonElement>("button", { name: "Close with a note" }).disabled).toBe(false);
    });
    expect(document.activeElement).toBe(noteBox());
    expect(noteBox().value).toBe("Sent by hand");
  });

  it("keeps each row's note to itself while another row's Close is in flight", async () => {
    const closing = deferred<undefined>();
    mocks.getStuckWork
      .mockResolvedValueOnce(stuck({ jobs: [job(J1, { kind: "alpha.send" }), job(J2, { kind: "beta.send" })] }))
      .mockResolvedValue(stuck({ jobs: [job(J2, { kind: "beta.send" })] }));
    mocks.closeStuckJob.mockReturnValueOnce(closing.promise).mockResolvedValue(undefined);
    render(<StuckWork />);
    const alpha = await screen.findByRole("row", { name: /^alpha\.send/ });
    const beta = screen.getByRole("row", { name: /^beta\.send/ });
    fireEvent.click(within(alpha).getByRole("button", { name: "Close with a note" }));
    fireEvent.change(noteBox("alpha.send"), { target: { value: "Alpha is done" } });
    fireEvent.click(screen.getByRole("button", { name: "Close the job" }));
    await waitFor(() => { expect(mocks.closeStuckJob).toHaveBeenCalledWith(J1, "Alpha is done"); });

    // While alpha's Close is out, beta's note is opened and typed.
    fireEvent.click(within(beta).getByRole("button", { name: "Close with a note" }));
    const betaNote = noteBox("beta.send");
    fireEvent.change(betaNote, { target: { value: "Beta draft" } });

    await act(async () => { closing.resolve(undefined); await closing.promise; });
    await waitFor(() => { expect(screen.queryByRole("row", { name: /^alpha\.send/ })).toBeNull(); });
    const kept = noteBox("beta.send");
    expect(kept.value).toBe("Beta draft");
    fireEvent.click(screen.getByRole("button", { name: "Close the job" }));
    await waitFor(() => { expect(mocks.closeStuckJob).toHaveBeenLastCalledWith(J2, "Beta draft"); });
  });

  it("shows the count of old sends only when there are some", async () => {
    mocks.getStuckWork.mockResolvedValue(stuck({ counts: { queued: 0, running: 0, dead: 0, oldPendingSends: 14 } }));
    const first = render(<StuckWork />);
    expect(await screen.findByText("14 old sends were never recorded as sent or failed.")).toBeDefined();
    first.unmount();

    mocks.getStuckWork.mockResolvedValue(stuck({ counts: { queued: 0, running: 0, dead: 0, oldPendingSends: 1 } }));
    const second = render(<StuckWork />);
    expect(await screen.findByText("1 old send was never recorded as sent or failed.")).toBeDefined();
    second.unmount();

    mocks.getStuckWork.mockResolvedValue(stuck());
    render(<StuckWork />);
    expect(await screen.findByText("Nothing is stuck.")).toBeDefined();
    expect(screen.queryByText(/never recorded as sent or failed/)).toBeNull();
  });

  it("shows its loading state through ActivityStatus until the list is read", async () => {
    const reading = deferred<StuckWorkReading>();
    mocks.getStuckWork.mockReturnValue(reading.promise);
    render(<StuckWork />);
    expect(screen.getByText("Reading the list…").closest("[role=\"status\"]")?.getAttribute("aria-live")).toBe("polite");
    expect(screen.queryByText("Nothing is stuck.")).toBeNull();
    reading.resolve(stuck());
    expect(await screen.findByText("Nothing is stuck.")).toBeDefined();
    expect(screen.queryByText("Reading the list…")).toBeNull();
  });

  it("shows the server's words when the list cannot be read, and Try again reads it again", async () => {
    mocks.getStuckWork
      .mockRejectedValueOnce(new ApiError(500, "The list could not be read.", "X"))
      .mockResolvedValueOnce(stuck());
    render(<StuckWork />);
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("The list could not be read.")).toBeDefined();
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Nothing is stuck.")).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the list it has, with the server's words, when a later read fails", async () => {
    mocks.getStuckWork
      .mockResolvedValueOnce(stuck({ jobs: [job(J1)] }))
      .mockRejectedValueOnce(new ApiError(500, "The list could not be read.", "X"));
    mocks.retryStuckJob.mockResolvedValue(undefined);
    render(<StuckWork />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("The list could not be read.")).toBeDefined();
    expect(screen.getByRole("row", { name: /^email\.send/ })).toBeDefined();
  });

  it("shows the newest reading when an older one answers last, and aborts the older read", async () => {
    const older = deferred<StuckWorkReading>();
    mocks.getStuckWork.mockReturnValueOnce(older.promise).mockResolvedValueOnce(stuck());
    mocks.runSelfTest.mockResolvedValue(selfTestAnswer("done"));
    render(<StuckWork />);
    // A second read begins while the first is still out: the self-test reads the list again.
    fireEvent.click(screen.getByRole("button", { name: "Run the self-test" }));
    expect(await screen.findByText("The self-test ran.")).toBeDefined();
    expect(screen.getByText("Nothing is stuck.")).toBeDefined();
    expect(mocks.getStuckWork.mock.calls[0]?.[0]?.aborted).toBe(true);

    // The older answer ends last, inside act so that anything it drew would be on screen at once.
    await act(async () => {
      older.resolve(stuck({ jobs: [job(STALE, { kind: "stale.kind" })] }));
      await older.promise;
    });
    expect(screen.queryByRole("row", { name: /^stale\.kind/ })).toBeNull();
    expect(screen.queryByText("stale.kind")).toBeNull();
    expect(screen.getByText("Nothing is stuck.")).toBeDefined();
  });

  it("aborts its read when it goes away, and starts no other", async () => {
    const reading = deferred<StuckWorkReading>();
    mocks.getStuckWork.mockReturnValue(reading.promise);
    const view = render(<StuckWork />);
    const signal = mocks.getStuckWork.mock.calls[0]?.[0];
    expect(signal?.aborted).toBe(false);
    view.unmount();
    expect(signal?.aborted).toBe(true);
    reading.resolve(stuck());
    await Promise.resolve();
    expect(mocks.getStuckWork).toHaveBeenCalledTimes(1);
  });

  it("starts no read after the page has gone, when a Try again was out", async () => {
    const retrying = deferred<undefined>();
    mocks.getStuckWork.mockResolvedValue(stuck({ jobs: [job(J1)] }));
    mocks.retryStuckJob.mockReturnValue(retrying.promise);
    const view = render(<StuckWork />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    const readsBefore = mocks.getStuckWork.mock.calls.length;
    view.unmount();
    await act(async () => { retrying.resolve(undefined); await retrying.promise; });
    expect(mocks.getStuckWork).toHaveBeenCalledTimes(readsBefore);
  });

  it("starts no read after the page has gone, when a Close was out", async () => {
    const closing = deferred<undefined>();
    mocks.getStuckWork.mockResolvedValue(stuck({ jobs: [job(J1)] }));
    mocks.closeStuckJob.mockReturnValue(closing.promise);
    const view = render(<StuckWork />);
    fireEvent.click(await screen.findByRole("button", { name: "Close with a note" }));
    fireEvent.change(noteBox(), { target: { value: "Sent by hand" } });
    fireEvent.click(screen.getByRole("button", { name: "Close the job" }));
    const readsBefore = mocks.getStuckWork.mock.calls.length;
    view.unmount();
    await act(async () => { closing.resolve(undefined); await closing.promise; });
    expect(mocks.getStuckWork).toHaveBeenCalledTimes(readsBefore);
  });

  it("starts no read after the page has gone, when the self-test was out", async () => {
    const running = deferred<SelfTestResult>();
    mocks.getStuckWork.mockResolvedValue(stuck());
    mocks.runSelfTest.mockReturnValue(running.promise);
    const view = render(<StuckWork />);
    await screen.findByText("Nothing is stuck.");
    fireEvent.click(screen.getByRole("button", { name: "Run the self-test" }));
    const readsBefore = mocks.getStuckWork.mock.calls.length;
    view.unmount();
    await act(async () => { running.resolve(selfTestAnswer("done")); await running.promise; });
    expect(mocks.getStuckWork).toHaveBeenCalledTimes(readsBefore);
  });

  it("sends one Try again however many times the button is pressed, and shows the work as it goes", async () => {
    const retrying = deferred<undefined>();
    mocks.getStuckWork.mockResolvedValueOnce(stuck({ jobs: [job(J1)] })).mockResolvedValueOnce(stuck({ jobs: [] }));
    mocks.retryStuckJob.mockReturnValue(retrying.promise);
    render(<StuckWork />);
    const button = await screen.findByRole<HTMLButtonElement>("button", { name: "Try again" });
    // Both presses land before React draws the button disabled, so only the page's own guard keeps the second out.
    act(() => { button.click(); button.click(); });
    expect(button.disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Close with a note" }).disabled).toBe(true);
    expect(screen.getByText("Putting it back on the list…")).toBeDefined();
    expect(mocks.retryStuckJob).toHaveBeenCalledTimes(1);
    retrying.resolve(undefined);
    expect(await screen.findByText("Nothing is stuck.")).toBeDefined();
    expect(mocks.retryStuckJob).toHaveBeenCalledTimes(1);
  });

  it("keeps a row busy until the newest read lands, when two rows act at once", async () => {
    const retryAlpha = deferred<undefined>();
    const retryBeta = deferred<undefined>();
    const afterAlpha = deferred<StuckWorkReading>();
    const afterBeta = deferred<StuckWorkReading>();
    const both = stuck({ jobs: [job(J1, { kind: "alpha.send" }), job(J2, { kind: "beta.send" })] });
    mocks.getStuckWork
      .mockResolvedValueOnce(both)
      .mockReturnValueOnce(afterAlpha.promise)
      .mockReturnValueOnce(afterBeta.promise);
    mocks.retryStuckJob.mockReturnValueOnce(retryAlpha.promise).mockReturnValueOnce(retryBeta.promise);
    render(<StuckWork />);
    const alpha = await screen.findByRole("row", { name: /^alpha\.send/ });
    const beta = screen.getByRole("row", { name: /^beta\.send/ });
    fireEvent.click(within(alpha).getByRole("button", { name: "Try again" }));
    fireEvent.click(within(beta).getByRole("button", { name: "Try again" }));
    // Alpha's read begins, and is replaced when beta's begins.
    await act(async () => { retryAlpha.resolve(undefined); await retryAlpha.promise; });
    await act(async () => { retryBeta.resolve(undefined); await retryBeta.promise; });
    await waitFor(() => { expect(mocks.getStuckWork).toHaveBeenCalledTimes(3); });
    await act(async () => { afterAlpha.resolve(both); await afterAlpha.promise; });
    // The older read has ended; the list on screen is still the old one, so alpha stays busy.
    expect(within(screen.getByRole("row", { name: /^alpha\.send/ })).getByRole<HTMLButtonElement>("button", { name: "Try again" }).disabled).toBe(true);
    await act(async () => { afterBeta.resolve(both); await afterBeta.promise; });
    await waitFor(() => {
      expect(within(screen.getByRole("row", { name: /^alpha\.send/ })).getByRole<HTMLButtonElement>("button", { name: "Try again" }).disabled).toBe(false);
    });
    expect(within(screen.getByRole("row", { name: /^beta\.send/ })).getByRole<HTMLButtonElement>("button", { name: "Try again" }).disabled).toBe(false);
  });

  it("puts focus back on the button pressed when focus was lost and the job is still listed after a refusal", async () => {
    mocks.getStuckWork.mockResolvedValue(stuck({ jobs: [job(J1)] }));
    mocks.retryStuckJob.mockRejectedValue(new ApiError(
      409, "This server can no longer run this kind of job. Close it with a note.", "JOB_KIND_UNREADABLE",
    ));
    render(<StuckWork />);
    const button = await screen.findByRole("button", { name: "Try again" });
    // Focus is lost: nothing holds it, as when the pressed button goes disabled and the browser lets go.
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(button);
    await screen.findByText("This server can no longer run this kind of job. Close it with a note.");
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: "Try again" })); });
  });

  it("moves focus to the heading only when it was lost and the row has gone", async () => {
    mocks.getStuckWork.mockResolvedValueOnce(stuck({ jobs: [job(J1)] })).mockResolvedValueOnce(stuck());
    mocks.retryStuckJob.mockResolvedValue(undefined);
    render(<StuckWork />);
    const button = await screen.findByRole("button", { name: "Try again" });
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(button);
    await screen.findByText("Nothing is stuck.");
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Stuck work" })); });
  });

  it("moves focus to the heading when it was lost and the list cannot be read again after an action", async () => {
    mocks.getStuckWork
      .mockResolvedValueOnce(stuck({ jobs: [job(J1)] }))
      .mockRejectedValueOnce(new ApiError(500, "The list could not be read.", "X"));
    mocks.retryStuckJob.mockResolvedValue(undefined);
    render(<StuckWork />);
    const button = await screen.findByRole("button", { name: "Try again" });
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(button);
    await screen.findByText("The list could not be read.");
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Stuck work" })); });
  });

  it("shows the list being read again after an error, and lands focus on the heading when the read is back", async () => {
    const again = deferred<StuckWorkReading>();
    mocks.getStuckWork
      .mockResolvedValueOnce(stuck({ jobs: [job(J1)] }))
      .mockRejectedValueOnce(new ApiError(500, "The list could not be read.", "X"))
      .mockReturnValueOnce(again.promise);
    mocks.retryStuckJob.mockResolvedValue(undefined);
    render(<StuckWork />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    const readAgain = await screen.findByRole<HTMLButtonElement>("button", { name: "Read the list again" });
    // Focus is lost, as it is when the pressed button is disabled for the read and Chromium lets it go.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(readAgain);
    expect(readAgain.disabled).toBe(true);
    expect(screen.getByText("Reading the list again…").closest('[role="status"]')?.getAttribute("aria-live")).toBe("polite");
    await act(async () => { again.resolve(stuck()); await again.promise; });
    expect(await screen.findByText("Nothing is stuck.")).toBeDefined();
    expect(screen.queryByText("Reading the list again…")).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Stuck work" })); });
  });

  it("lands focus on the heading after the first read is tried again, whose button goes with the error", async () => {
    mocks.getStuckWork
      .mockRejectedValueOnce(new ApiError(500, "The list could not be read.", "X"))
      .mockResolvedValueOnce(stuck());
    render(<StuckWork />);
    const tryAgain = within(await screen.findByRole("alert")).getByRole("button", { name: "Try again" });
    tryAgain.focus();
    fireEvent.click(tryAgain);
    expect(await screen.findByText("Nothing is stuck.")).toBeDefined();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Stuck work" })); });
  });

  it("leaves the caret in another row's note when a Close that was out is refused", async () => {
    const refused = deferred<undefined>();
    const both = stuck({ jobs: [job(J1, { kind: "alpha.send" }), job(J2, { kind: "beta.send" })] });
    mocks.getStuckWork.mockResolvedValue(both);
    mocks.closeStuckJob.mockReturnValueOnce(refused.promise.then(() => {
      throw new ApiError(409, "This job is already back on the list.", "JOB_NOT_STUCK");
    }));
    render(<StuckWork />);
    const alpha = await screen.findByRole("row", { name: /^alpha\.send/ });
    const beta = screen.getByRole("row", { name: /^beta\.send/ });
    fireEvent.click(within(alpha).getByRole("button", { name: "Close with a note" }));
    fireEvent.change(noteBox("alpha.send"), { target: { value: "Alpha text" } });
    fireEvent.click(screen.getByRole("button", { name: "Close the job" }));
    fireEvent.click(within(beta).getByRole("button", { name: "Close with a note" }));
    const alphaNote = noteBox("alpha.send");
    const betaNote = noteBox("beta.send");
    fireEvent.change(betaNote, { target: { value: "Beta draft" } });
    expect(document.activeElement).toBe(betaNote);

    await act(async () => { refused.resolve(undefined); await refused.promise; });
    await screen.findByText("This job is already back on the list.");
    // Alpha's buttons come back in the same render that hands alpha its refocus request (as in the twin below).
    await waitFor(() => {
      expect(within(screen.getByRole("row", { name: /^alpha\.send/ })).getByRole<HTMLButtonElement>("button", { name: "Close with a note" }).disabled).toBe(false);
    });
    expect(document.activeElement).toBe(betaNote);
    expect(betaNote.value).toBe("Beta draft");
    expect(alphaNote.value).toBe("Alpha text");
  });

  it("leaves the caret in another row's note when a Try again that was out finishes", async () => {
    const retrying = deferred<undefined>();
    const both = stuck({ jobs: [job(J1, { kind: "alpha.send" }), job(J2, { kind: "beta.send" })] });
    mocks.getStuckWork.mockResolvedValue(both);
    mocks.retryStuckJob.mockReturnValueOnce(retrying.promise);
    render(<StuckWork />);
    const alpha = await screen.findByRole("row", { name: /^alpha\.send/ });
    const beta = screen.getByRole("row", { name: /^beta\.send/ });
    fireEvent.click(within(alpha).getByRole("button", { name: "Try again" }));
    fireEvent.click(within(beta).getByRole("button", { name: "Close with a note" }));
    const betaNote = noteBox("beta.send");
    fireEvent.change(betaNote, { target: { value: "Beta draft" } });
    expect(document.activeElement).toBe(betaNote);

    await act(async () => { retrying.resolve(undefined); await retrying.promise; });
    await waitFor(() => { expect(mocks.getStuckWork).toHaveBeenCalledTimes(2); });
    await waitFor(() => {
      expect(within(screen.getByRole("row", { name: /^alpha\.send/ })).getByRole<HTMLButtonElement>("button", { name: "Try again" }).disabled).toBe(false);
    });
    expect(document.activeElement).toBe(betaNote);
    expect(betaNote.value).toBe("Beta draft");
  });

  it("sends focus to Close with a note after a Close that went through while the job is still listed", async () => {
    mocks.getStuckWork.mockResolvedValue(stuck({ jobs: [job(J1)] }));
    mocks.closeStuckJob.mockResolvedValue(undefined);
    render(<StuckWork />);
    fireEvent.click(await screen.findByRole("button", { name: "Close with a note" }));
    fireEvent.change(noteBox(), { target: { value: "Sent by hand" } });
    fireEvent.click(screen.getByRole("button", { name: "Close the job" }));
    await waitFor(() => { expect(screen.queryByLabelText(/^Note for /)).toBeNull(); });
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close with a note" })); });
  });

  it("uses a request to put focus back once: a row that goes and comes back is not focused again", async () => {
    const jobA = job(J1, { kind: "alpha.send" });
    mocks.getStuckWork
      .mockResolvedValueOnce(stuck({ jobs: [jobA] }))
      .mockResolvedValueOnce(stuck({ jobs: [jobA] }))
      .mockResolvedValueOnce(stuck())
      .mockResolvedValueOnce(stuck({ jobs: [jobA] }));
    mocks.retryStuckJob.mockRejectedValue(new ApiError(409, "This job is already back on the list.", "JOB_NOT_STUCK"));
    mocks.runSelfTest.mockResolvedValue(selfTestAnswer("done"));
    render(<StuckWork />);
    const button = await screen.findByRole("button", { name: "Try again" });
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(button);
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: "Try again" })); });

    // The person moves on; the list then drops the job and lists it again.
    screen.getByRole("button", { name: "Try again" }).blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(screen.getByRole("button", { name: "Run the self-test" }));
    await screen.findByText("Nothing is stuck.");
    await screen.findByText("The self-test ran.");
    fireEvent.click(screen.getByRole("button", { name: "Run the self-test" }));
    await screen.findByRole("row", { name: /^alpha\.send/ });
    await waitFor(() => { expect(mocks.getStuckWork).toHaveBeenCalledTimes(4); });
    // Not the row's button again: focus, lost while the self-test ran, goes back to Run the self-test.
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: "Run the self-test" })); });
    expect(document.activeElement).not.toBe(screen.getByRole("button", { name: "Try again" }));
  });

  it("keeps the newer list and shows no error when the older read fails last", async () => {
    let failOlder: (reason: Error) => void = () => undefined;
    const olderRead = new Promise<StuckWorkReading>((_resolve, reject) => { failOlder = reject; });
    mocks.getStuckWork.mockReturnValueOnce(olderRead).mockResolvedValueOnce(stuck());
    mocks.runSelfTest.mockResolvedValue(selfTestAnswer("done"));
    render(<StuckWork />);
    fireEvent.click(screen.getByRole("button", { name: "Run the self-test" }));
    expect(await screen.findByText("The self-test ran.")).toBeDefined();
    await act(async () => {
      failOlder(new ApiError(500, "The older read failed.", "X"));
      await olderRead.catch(() => undefined);
    });
    expect(screen.queryByText("The older read failed.")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Nothing is stuck.")).toBeDefined();
  });

  it("gives the verdict when there has been no reading at all", async () => {
    mocks.getStuckWork.mockRejectedValue(new ApiError(500, "The list could not be read.", "X"));
    mocks.runSelfTest.mockResolvedValue(selfTestAnswer("queued"));
    render(<StuckWork />);
    await screen.findByText("The list could not be read.");
    fireEvent.click(screen.getByRole("button", { name: "Run the self-test" }));
    expect(await screen.findByText("The self-test has not run yet. It is still waiting.")).toBeDefined();
  });

  it("sends one self-test however many times the button is pressed", async () => {
    const running = deferred<SelfTestResult>();
    mocks.getStuckWork.mockResolvedValue(stuck());
    mocks.runSelfTest.mockReturnValue(running.promise);
    render(<StuckWork />);
    await screen.findByText("Nothing is stuck.");
    const button = screen.getByRole("button", { name: "Run the self-test" });
    // Both presses land before React draws the button disabled, so only the page's own guard keeps the second out.
    act(() => { button.click(); button.click(); });
    expect(mocks.runSelfTest).toHaveBeenCalledTimes(1);
    running.resolve(selfTestAnswer("done"));
    expect(await screen.findByText("The self-test ran.")).toBeDefined();
    expect(mocks.runSelfTest).toHaveBeenCalledTimes(1);
  });

  it("shows the self-test as running, and its verdict when it has run", async () => {
    const running = deferred<SelfTestResult>();
    mocks.getStuckWork.mockResolvedValue(stuck());
    mocks.runSelfTest.mockReturnValue(running.promise);
    render(<StuckWork />);
    await screen.findByText("Nothing is stuck.");
    fireEvent.click(screen.getByRole("button", { name: "Run the self-test" }));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Run the self-test" }).disabled).toBe(true);
    expect(screen.getByText("Running the self-test…")).toBeDefined();
    expect(screen.queryByText("The self-test ran.")).toBeNull();
    running.resolve(selfTestAnswer("done"));
    expect(await screen.findByText("The self-test ran.")).toBeDefined();
    expect(mocks.getStuckWork).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["done", false, "The self-test ran."],
    ["dead", false, "The self-test did not finish. It is in the list below."],
    ["abandoned", false, "The self-test was closed by hand."],
    ["queued", false, "The self-test has not run yet. It is still waiting."],
    ["running", false, "The self-test is running. It had not finished when the server stopped waiting."],
    ["queued", true, "The self-test is waiting. The worker is switched off."],
    ["running", true, "The self-test is running on another server."],
  ] as const)("says what became of the self-test's job: %s, worker off %s", async (state, workerOff, sentence) => {
    // The list never holds the self-test's job here: the verdict comes from the server's answer alone.
    mocks.getStuckWork.mockResolvedValue(workerOff ? stuck({ worker: { worker: "off" } }) : stuck());
    mocks.runSelfTest.mockResolvedValue(selfTestAnswer(state));
    render(<StuckWork />);
    await screen.findByText("Nothing is stuck.");
    fireEvent.click(screen.getByRole("button", { name: "Run the self-test" }));
    expect(await screen.findByText(sentence)).toBeDefined();
    expect(mocks.getStuckWork).toHaveBeenCalledTimes(2);
  });

  it("still gives the verdict when the list cannot be read again afterwards", async () => {
    mocks.getStuckWork
      .mockResolvedValueOnce(stuck())
      .mockRejectedValueOnce(new ApiError(500, "The list could not be read.", "X"));
    mocks.runSelfTest.mockResolvedValue(selfTestAnswer("done"));
    render(<StuckWork />);
    await screen.findByText("Nothing is stuck.");
    fireEvent.click(screen.getByRole("button", { name: "Run the self-test" }));
    expect(await screen.findByText("The self-test ran.")).toBeDefined();
    expect(screen.getByText("The list could not be read.")).toBeDefined();
  });

  it("shows the server's words when the self-test is refused", async () => {
    mocks.getStuckWork.mockResolvedValue(stuck());
    mocks.runSelfTest.mockRejectedValue(new ApiError(403, "Platform administrators only.", "FORBIDDEN"));
    render(<StuckWork />);
    await screen.findByText("Nothing is stuck.");
    fireEvent.click(screen.getByRole("button", { name: "Run the self-test" }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Platform administrators only.")).toBeDefined();
    expect(screen.queryByText("The self-test ran.")).toBeNull();
  });

  it.each(["a verdict", "a refusal"] as const)(
    "gives focus back to Run the self-test once it settles with %s, when focus was lost while it ran",
    async (ending) => {
      const running = deferred<SelfTestResult>();
      mocks.getStuckWork.mockResolvedValue(stuck());
      mocks.runSelfTest.mockReturnValue(ending === "a verdict" ? running.promise : running.promise.then(() => {
        throw new ApiError(403, "Platform administrators only.", "FORBIDDEN");
      }));
      render(<StuckWork />);
      await screen.findByText("Nothing is stuck.");
      const button = screen.getByRole<HTMLButtonElement>("button", { name: "Run the self-test" });
      // Chromium lets focus go to the page's body when a focused button is disabled. happy-dom keeps it on the
      // disabled button and will not blur it there, so the test lets focus go just before the press.
      button.focus();
      button.blur();
      expect(document.activeElement).toBe(document.body);
      fireEvent.click(button);
      expect(button.disabled).toBe(true);
      await act(async () => { running.resolve(selfTestAnswer("done")); await running.promise.catch(() => undefined); });
      await screen.findByText(ending === "a verdict" ? "The self-test ran." : "Platform administrators only.");
      await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: "Run the self-test" })); });
      expect(button.disabled).toBe(false);
    },
  );

  it("leaves focus where the person moved it while the self-test ran", async () => {
    const running = deferred<SelfTestResult>();
    mocks.getStuckWork.mockResolvedValue(stuck({ jobs: [job(J1)] }));
    mocks.runSelfTest.mockReturnValue(running.promise);
    render(<StuckWork />);
    const tryAgain = await screen.findByRole("button", { name: "Try again" });
    fireEvent.click(screen.getByRole("button", { name: "Run the self-test" }));
    tryAgain.focus();
    await act(async () => { running.resolve(selfTestAnswer("done")); await running.promise; });
    await screen.findByText("The self-test ran.");
    await act(async () => { await Promise.resolve(); });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Try again" }));
  });

  it("leaves to a row action still out the focus it gives back, when the self-test settles first", async () => {
    const running = deferred<SelfTestResult>();
    const refused = deferred<undefined>();
    mocks.getStuckWork.mockResolvedValue(stuck({ jobs: [job(J1)] }));
    mocks.runSelfTest.mockReturnValue(running.promise);
    mocks.retryStuckJob.mockReturnValueOnce(refused.promise.then(() => {
      throw new ApiError(409, "This server can no longer run this kind of job. Close it with a note.", "JOB_KIND_UNREADABLE");
    }));
    render(<StuckWork />);
    const tryAgain = await screen.findByRole("button", { name: "Try again" });
    // Focus is lost, as it is in Chromium once the pressed button is disabled.
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(tryAgain);
    fireEvent.click(screen.getByRole("button", { name: "Run the self-test" }));
    await act(async () => { running.resolve(selfTestAnswer("done")); await running.promise; });
    await screen.findByText("The self-test ran.");
    await act(async () => { await Promise.resolve(); });
    // The row's action is still out: the self-test leaves focus for it.
    expect(document.activeElement).toBe(document.body);
    await act(async () => { refused.resolve(undefined); await refused.promise; });
    await screen.findByText("This server can no longer run this kind of job. Close it with a note.");
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: "Try again" })); });
  });

  // ---- An answer that never came, or does not say ------------------------------

  /** Presses the row's own button for one action; Close opens its note, types one and sends it. */
  async function press(action: "retry" | "close"): Promise<void> {
    if (action === "retry") {
      fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
      return;
    }
    fireEvent.click(await screen.findByRole("button", { name: "Close with a note" }));
    fireEvent.change(noteBox(), { target: { value: "Sent by hand" } });
    fireEvent.click(screen.getByRole("button", { name: "Close the job" }));
  }
  const ACTIONS = [
    { action: "retry", mock: mocks.retryStuckJob, done: "put back on the list", working: "Putting it back on the list…" },
    { action: "close", mock: mocks.closeStuckJob, done: "closed", working: "Closing it…" },
  ] as const;
  const lostConnection = (): ApiError => new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
  const alertTexts = (): readonly (string | null)[] => screen.queryAllByRole("alert").map((alert) => alert.textContent);

  it.each(ACTIONS.flatMap((action) => ([
    ["the connection drops", lostConnection()],
    ["the server fails", new ApiError(500, "Internal server error.", "INTERNAL_ERROR")],
    ["something between answers for the server", new ApiError(502, "Request failed (502)", "UNKNOWN")],
    ["something between gives up on the request", new ApiError(408, "Request failed (HTTP 408).", "UNKNOWN")],
    ["the answer has the wrong shape", new ApiError(0, "Server returned an unexpected response shape for POST /admin/jobs/x", "RESPONSE_VALIDATION_ERROR")],
    ["the answer cannot be read", new SyntaxError("Unexpected end of JSON input")],
  ] as const).map(([why, error]) => ({ ...action, why, error }))))(
    "when $why, $action says the server did not say, and that the job was still stuck when the list was read",
    async ({ action, mock, done, error }) => {
      mocks.getStuckWork.mockResolvedValue(stuck({ jobs: [job(J1)] }));
      mock.mockRejectedValue(error);
      render(<StuckWork />);
      await press(action);
      await screen.findByText(`The server did not say whether this job was ${done}. It was still stuck when the list was read, so you can do it again.`);
      expect(alertTexts()).toHaveLength(1);
      expect(mocks.getStuckWork).toHaveBeenCalledTimes(2);
      if (action === "close") expect(noteBox().value).toBe("Sent by hand");
    },
  );

  it.each(ACTIONS)("a lost answer to $action whose job has left the list says it may have been done, once", async ({ action, mock, done }) => {
    mocks.getStuckWork.mockResolvedValueOnce(stuck({ jobs: [job(J1)] })).mockResolvedValue(stuck());
    mock.mockRejectedValue(lostConnection());
    render(<StuckWork />);
    await press(action);
    expect(await screen.findByText("Nothing is stuck.")).toBeDefined();
    expect(alertTexts()).toEqual([
      `The server did not say whether this job was ${done}. It is no longer among the stuck jobs, so it may have been. (email.send)`,
    ]);
    // Nothing claims that it went through.
    expect(newsRegion().textContent).toBe("");
  });

  it.each(ACTIONS)("a lost answer to $action with the connection still down sends the person to read the list, and then says what it shows", async ({ action, mock, done }) => {
    mocks.getStuckWork
      .mockResolvedValueOnce(stuck({ jobs: [job(J1)] }))
      .mockRejectedValueOnce(lostConnection())
      .mockResolvedValue(stuck({ jobs: [job(J1)] }));
    mock.mockRejectedValue(lostConnection());
    render(<StuckWork />);
    await press(action);
    expect(await screen.findByText(`The server did not say whether this job was ${done}. Read the list again to see.`)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Read the list again" }));
    expect(await screen.findByText(`The server did not say whether this job was ${done}. It was still stuck when the list was read, so you can do it again.`)).toBeDefined();
    expect(alertTexts()).toHaveLength(1);
  });

  it.each(ACTIONS)("a lost answer to $action says nothing until the list has been read again: the row is still at work", async ({ action, mock, working }) => {
    const again = deferred<StuckWorkReading>();
    mocks.getStuckWork.mockResolvedValueOnce(stuck({ jobs: [job(J1)] })).mockReturnValueOnce(again.promise);
    mock.mockRejectedValue(lostConnection());
    render(<StuckWork />);
    await press(action);
    await waitFor(() => { expect(mocks.getStuckWork).toHaveBeenCalledTimes(2); });
    expect(screen.getByText(working)).toBeDefined();
    expect(alertTexts()).toEqual([]);
    await act(async () => { again.resolve(stuck({ jobs: [job(J1)] })); await again.promise; });
    await waitFor(() => { expect(alertTexts()).toHaveLength(1); });
    expect(screen.queryByText(working)).toBeNull();
  });

  it("keeps the words and the note form under a row in the cell that wraps, inside the part of the table that shows", async () => {
    mocks.getStuckWork.mockResolvedValue(stuck({ jobs: [job(J1)] }));
    mocks.closeStuckJob.mockRejectedValue(lostConnection());
    render(<StuckWork />);
    await press("close");
    // Every other cell of the table keeps to one line; a sentence there ran off a phone's screen.
    for (const inside of [await screen.findByRole("alert"), noteBox()]) {
      expect(inside.closest("td")?.className).toBe("admin-panel-row-detail");
      expect(inside.closest(".admin-panel-table-wrap--details")).not.toBeNull();
    }
  });

  it("a second press after a lost answer is told by the server what the first one did", async () => {
    mocks.getStuckWork
      .mockResolvedValueOnce(stuck({ jobs: [job(J1)] }))
      .mockResolvedValueOnce(stuck({ jobs: [job(J1)] }))
      .mockResolvedValue(stuck());
    mocks.closeStuckJob
      .mockRejectedValueOnce(lostConnection())
      .mockRejectedValueOnce(new ApiError(409, "This job has already been closed.", "JOB_NOT_STUCK"));
    render(<StuckWork />);
    await press("close");
    await screen.findByText(/^The server did not say whether this job was closed\. It was still stuck/u);
    // The note is still there, so the same press needs nothing typed again.
    fireEvent.click(screen.getByRole("button", { name: "Close the job" }));
    expect(await screen.findByText("Nothing is stuck.")).toBeDefined();
    expect(mocks.closeStuckJob.mock.calls).toEqual([[J1, "Sent by hand"], [J1, "Sent by hand"]]);
    expect(alertTexts()).toEqual(["This job has already been closed. (email.send)"]);
  });

  it.each(ACTIONS.flatMap((action) => ["DB_POOL_FULL", "DB_UNREACHABLE"].map((code) => ({ ...action, code }))))(
    "$action refused for want of a database connection ($code) says nothing was changed, and never to 'try again'",
    async ({ action, mock, code }) => {
      mocks.getStuckWork.mockResolvedValue(stuck({ jobs: [job(J1)] }));
      mock.mockRejectedValue(new ApiError(503, "Venviewer is too busy to do this just now. Try again in a moment.", code));
      render(<StuckWork />);
      await press(action);
      // "Try again" is the button beside a refused Close, and it runs the job.
      expect(await screen.findByText("Venviewer is too busy to do this just now, so nothing was changed. If the job is still listed in a moment, do it again.")).toBeDefined();
      await waitFor(() => { expect(mocks.getStuckWork).toHaveBeenCalledTimes(2); });
      expect(alertTexts()).toHaveLength(1);
    },
  );

  // ---- The review's page items ------------------------------------------------

  it("a job someone has already closed says so, in the server's words, and not that it is back on the list", async () => {
    mocks.getStuckWork.mockResolvedValueOnce(stuck({ jobs: [job(J1)] })).mockResolvedValueOnce(stuck({ jobs: [] }));
    mocks.retryStuckJob.mockRejectedValue(new ApiError(409, "This job has already been closed.", "JOB_NOT_STUCK"));
    render(<StuckWork />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Nothing is stuck.")).toBeDefined();
    const alert = screen.getByRole("alert");
    expect([...alert.childNodes].map((node) => node.textContent)).toEqual(["This job has already been closed. (email.send)"]);
    expect(screen.queryByText(/This job is already back on the list\./)).toBeNull();
  });

  it("counts how long ago the worker ran on the server's own clock, and says when the list was read", async () => {
    // The browser's clock is ten minutes ahead of the server's: "ago" must not take it in.
    const serverNowMs = Date.now() - 10 * 60_000;
    mocks.getStuckWork.mockResolvedValue(stuck({ serverNowMs }));
    render(<StuckWork />);
    expect(await screen.findByText("The worker last ran 3 minutes ago.")).toBeDefined();
    const readAt = screen.getByText(/^The list was read at /u);
    expect(readAt.textContent).toMatch(/^The list was read at \d{2}:\d{2}\.$/u);
  });

  it("has one polite live region from the first render, which says the self-test's verdict and each action that went through", async () => {
    const reading = deferred<StuckWorkReading>();
    mocks.getStuckWork.mockReturnValueOnce(reading.promise)
      .mockResolvedValueOnce(stuck({ jobs: [job(J1), job(J2, { kind: "sheet.send", venueName: null, venueId: null })] }))
      .mockResolvedValueOnce(stuck({ jobs: [job(J2, { kind: "sheet.send", venueName: null, venueId: null })] }))
      .mockResolvedValue(stuck());
    mocks.runSelfTest.mockResolvedValue(selfTestAnswer("done"));
    mocks.retryStuckJob.mockResolvedValue(undefined);
    mocks.closeStuckJob.mockResolvedValue(undefined);
    render(<StuckWork />);
    // There before anything is read, and empty.
    const region = newsRegion();
    expect(region.getAttribute("aria-atomic")).toBe("true");
    expect(region.textContent).toBe("");
    reading.resolve(stuck());
    await screen.findByText("Nothing is stuck.");

    fireEvent.click(screen.getByRole("button", { name: "Run the self-test" }));
    await waitFor(() => { expect(newsRegion().textContent).toBe("The self-test ran."); });
    expect(newsRegion()).toBe(region);

    fireEvent.click(within(await screen.findByRole("row", { name: /^email\.send/ })).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(newsRegion().textContent).toBe("Put back on the list: email.send, Test Hall."); });

    const sheet = screen.getByRole("row", { name: /^sheet\.send/ });
    fireEvent.click(within(sheet).getByRole("button", { name: "Close with a note" }));
    fireEvent.change(noteBox("sheet.send", "The platform"), { target: { value: "Sent by hand" } });
    fireEvent.click(screen.getByRole("button", { name: "Close the job" }));
    await waitFor(() => { expect(newsRegion().textContent).toBe("Closed: sheet.send, The platform."); });
    expect(newsRegion()).toBe(region);
  });

  it("a second self-test empties the live region while it runs, and it stays empty when that run cannot be started", async () => {
    let failToStart: (reason: Error) => void = () => undefined;
    const cannotStart = new Promise<SelfTestResult>((_resolve, reject) => { failToStart = reject; });
    mocks.getStuckWork.mockResolvedValue(stuck());
    mocks.runSelfTest.mockResolvedValueOnce(selfTestAnswer("done")).mockReturnValueOnce(cannotStart);
    render(<StuckWork />);
    await screen.findByText("Nothing is stuck.");
    fireEvent.click(screen.getByRole("button", { name: "Run the self-test" }));
    await waitFor(() => { expect(newsRegion().textContent).toBe("The self-test ran."); });

    fireEvent.click(screen.getByRole("button", { name: "Run the self-test" }));
    expect(screen.getByText("Running the self-test…")).toBeDefined();
    expect(newsRegion().textContent).toBe("");
    await act(async () => {
      failToStart(new ApiError(500, "The self-test could not be started.", "X"));
      await cannotStart.catch(() => undefined);
    });
    expect(await screen.findByText("The self-test could not be started.")).toBeDefined();
    expect(newsRegion().textContent).toBe("");
  });

  it("says the same verdict twice as a change: the live region is empty while the second self-test runs", async () => {
    const second = deferred<SelfTestResult>();
    mocks.getStuckWork.mockResolvedValue(stuck());
    mocks.runSelfTest.mockResolvedValueOnce(selfTestAnswer("done")).mockReturnValueOnce(second.promise);
    render(<StuckWork />);
    await screen.findByText("Nothing is stuck.");
    fireEvent.click(screen.getByRole("button", { name: "Run the self-test" }));
    await waitFor(() => { expect(newsRegion().textContent).toBe("The self-test ran."); });

    fireEvent.click(screen.getByRole("button", { name: "Run the self-test" }));
    expect(newsRegion().textContent).toBe("");
    second.resolve(selfTestAnswer("done"));
    await waitFor(() => { expect(newsRegion().textContent).toBe("The self-test ran."); });
  });

  it("empties an earlier outcome from the live region while a new row action runs", async () => {
    const closing = deferred<undefined>();
    const sheet = job(J2, { kind: "sheet.send", venueName: null, venueId: null });
    mocks.getStuckWork
      .mockResolvedValueOnce(stuck({ jobs: [job(J1), sheet] }))
      .mockResolvedValueOnce(stuck({ jobs: [sheet] }))
      .mockResolvedValue(stuck());
    mocks.retryStuckJob.mockResolvedValue(undefined);
    mocks.closeStuckJob.mockReturnValueOnce(closing.promise);
    render(<StuckWork />);
    fireEvent.click(within(await screen.findByRole("row", { name: /^email\.send/ })).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(newsRegion().textContent).toBe("Put back on the list: email.send, Test Hall."); });

    fireEvent.click(within(screen.getByRole("row", { name: /^sheet\.send/ })).getByRole("button", { name: "Close with a note" }));
    // Opening the note is not an action: the outcome stays until the Close is sent.
    expect(newsRegion().textContent).toBe("Put back on the list: email.send, Test Hall.");
    fireEvent.change(noteBox("sheet.send", "The platform"), { target: { value: "Sent by hand" } });
    fireEvent.click(screen.getByRole("button", { name: "Close the job" }));
    expect(screen.getByText("Closing it…")).toBeDefined();
    expect(newsRegion().textContent).toBe("");
    await act(async () => { closing.resolve(undefined); await closing.promise; });
    await waitFor(() => { expect(newsRegion().textContent).toBe("Closed: sheet.send, The platform."); });
  });

  it("makes each row's kind its header cell, describes its buttons by that row, and names its note for that job", async () => {
    mocks.getStuckWork.mockResolvedValue(stuck({ jobs: [job(J1, { kind: "alpha.send" }), job(J2, { kind: "beta.send", venueName: "Other Hall" })] }));
    render(<StuckWork />);
    const alpha = await screen.findByRole("row", { name: /^alpha\.send/ });
    const beta = screen.getByRole("row", { name: /^beta\.send/ });
    expect(within(alpha).getByRole("rowheader").textContent).toBe("alpha.send");
    expect(within(alpha).getByRole("rowheader").getAttribute("scope")).toBe("row");
    expect(within(beta).getByRole("rowheader").textContent).toBe("beta.send");
    // Same names, told apart by what they are described by.
    expect(descriptionOf(within(alpha).getByRole("button", { name: "Try again" })))
      .toBe("alpha.send Test Hall Try again runs a job again now, from its first try.");
    expect(descriptionOf(within(beta).getByRole("button", { name: "Try again" })))
      .toBe("beta.send Other Hall Try again runs a job again now, from its first try.");
    expect(descriptionOf(within(beta).getByRole("button", { name: "Close with a note" })))
      .toBe("beta.send Other Hall Close with a note stops a job for good and keeps your note.");
    fireEvent.click(within(alpha).getByRole("button", { name: "Close with a note" }));
    fireEvent.click(within(beta).getByRole("button", { name: "Close with a note" }));
    expect(noteBox("alpha.send", "Test Hall")).not.toBe(noteBox("beta.send", "Other Hall"));
  });

  it("says what each action will do before it is pressed, and the Close in the note form is 'Close the job'", async () => {
    mocks.getStuckWork.mockResolvedValue(stuck({ jobs: [job(J1)] }));
    render(<StuckWork />);
    expect(await screen.findByText("Try again runs a job again now, from its first try.")).toBeDefined();
    expect(screen.getByText("Close with a note stops a job for good and keeps your note.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Close with a note" }));
    expect(screen.getByText("Closing stops this job for good. It will not run again. Your note is kept with it.")).toBeDefined();
    expect(descriptionOf(noteBox())).toBe("Closing stops this job for good. It will not run again. Your note is kept with it. 1 to 500 characters.");
    const submit = screen.getByRole("button", { name: "Close the job" });
    expect(descriptionOf(submit)).toBe("email.send Test Hall Closing stops this job for good. It will not run again. Your note is kept with it.");
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });
});
