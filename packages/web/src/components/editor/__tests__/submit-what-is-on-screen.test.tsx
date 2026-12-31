import { Scene } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../api/client.js";
import * as configApi from "../../../api/configurations.js";
import type { BatchObjectInput, BatchSaveResponse, Configuration, PlacedObject } from "../../../api/configurations.js";
import type { Space } from "../../../api/spaces.js";
import { resetGangwayReviewRecordForTesting } from "../../../lib/gangway-review-record.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useRoomDimensionsStore } from "../../../stores/room-dimensions-store.js";
import { moveRefusal } from "../review-move-refusal.js";
import { LAYOUT_IS_EMPTY, NOT_SAVED_AS_DRAWN, SEND_ROUNDS_AT_MOST, submitConfigurationForReview } from "../SubmitForReviewPanel.js";

// ---------------------------------------------------------------------------
// What the venue is sent is what is on screen. A submit snapshots the layout
// as the server holds it, after a save, the layout's aisle check and (for a
// guest's preview) its picture, each a request that takes time. A chair moved
// while one of them was out was left out of what went: the save had been
// answered and nothing looked again. The editor store, the bridge's flush, the
// aisle check's record and the submit flow are real here; a stand-in server
// keeps what was saved, and the submit notes what it held at that moment.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({ submitForReview: vi.fn(), captureOrthographic: vi.fn() }));
vi.mock("../../../api/configurations.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/configurations.js")>(),
  authBatchSave: vi.fn(),
  publicBatchSave: vi.fn(),
  getConfig: vi.fn(),
  patchConfigMetadata: vi.fn(),
  updatePublicThumbnail: vi.fn(),
}));
vi.mock("../../../api/configuration-reviews.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/configuration-reviews.js")>(),
  submitForReview: mocks.submitForReview,
}));
vi.mock("../../../lib/ortho-capture.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../lib/ortho-capture.js")>(),
  captureOrthographic: mocks.captureOrthographic,
}));
vi.mock("../../../observability/failure-reports.js", () => ({ reportFailure: vi.fn() }));

const CONFIG_ID = "11111111-1111-4111-8111-111111111111";
const ROOM: Space = {
  id: "space-robert-adam", venueId: "venue-1", name: "Robert Adam Room", slug: "robert-adam-room",
  widthM: "11.4", lengthM: "12.7", heightM: "5", floorPlanOutline: [],
};

/** What the send says when a save of this tab's has met a newer layout, whether its notice shows or was put away. */
const CHANGED_ELSEWHERE = "The layout has not gone to the venue: it was changed elsewhere. Choose which version to keep, then send it again.";

interface Server {
  revision: number;
  pieces: readonly PlacedObject[];
  /** Where every piece stood, as the server had them, at each submit. */
  readonly submitted: string[];
}

const decimal = (value: number): string => value.toFixed(3);

/** Where every piece stands, as the server holds them: what the venue's snapshot is made from. */
function heldBy(server: Server): string {
  return server.pieces.map((piece) => `${piece.positionX},${piece.positionZ}`).join(" ");
}

/** Where every piece stands on screen, written as the server holds it. */
function onScreen(): string {
  return useEditorStore.getState().objects.map((piece) => `${decimal(piece.positionX)},${decimal(piece.positionZ)}`).join(" ");
}

function serve(): Server {
  const server: Server = { revision: 1, pieces: [], submitted: [] };
  const commit = (batch: readonly BatchObjectInput[]): BatchSaveResponse => {
    server.revision += 1;
    server.pieces = batch.map((piece, index): PlacedObject => ({
      // As the API does: a new piece is stored under the identity the planner gave it.
      id: piece.id ?? piece.newId ?? `99999999-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      configurationId: CONFIG_ID, assetDefinitionId: piece.assetDefinitionId,
      positionX: decimal(piece.positionX), positionY: decimal(piece.positionY), positionZ: decimal(piece.positionZ),
      rotationX: decimal(piece.rotationX), rotationY: decimal(piece.rotationY), rotationZ: decimal(piece.rotationZ),
      scale: decimal(piece.scale), sortOrder: piece.sortOrder, metadata: piece.metadata ?? null,
    }));
    return { objects: [...server.pieces], revision: server.revision };
  };
  const save = (_configId: string, batch: readonly BatchObjectInput[]): Promise<BatchSaveResponse> => Promise.resolve(commit(batch));
  vi.mocked(configApi.authBatchSave).mockImplementation(save);
  vi.mocked(configApi.publicBatchSave).mockImplementation(save);
  mocks.submitForReview.mockImplementation(() => {
    server.submitted.push(heldBy(server));
    return Promise.resolve({ created: true, reviewStatus: "submitted", notificationPolicy: "team_requested" });
  });
  return server;
}

/** The layout as the API answers a read of it: at the revision its last save made. */
function layoutRead(): Configuration {
  return { id: CONFIG_ID, revision: server.revision, spaceId: ROOM.id, venueId: ROOM.venueId, userId: "user-1", name: "Wedding breakfast", isPublicPreview: false, objects: [], metadata: null };
}

/** The API's refusal of a save made from a layout older than the one it holds. */
function newerLayoutRefusal(expectedRevision: number, currentRevision: number): ApiError {
  return new ApiError(409, "Layout changed on the server. Reload before saving again.", "REVISION_CONFLICT", {
    expectedRevision, currentRevision, changedBy: null, changedAt: "2026-12-19T19:00:00.000Z",
  });
}

/** Moves the chair, as a person does on the plan: a new place, unsaved. */
function moveChair(x: number): void {
  const chair = useEditorStore.getState().objects[0];
  if (chair === undefined) throw new Error("there is no chair to move");
  useEditorStore.getState().updateObject(chair.id, { positionX: x });
}

let server: Server;

beforeEach(() => {
  vi.clearAllMocks();
  resetGangwayReviewRecordForTesting();
  server = serve();
  useAuthStore.setState({ isAuthenticated: true, isLoading: false });
  useEditorStore.getState().reset();
  useEditorStore.setState({ configId: CONFIG_ID, configRevision: 1, isPublicPreview: false, isOnline: true, spaceId: ROOM.id });
  useEditorStore.getState().addObject("test-chair", 1, 0, 0);
  // The layout's own room has been read, so its aisle check is worked out from it.
  useRoomDimensionsStore.getState().setRoomId(ROOM.id);
  vi.mocked(configApi.getConfig).mockImplementation(() => Promise.resolve(layoutRead()));
  vi.mocked(configApi.patchConfigMetadata).mockResolvedValue({});
  vi.mocked(configApi.updatePublicThumbnail).mockResolvedValue(layoutRead());
  mocks.captureOrthographic.mockResolvedValue("data:image/jpeg;base64,plan");
});

afterEach(() => {
  resetGangwayReviewRecordForTesting();
  useEditorStore.getState().reset();
  useAuthStore.setState({ isAuthenticated: false });
});

describe("a layout sent for approval", () => {
  it("goes as it stands when nothing moves: one save, one aisle check, one submit", async () => {
    await expect(submitConfigurationForReview(CONFIG_ID)).resolves.toBe("submitted");
    expect(server.submitted).toEqual(["1.000,0.000"]);
    expect(vi.mocked(configApi.authBatchSave)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(configApi.getConfig)).toHaveBeenCalledTimes(1);
  });

  it("carries a chair moved while the first save was on its way", async () => {
    let first = true;
    vi.mocked(configApi.authBatchSave).mockImplementation((_configId, batch) => {
      const answer = vi.mocked(configApi.publicBatchSave)(CONFIG_ID, batch, 0);
      if (first) { first = false; moveChair(4); }
      return answer;
    });
    await expect(submitConfigurationForReview(CONFIG_ID)).resolves.toBe("submitted");
    expect(onScreen()).toBe("4.000,0.000");
    expect(server.submitted).toEqual([onScreen()]);
    // Saved again before its aisle check was worked out, so the check, read once, names saved pieces only.
    expect(vi.mocked(configApi.authBatchSave)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(configApi.getConfig)).toHaveBeenCalledTimes(1);
  });

  it("waits for a chair still in the hand to be put down, and sends it where it was put", async () => {
    const gesture = useEditorStore.getState().beginHistoryGesture();
    if (gesture === null) throw new Error("the chair could not be picked up");
    moveChair(6);
    const sending = submitConfigurationForReview(CONFIG_ID);
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    // Nothing is saved or sent in the middle of a move.
    expect(mocks.submitForReview).not.toHaveBeenCalled();
    moveChair(7);
    useEditorStore.getState().endHistoryGesture(gesture);
    await expect(sending).resolves.toBe("submitted");
    expect(server.submitted).toEqual(["7.000,0.000"]);
  });

  it("carries a chair moved while the aisle check was being saved", async () => {
    let first = true;
    vi.mocked(configApi.getConfig).mockImplementation(() => {
      if (first) { first = false; moveChair(4); }
      return Promise.resolve(layoutRead());
    });
    await expect(submitConfigurationForReview(CONFIG_ID)).resolves.toBe("submitted");
    expect(onScreen()).toBe("4.000,0.000");
    expect(server.submitted).toEqual([onScreen()]);
    expect(useEditorStore.getState().isDirty).toBe(false);
  });

  it("waits for a chair picked up while the aisle check was being saved, and sends it where it was put", async () => {
    const held: { gesture: symbol | null } = { gesture: null };
    vi.mocked(configApi.getConfig).mockImplementation(() => {
      held.gesture ??= useEditorStore.getState().beginHistoryGesture();
      return Promise.resolve(layoutRead());
    });
    const sending = submitConfigurationForReview(CONFIG_ID);
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    expect(mocks.submitForReview).not.toHaveBeenCalled();
    if (held.gesture === null) throw new Error("the chair was not picked up");
    moveChair(7);
    useEditorStore.getState().endHistoryGesture(held.gesture);
    await expect(sending).resolves.toBe("submitted");
    expect(server.submitted).toEqual(["7.000,0.000"]);
  });

  it("carries a chair moved while the plan's picture was drawn, and sends the picture drawn after it", async () => {
    useEditorStore.setState({ isPublicPreview: true, scene: new Scene(), space: ROOM });
    let pictures = 0;
    mocks.captureOrthographic.mockImplementation(() => {
      pictures += 1;
      if (pictures === 1) moveChair(4);
      return Promise.resolve(`data:image/jpeg;base64,plan-${String(pictures)}`);
    });
    await expect(submitConfigurationForReview(CONFIG_ID)).resolves.toBe("submitted");
    expect(server.submitted).toEqual(["4.000,0.000"]);
    expect(vi.mocked(configApi.updatePublicThumbnail)).toHaveBeenLastCalledWith(CONFIG_ID, "data:image/jpeg;base64,plan-2");
  });

  it("stops, and says so, when the layout changes every time it is checked, sending nothing", async () => {
    let x = 1;
    vi.mocked(configApi.getConfig).mockImplementation(() => {
      x += 1;
      moveChair(x);
      return Promise.resolve(layoutRead());
    });
    await expect(submitConfigurationForReview(CONFIG_ID)).rejects.toThrow(
      "The layout was changed while it was being sent, so it has not gone to the venue. Send it again when you have finished.",
    );
    expect(vi.mocked(configApi.getConfig)).toHaveBeenCalledTimes(SEND_ROUNDS_AT_MOST);
    expect(mocks.submitForReview).not.toHaveBeenCalled();
    // Nothing on screen is lost: the last move waits for the planner's own save.
    expect(onScreen()).toBe(`${decimal(x)},0.000`);
  });

  it("sends nothing when the floor is cleared while the aisle check is saved, and says why", async () => {
    let first = true;
    vi.mocked(configApi.getConfig).mockImplementation(() => {
      if (first) {
        first = false;
        const chair = useEditorStore.getState().objects[0];
        if (chair !== undefined) useEditorStore.getState().removeObject(chair.id);
      }
      return Promise.resolve(layoutRead());
    });
    await expect(submitConfigurationForReview(CONFIG_ID)).rejects.toThrow(LAYOUT_IS_EMPTY);
    expect(mocks.submitForReview).not.toHaveBeenCalled();
    // The empty floor is saved as the planner saves any change; it is only never sent.
    expect(server.pieces).toEqual([]);
  });
});

describe("a send that meets a newer layout saved elsewhere", () => {
  it("sends nothing, points to the choice between the two, and asks for no save the clash would only refuse again", async () => {
    vi.mocked(configApi.authBatchSave).mockRejectedValue(newerLayoutRefusal(1, 2));
    await expect(submitConfigurationForReview(CONFIG_ID)).rejects.toThrow(CHANGED_ELSEWHERE);
    expect(useEditorStore.getState().saveConflict).not.toBeNull();
    expect(useEditorStore.getState().saveError).not.toBeNull();
    // The choice put away, the clash still stands, and the words still point at it.
    useEditorStore.getState().putConflictAway();
    expect(useEditorStore.getState().saveConflict).not.toBeNull();
    await expect(submitConfigurationForReview(CONFIG_ID)).rejects.toThrow(CHANGED_ELSEWHERE);
    expect(vi.mocked(configApi.authBatchSave)).toHaveBeenCalledTimes(1);
    expect(mocks.submitForReview).not.toHaveBeenCalled();
  });

  it("sends nothing when a Save pressed while the aisle check is saved meets it, though nothing on screen has moved", async () => {
    let first = true;
    vi.mocked(configApi.getConfig).mockImplementation(async () => {
      if (first) {
        first = false;
        // The other tab has saved since this one did; the person presses Save, and that save is refused.
        vi.mocked(configApi.authBatchSave).mockRejectedValue(newerLayoutRefusal(2, 3));
        await expect(useEditorStore.getState().saveToServer(true)).resolves.toBe(false);
      }
      return layoutRead();
    });
    await expect(submitConfigurationForReview(CONFIG_ID)).rejects.toThrow(CHANGED_ELSEWHERE);
    expect([useEditorStore.getState().isDirty, useEditorStore.getState().isSaving]).toEqual([false, false]);
    expect(mocks.submitForReview).not.toHaveBeenCalled();
  });
});

describe("another device's save that lands between the aisle check and the send", () => {
  const CHANGED_UNSEEN = "This layout was changed elsewhere after this page last read it, so it was not sent. Show the newer version, look at it, then send it.";
  /** The API's submit, as it is: it takes the layout as it is stored, unless the sender names another revision. */
  const submits = (): void => {
    mocks.submitForReview.mockImplementation((_id: string, send: { readonly seenRevision?: number }) => {
      if (send.seenRevision !== undefined && send.seenRevision !== server.revision) return Promise.reject(newerLayoutRefusal(send.seenRevision, server.revision));
      server.submitted.push(heldBy(server));
      return Promise.resolve({ created: true, reviewStatus: "submitted", notificationPolicy: "team_requested" });
    });
  };
  /** The other device puts the chair somewhere else once this page has written its aisle check, or with nothing to write has read the layout. */
  const elsewhere = (then: () => void = () => undefined): void => {
    vi.mocked(configApi.getConfig).mockImplementation(() => {
      const read = layoutRead();
      server.revision += 1;
      then();
      return Promise.resolve(read);
    });
  };

  it("is not sent unseen: the send names the revision that is on screen, and the person is shown the newer one", async () => {
    submits();
    elsewhere();
    await expect(submitConfigurationForReview(CONFIG_ID)).rejects.toThrow(CHANGED_UNSEEN);
    expect(mocks.submitForReview).toHaveBeenCalledExactlyOnceWith(CONFIG_ID, { seenRevision: 2 });
    expect(server.submitted).toEqual([]);
    expect(useEditorStore.getState().saveConflict).toMatchObject({ expectedRevision: 2, currentRevision: 3 });
  });

  it("puts no choice where the page has the newer one by then, and asks for the send again", async () => {
    submits();
    elsewhere();
    const refuse = mocks.submitForReview.getMockImplementation();
    mocks.submitForReview.mockImplementation((id: string, send: unknown) => {
      // Two people at work on one plan: the other's save has reached this page while the send was out.
      useEditorStore.setState({ configRevision: server.revision });
      return refuse?.(id, send) as Promise<unknown>;
    });
    await expect(submitConfigurationForReview(CONFIG_ID)).rejects.toThrow("The layout was changed while it was being sent, so it has not gone to the venue. Send it again when you have finished.");
    expect(server.submitted).toEqual([]);
    expect(useEditorStore.getState().saveConflict).toBeNull();
  });

  it("keeps the choice about who is emailed beside the revision", async () => {
    submits();
    await expect(submitConfigurationForReview(CONFIG_ID, false)).resolves.toBe("submitted");
    expect(mocks.submitForReview).toHaveBeenCalledExactlyOnceWith(CONFIG_ID, { notifyTeam: false, seenRevision: 2 });
  });
});

describe("a send of a layout the venue already has, with a change here not yet saved", () => {
  it.each(["submitted", "under_review", "approved", "archived"])("says it has gone, is locked, and that the change is not saved, when it is %s", async (reviewStatus) => {
    vi.mocked(configApi.authBatchSave).mockRejectedValue(new ApiError(409,
      `Configuration is locked for editing in state '${reviewStatus}'. Withdraw the submission to edit, or request an admin override.`, "CONFIG_LOCKED", undefined,
      { code: "CONFIG_LOCKED", reviewStatus }));
    const refusal: unknown = await submitConfigurationForReview(CONFIG_ID).then(() => null, (reason: unknown) => reason);
    // It cannot save while the venue has it, so never "send it again once it has saved", nor that it has not gone.
    expect(moveRefusal(refusal, "submit"))
      .toBe("This layout has already gone to the venue and is locked, so it was not sent again. Your latest changes are not saved.");
    expect(useEditorStore.getState().isDirty).toBe(true);
    expect(onScreen()).toBe("1.000,0.000");
    expect(mocks.submitForReview).not.toHaveBeenCalled();
  });
});

describe("a send whose save lands but whose answer is lost", () => {
  it("sends nothing that time, and on the next press sends each piece once", async () => {
    let lost = true;
    vi.mocked(configApi.authBatchSave).mockImplementation(async (_configId, batch, expectedRevision) => {
      if (expectedRevision !== server.revision) throw newerLayoutRefusal(expectedRevision, server.revision);
      const answer = await vi.mocked(configApi.publicBatchSave)(CONFIG_ID, batch, expectedRevision);
      if (lost) {
        lost = false;
        // Stored, and then the connection drops as the answer comes back.
        throw new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
      }
      return answer;
    });
    vi.mocked(configApi.getConfig).mockImplementation(() => Promise.resolve({ ...layoutRead(), revision: server.revision, objects: [...server.pieces] }));
    await expect(submitConfigurationForReview(CONFIG_ID)).rejects.toThrow(NOT_SAVED_AS_DRAWN);
    expect(mocks.submitForReview).not.toHaveBeenCalled();
    expect(server.pieces).toHaveLength(1);
    // The next press: the save goes again under the same identity, the stored layout is known for this tab's own, and it goes.
    await expect(submitConfigurationForReview(CONFIG_ID)).resolves.toBe("submitted");
    expect(server.submitted).toEqual(["1.000,0.000"]);
    expect(onScreen()).toBe("1.000,0.000");
    expect(useEditorStore.getState().saveConflict).toBeNull();
  });
});
