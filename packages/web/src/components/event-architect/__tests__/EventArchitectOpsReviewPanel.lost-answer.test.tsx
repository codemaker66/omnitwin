import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { EventArchitectOpsReviewPanel } from "../EventArchitectOpsReviewPanel.js";

// A sign-off sent through the app's real client, over a network that loses the
// answer once the server has the review: the panel may not say what it cannot
// know. The client turns a dropped connection, and a success it cannot read,
// into an error of its own with no status.

vi.mock("../../../api/spaces.js", () => ({ getVenue: () => Promise.resolve({ timezone: "Europe/London" }) }));

const DIGEST = "a".repeat(64);
const ID = "11111111-1111-4111-8111-111111111111";
const CANDIDATE = { candidateId: ID, snapshotDigest: DIGEST, validation: { proofDigest: DIGEST }, guestFlowEvidence: { artifactHash: DIGEST } };
const OPEN = {
  candidateId: ID, status: "open", blockingForOpsCompilation: true,
  requiredData: ["surveyed_door_positions", "reviewed_route_model", "venue_operations_signoff"], activeArtifact: null, history: [],
};
const CANNOT_TELL = "We could not confirm whether the review was recorded. Record it again: unchanged, it is recorded once.";

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let answer: () => Promise<Response>;
let sent: string[] = [];

beforeEach(() => {
  sent = [];
  vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => {
    if (init?.method !== "POST") return Promise.resolve(json(200, { data: OPEN }));
    sent.push(typeof init.body === "string" ? init.body : "");
    return answer();
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function record(): Promise<string | undefined> {
  render(<EventArchitectOpsReviewPanel candidate={CANDIDATE} venueId={ID} requestDigest={DIGEST} canReview />);
  await screen.findByText("Awaiting reviewed evidence");
  for (const field of screen.getAllByLabelText("Source label")) fireEvent.change(field, { target: { value: "Survey of 2 December" } });
  for (const field of screen.getAllByLabelText("Source reference")) fireEvent.change(field, { target: { value: "Survey folder, sheet 4" } });
  for (const field of screen.getAllByLabelText("SHA-256 content digest")) fireEvent.change(field, { target: { value: DIGEST } });
  fireEvent.change(screen.getByLabelText("Review note"), { target: { value: "Doors measured and the route walked." } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Record review" })); await Promise.resolve(); });
  return (await screen.findByRole("alert")).textContent?.trim();
}

describe("a sign-off whose answer is lost", () => {
  it("is not said to be unrecorded when the connection drops after the server has it, and is sent again as the same one", async () => {
    answer = () => Promise.reject(new TypeError("Failed to fetch"));
    expect(await record()).toBe(CANNOT_TELL);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Record review" })); await Promise.resolve(); });
    await vi.waitFor(() => { expect(sent).toHaveLength(2); });
    expect(sent[1]).toBe(sent[0]);
  });

  it("is not said to be unrecorded when the server's success cannot be read", async () => {
    answer = () => Promise.resolve(json(201, { data: { something: "newer" } }));
    expect(await record()).toBe(CANNOT_TELL);
  });

  it("is not said to be unrecorded when something between answers for the server", async () => {
    answer = () => Promise.resolve(new Response("<html>Bad gateway</html>", { status: 502 }));
    expect(await record()).toBe(CANNOT_TELL);
  });

  it("is said to be unrecorded when the server refuses it", async () => {
    answer = () => Promise.resolve(json(409, { error: "Select this candidate before recording its Ops review", code: "CANDIDATE_NOT_SELECTED" }));
    expect(await record()).toBe("Select this candidate before recording its Ops review. Nothing was recorded.");
  });
});
