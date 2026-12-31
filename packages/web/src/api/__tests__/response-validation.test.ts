import { describe, it, expect, beforeEach, vi } from "vitest";

// ---------------------------------------------------------------------------
// Response-validation tests for the migrated API client modules.
//
// api-client.test.ts already pins the generic validation MECHANISM in
// client.ts. These tests pin that each module's response schema is (a) wired
// into the right call and (b) faithful to the live server shape: a correctly
// shaped payload parses, and a drifted payload (wrong type / missing field)
// throws ApiError(RESPONSE_VALIDATION_ERROR) instead of reaching components.
// ---------------------------------------------------------------------------

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

// Import AFTER stubbing fetch so the modules bind to the mock.
const { ApiError } = await import("../client.js");
const { _resetTokenGetterForTests } = await import("../auth-bridge.js");
const loadouts = await import("../loadouts.js");
const enquiries = await import("../enquiries.js");
const pricing = await import("../pricing.js");
const spaces = await import("../spaces.js");
const uploads = await import("../uploads.js");
const configurations = await import("../configurations.js");
const { parseRevisionConflict } = await import("../configuration-conflict.js");
const proposals = await import("../proposals.js");

function jsonResponse(data: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(data),
    headers: new Headers(),
  } as Response;
}

beforeEach(() => {
  fetchMock.mockReset();
  _resetTokenGetterForTests();
});

async function expectValidationError(promise: Promise<unknown>): Promise<void> {
  await expect(promise).rejects.toThrow(ApiError);
  try {
    await promise;
  } catch (err) {
    expect((err as InstanceType<typeof ApiError>).code).toBe("RESPONSE_VALIDATION_ERROR");
  }
}

describe("loadouts response validation", () => {
  const validDetail = {
    id: "l1", spaceId: "s1", venueId: "v1", name: "Gala", description: null,
    createdAt: "2026-06-06T10:00:00.000Z", updatedAt: "2026-06-06T10:00:00.000Z",
    photos: [{ id: "p1", fileId: "f1", caption: null, sortOrder: 0, fileKey: "k", filename: "a.jpg", contentType: "image/jpeg", readUrl: null }],
  };

  it("parses a valid loadout detail", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: validDetail }));
    const result = await loadouts.getLoadout("v1", "s1", "l1");
    expect(result.photos[0]?.filename).toBe("a.jpg");
  });

  it("parses a photo with no readUrl key as readUrl null (web deployed ahead of the API)", async () => {
    const { readUrl: _omitted, ...photoWithoutReadUrl } = validDetail.photos[0] as Record<string, unknown>;
    fetchMock.mockResolvedValue(jsonResponse({ data: { ...validDetail, photos: [photoWithoutReadUrl] } }));
    const result = await loadouts.getLoadout("v1", "s1", "l1");
    expect(result.photos[0]?.readUrl).toBeNull();
  });

  it("rejects a photo whose readUrl is present but not a URL", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { ...validDetail, photos: [{ ...validDetail.photos[0], readUrl: "not a url" }] } }));
    await expectValidationError(loadouts.getLoadout("v1", "s1", "l1"));
  });

  it("rejects a loadout list whose photoCount drifted to a string", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: [
      { id: "l1", name: "Gala", description: null, createdAt: "x", photoCount: "3", coverFileKey: null },
    ] }));
    await expectValidationError(loadouts.listLoadouts("v1", "s1"));
  });
});

describe("enquiries response validation", () => {
  const validEnquiry = {
    id: "e1", venueId: "v1", spaceId: "s1", configurationId: null, userId: null,
    guestEmail: null, guestPhone: null, guestName: null, state: "new", name: "A",
    email: "a@b.com", preferredDate: null, eventType: null, estimatedGuests: null,
    message: null, createdAt: "2026-06-06T10:00:00.000Z", updatedAt: "2026-06-06T10:00:00.000Z",
  };

  it("parses a valid enquiry list", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: [validEnquiry] }));
    const result = await enquiries.listEnquiries();
    expect(result[0]?.email).toBe("a@b.com");
  });

  it("rejects an enquiry missing the required email field", async () => {
    const { email: _omit, ...broken } = validEnquiry;
    fetchMock.mockResolvedValue(jsonResponse({ data: [broken] }));
    await expectValidationError(enquiries.listEnquiries());
  });

  it("returns a page with its total and the order the server confirmed", async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      data: [validEnquiry], meta: { total: 57, limit: 25, offset: 15, order: "created_desc" },
    }));
    const page = await enquiries.listEnquiryPage({ status: "submitted", order: "created_desc", limit: 25, offset: 15 });

    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/enquiries\?status=submitted&order=created_desc&limit=25&offset=15$/u);
    expect(page).toEqual({ rows: [validEnquiry], total: 57, limit: 25, offset: 15, order: "created_desc" });
  });

  it("confirms no order from an API that predates the parameter", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: [validEnquiry], meta: { total: 57, limit: 20, offset: 0 } }));
    const page = await enquiries.listEnquiryPage({ order: "created_desc", limit: 20, offset: 0 });
    expect(page.order).toBeNull();
    expect(page.total).toBe(57);
  });

  it("rejects a page without its paging metadata instead of guessing a total", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: [validEnquiry] }));
    await expectValidationError(enquiries.listEnquiryPage({ limit: 20, offset: 0 }));
  });

  it("rejects a page whose total drifted to a string", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: [], meta: { total: "57", limit: 20, offset: 0 } }));
    await expectValidationError(enquiries.listEnquiryPage({ limit: 20, offset: 0 }));
  });
});

describe("pricing response validation", () => {
  const validRule = {
    id: "r1", venueId: "v1", spaceId: null, name: "Hire", type: "flat_rate",
    amount: "1200.00", currency: "GBP", minHours: null, minGuests: null,
    isActive: true, validFrom: null, validTo: null,
  };

  it("parses a valid pricing rule (amount as string)", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: [validRule] }));
    const result = await pricing.listPricingRules("v1");
    expect(result[0]?.amount).toBe("1200.00");
  });

  it("rejects a pricing rule whose amount drifted to a number", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: [{ ...validRule, amount: 1200 }] }));
    await expectValidationError(pricing.listPricingRules("v1"));
  });
});

describe("spaces response validation", () => {
  const validSpace = {
    id: "s1", venueId: "v1", name: "Grand Hall", slug: "grand-hall",
    widthM: "21", lengthM: "10.5", heightM: "7",
    floorPlanOutline: [{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10.5 }],
  };
  const validVenue = {
    id: "v1", name: "Trades Hall", slug: "trades-hall", address: "85 Glassford St",
    logoUrl: null, brandColour: null,
  };

  it("parses a valid venue detail with nested spaces", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { ...validVenue, spaces: [validSpace] } }));
    const result = await spaces.getVenue("v1");
    expect(result.spaces[0]?.slug).toBe("grand-hall");
  });

  it("rejects a space whose floorPlanOutline point is malformed", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: [{ ...validSpace, floorPlanOutline: [{ x: 0 }] }] }));
    await expectValidationError(spaces.listSpaces("v1"));
  });
});

describe("uploads response validation", () => {
  const validPresign = {
    uploadUrl: "https://r2/put", fileKey: "k", publicUrl: null, readUrl: null,
    fileId: "f1", visibility: "private",
  };

  it("parses a valid presign response", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: validPresign }));
    const result = await uploads.getPresignedUrl("a.jpg", "image/jpeg", 100, "loadout", "l1");
    expect(result.fileId).toBe("f1");
  });

  it("rejects a presign response with an invalid visibility value", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { ...validPresign, visibility: "secret" } }));
    await expectValidationError(uploads.getPresignedUrl("a.jpg", "image/jpeg", 100, "loadout", "l1"));
  });
});

describe("configurations response validation", () => {
  const validPlacedObject = {
    id: "o1",
    configurationId: "c1",
    assetDefinitionId: "a1",
    positionX: "0",
    positionY: "0",
    positionZ: "0",
    rotationX: "0",
    rotationY: "0",
    rotationZ: "0",
    scale: "1",
    sortOrder: 0,
    metadata: null,
  };

  const validConfiguration = {
    id: "c1",
    spaceId: "s1",
    venueId: "v1",
    userId: null,
    name: "Layout",
    isPublicPreview: true,
    revision: 1,
    objects: [validPlacedObject],
  };

  it("parses a valid public configuration with a revision token", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: validConfiguration }));
    const result = await configurations.getPublicConfig("c1");
    expect(result.revision).toBe(1);
  });

  it("preserves the server save timestamp and rejects malformed dates", async () => {
    const updatedAt = "2026-09-04T10:30:00.000Z";
    fetchMock.mockResolvedValue(jsonResponse({ data: { ...validConfiguration, updatedAt } }));
    expect(await configurations.getPublicConfig("c1")).toHaveProperty("updatedAt", updatedAt);
    fetchMock.mockResolvedValue(jsonResponse({ data: { ...validConfiguration, updatedAt: "not a date" } }));
    await expectValidationError(configurations.getPublicConfig("c1"));
  });

  it("rejects a configuration whose revision token is missing", async () => {
    const { revision: _omit, ...broken } = validConfiguration;
    fetchMock.mockResolvedValue(jsonResponse({ data: broken }));
    await expectValidationError(configurations.getPublicConfig("c1"));
  });

  it("parses a valid batch-save envelope with objects and a new revision", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { objects: [validPlacedObject], revision: 2 } }));
    const result = await configurations.publicBatchSave("c1", [], 1);
    expect(result.revision).toBe(2);
    expect(result.objects[0]?.id).toBe("o1");
  });

  it("rejects legacy bare-array batch-save responses", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: [validPlacedObject] }));
    await expectValidationError(configurations.publicBatchSave("c1", [], 1));
  });

  it("parses typed revision conflicts from ApiError details", () => {
    const err = new ApiError(
      409,
      "Layout changed on the server. Reload before saving again.",
      "REVISION_CONFLICT",
      { expectedRevision: 1, currentRevision: 2 },
    );

    // An older server sends neither who nor when: still a conflict, both unknown.
    expect(parseRevisionConflict(err)).toEqual({
      expectedRevision: 1,
      currentRevision: 2,
      message: "Layout changed on the server. Reload before saving again.",
      changedBy: null,
      changedAt: null,
    });
  });

  it("reads who made the newer revision and when", () => {
    const err = new ApiError(409, "Layout changed on the server. Reload before saving again.", "REVISION_CONFLICT", {
      expectedRevision: 4,
      currentRevision: 5,
      changedBy: { userId: "u-elaine", name: "  Elaine  " },
      changedAt: "2026-10-20T21:58:00.000Z",
    });

    const conflict = parseRevisionConflict(err);
    expect(conflict?.changedBy).toEqual({ userId: "u-elaine", name: "Elaine" });
    expect(conflict?.changedAt?.toISOString()).toBe("2026-10-20T21:58:00.000Z");
  });

  it("keeps the conflict when who or when is missing or malformed", () => {
    const cases: readonly [unknown, unknown][] = [
      [null, null],
      [{ userId: null, name: null }, "not a date"],
      [{ userId: 42, name: "" }, 1_700_000_000_000],
      ["Elaine", { at: "21:58" }],
    ];
    for (const [changedBy, changedAt] of cases) {
      const conflict = parseRevisionConflict(new ApiError(409, "changed", "REVISION_CONFLICT", {
        expectedRevision: 1, currentRevision: 2, changedBy, changedAt,
      }));
      expect(conflict).toMatchObject({ expectedRevision: 1, currentRevision: 2, changedBy: null, changedAt: null });
    }
    // A guest's revision (no account) as the public route reports it: when, never who.
    expect(parseRevisionConflict(new ApiError(409, "changed", "REVISION_CONFLICT", {
      expectedRevision: 1, currentRevision: 2, changedBy: null, changedAt: "2026-10-20T21:58:00+01:00",
    }))?.changedAt?.toISOString()).toBe("2026-10-20T20:58:00.000Z");
  });

  it("is not a revision conflict without the revisions themselves", () => {
    expect(parseRevisionConflict(new ApiError(409, "changed", "REVISION_CONFLICT", {
      changedBy: { userId: "u-elaine", name: "Elaine" }, changedAt: "2026-10-20T21:58:00.000Z",
    }))).toBeNull();
    expect(parseRevisionConflict(new ApiError(409, "locked", "CONFIG_LOCKED"))).toBeNull();
  });

  it("reads a layout's review status and survives one it does not know", async () => {
    const row = { id: "c1", spaceId: "s1", venueId: "v1", userId: "u1", name: "Gala", isPublicPreview: false, revision: 3 };
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { ...row, reviewStatus: "submitted" } }));
    expect((await configurations.getConfig("c1")).reviewStatus).toBe("submitted");
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { ...row, reviewStatus: "on_hold_for_a_future_state" } }));
    const unknown = await configurations.getConfig("c1");
    expect(unknown.reviewStatus).toBeUndefined();
    expect(unknown.revision).toBe(3);
  });

  it("reads whether a layout is one of the venue's samples, and never fails a load over it", async () => {
    const row = { id: "c1", spaceId: "s1", venueId: "v1", userId: "u1", name: "Gala", isPublicPreview: false, revision: 3 };
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { ...row, isTemplate: true } }));
    expect((await configurations.getConfig("c1")).isTemplate).toBe(true);
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { ...row, isTemplate: "yes" } }));
    const odd = await configurations.getConfig("c1");
    expect(odd.isTemplate).toBeUndefined();
    expect(odd.revision).toBe(3);
  });
});

describe("proposals: a move and a new link answer with the desk row", () => {
  const row = {
    id: "p1", venueId: "v1", opportunityId: null, enquiryId: null, configurationId: null, title: "Autumn gala", status: "withdrawn",
    currentVersion: 3, shareCode: null, sentAt: "2026-10-01T09:00:00.000Z", createdBy: "u1", createdAt: "2026-09-20T09:00:00.000Z",
    updatedAt: "2026-10-02T09:00:00.000Z", deletedAt: null, dealTitle: null, clientName: "Elaine Crawford", eventDate: null,
    guestCount: null, eventType: null, latestTotalMinor: 1_000_000, latestCurrency: "GBP", linkOpenedAt: null, sentVersion: 2,
    lastSentAt: "2026-10-01T09:00:00.000Z", hasLink: true, linkOpen: false,
  };

  it("keeps what a move changes: the link closed, and the figure the client was sent", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: row }));
    await expect(proposals.transitionProposal("p1", "withdrawn")).resolves
      .toMatchObject({ status: "withdrawn", linkOpen: false, latestTotalMinor: 1_000_000, sentVersion: 2 });
  });

  // Without the status a late withdrawal is held to nothing, and ends an acceptance the page never showed.
  it("sends the status a move was pressed on, and the version an answer is about", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse({ data: row })));
    const sent = (): unknown => JSON.parse((fetchMock.mock.lastCall as [string, RequestInit])[1].body as string);
    await proposals.transitionProposal("p1", "withdrawn", { expectedStatus: "sent" });
    expect(sent()).toEqual({ status: "withdrawn", note: null, expectedStatus: "sent" });
    await proposals.transitionProposal("p1", "accepted", { note: "By phone", version: 2 });
    expect(sent()).toEqual({ status: "accepted", note: "By phone", version: 2 });
  });

  it("writes an acceptance down by a step of its own, with who, how, the day and the version", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { ...row, status: "accepted" } }));
    const acceptance = { version: 2, clientRecordId: null, acceptedBy: "Elaine Crawford", how: "phone", acceptedOn: "2026-10-02", note: null } as const;
    await expect(proposals.recordProposalAcceptance("p1", acceptance)).resolves.toMatchObject({ status: "accepted" });
    const [url, init] = fetchMock.mock.lastCall as [string, RequestInit];
    expect(url).toMatch(/\/proposals\/p1\/acceptance$/u);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual(acceptance);
  });

  it("reads how a recorded acceptance was given, and a history from before it was kept", async () => {
    const move = { id: "h1", proposalId: "p1", fromStatus: "sent", toStatus: "accepted", changedBy: "u1", note: null, createdAt: "2026-10-02T09:00:00.000Z" };
    fetchMock.mockResolvedValue(jsonResponse({ data: [move, { ...move, id: "h2", acceptedHow: "phone", acceptedOn: "2026-10-02" }, { ...move, id: "h3", acceptedHow: null, acceptedOn: null }] }));
    const read = await proposals.getProposalHistory("p1");
    expect(read.map((entry) => [entry.acceptedHow, entry.acceptedOn])).toEqual([[undefined, undefined], ["phone", "2026-10-02"], [null, null]]);
  });

  it("keeps what a send establishes on the proposal a new link answers with", async () => {
    const sent = { ...row, status: "sent", sentVersion: 3, linkOpen: true, lastSentAt: "2026-10-02T09:00:00.000Z" };
    fetchMock.mockResolvedValue(jsonResponse({ data: { token: "t", shareUrl: "/proposal-share/t", tokenPrefix: "t", proposal: sent } }, 201));
    await expect(proposals.createProposalShareToken("p1", 3)).resolves.toMatchObject({
      proposal: { status: "sent", sentVersion: 3, linkOpen: true, hasLink: true, lastSentAt: "2026-10-02T09:00:00.000Z", linkOpenedAt: null },
    });
  });
});
