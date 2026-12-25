import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { CANONICAL_ASSETS } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// E2E: Named guest seating rings (up to 12 seats per round table), local-only
// portraits, seat swapping, bulk filename matching, and Host & VIP Table Guide.
//
// Proves every Phase 1 guarantee in real Chromium:
//   - Zero network egress (no portrait bytes or guest names leave the browser)
//   - Normalized <= 40 KB WebP/JPEG portraits persisted in IndexedDB
//   - 12-seat round table ring (Initials & Names, Dark & Ivory, 12-seat cap)
//   - Inline seat stepper (capped at 12 for Round, up to 24 for Long/One-sided)
//   - One-click seat swapping between occupied seats + reload persistence
//   - Deterministic bulk filename matching (never guesses unmatched files)
//   - Private Host & VIP guide draws 12 portraits on screen and in print media,
//     each over its monogram; Covers holds zero names/images
//   - Delete removes the list from venviewer-guest-lists and every portrait of
//     the plan from venviewer-guest-photos
// ---------------------------------------------------------------------------

const PLAN_ID = "30000000-0000-4000-8000-000000000088";
const PLAN_READ = `/public/configurations/${PLAN_ID}`;
const LIST_ADDRESS = `/plan/${PLAN_ID}/guests?kit=on`;
const SHOTS_DIR = process.env["PORTRAIT_SHOTS_DIR"];

const GUESTS = [
  { name: "Daniel Lindsay", party: "Groom's family", file: "Daniel_Lindsay.png", bg: [46, 74, 62] as const, accent: [204, 152, 114] as const },
  { name: "Sarah Taylor", party: "Bride's family", file: "Sarah_Taylor.png", bg: [184, 146, 116] as const, accent: [74, 48, 38] as const },
  { name: "Mark Khan", party: "Top table", file: "Mark_Khan.png", bg: [70, 90, 108] as const, accent: [212, 174, 142] as const },
  { name: "Jane Reid", party: "Bride's family", file: "Jane_Reid.png", bg: [112, 96, 128] as const, accent: [224, 186, 158] as const },
  { name: "Alice Wallace", party: "Edinburgh", file: "Alice_Wallace.png", bg: [86, 110, 92] as const, accent: [216, 172, 140] as const },
  { name: "Ben Nisbet", party: "Edinburgh", file: "Ben_Nisbet.png", bg: [64, 72, 86] as const, accent: [198, 150, 118] as const },
  { name: "Eilidh Fraser", party: "Groom's family", file: "Eilidh_Fraser.png", bg: [132, 82, 72] as const, accent: [226, 188, 160] as const },
  { name: "Hannah Paterson", party: "Top table", file: "Hannah_Paterson.png", bg: [62, 104, 122] as const, accent: [218, 178, 148] as const },
  { name: "Callum Stewart", party: "Glasgow", file: "Callum_Stewart.png", bg: [78, 88, 66] as const, accent: [210, 164, 132] as const },
  { name: "Fiona Campbell", party: "Glasgow", file: "Fiona_Campbell.png", bg: [148, 108, 92] as const, accent: [232, 194, 168] as const },
  { name: "Gavin Ross", party: "Groom's family", file: "Gavin_Ross.png", bg: [54, 68, 92] as const, accent: [192, 146, 116] as const },
  { name: "Kirsty MacLeod", party: "Bride's family", file: "Kirsty_MacLeod.png", bg: [120, 88, 106] as const, accent: [222, 182, 154] as const },
] as const;

function assetId(slug: string): string {
  const asset = CANONICAL_ASSETS.find((candidate) => candidate.slug === slug);
  if (asset === undefined) throw new Error("A fixture slug is missing from the catalogue.");
  return asset.id;
}

const ROUND_TABLE = assetId("round-table-6ft");
const CHAIR = assetId("banquet-chair");

const PLAN = {
  id: PLAN_ID,
  venueId: "30000000-0000-4000-8000-000000000001",
  spaceId: "30000000-0000-4000-8000-000000000002",
  userId: null,
  name: "Grand Hall dinner",
  isPublicPreview: true,
  revision: 1,
  objects: [
    {
      id: "30000000-0000-4000-8000-000000001000",
      configurationId: PLAN_ID,
      assetDefinitionId: ROUND_TABLE,
      positionX: "0.000",
      positionY: "0",
      positionZ: "0.000",
      rotationX: "0",
      rotationY: "0",
      rotationZ: "0",
      scale: "1",
      sortOrder: 0,
      metadata: { groupId: "table-1" },
    },
    ...Array.from({ length: 12 }, (_, seat) => {
      const angle = (2 * Math.PI * seat) / 12;
      return {
        id: `30000000-0000-4000-8000-${String(1001 + seat).padStart(12, "0")}`,
        configurationId: PLAN_ID,
        assetDefinitionId: CHAIR,
        positionX: (1.3 * Math.cos(angle)).toFixed(3),
        positionY: "0",
        positionZ: (1.3 * Math.sin(angle)).toFixed(3),
        rotationX: "0",
        rotationY: "0",
        rotationZ: "0",
        scale: "1",
        sortOrder: seat + 1,
        metadata: { groupId: "table-1" },
      };
    }),
  ],
};

// Minimal valid RGB PNG encoder for synthetic portrait test images (head + shoulders silhouette).
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

function makePortraitPng(
  bg: readonly [number, number, number],
  skin: readonly [number, number, number],
): Buffer {
  const width = 96;
  const height = 128;
  const stride = 1 + width * 3;
  const raw = new Uint8Array(height * stride);
  const cx = width / 2;
  const headCy = height * 0.34;
  const headR = width * 0.22;
  const shoulderCy = height * 0.88;
  const shoulderRx = width * 0.42;
  const shoulderRy = height * 0.34;

  for (let y = 0; y < height; y += 1) {
    const row = y * stride;
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      const dx = x - cx;
      const inHead = dx * dx + (y - headCy) * (y - headCy) <= headR * headR;
      const inShoulders =
        (dx * dx) / (shoulderRx * shoulderRx) + ((y - shoulderCy) * (y - shoulderCy)) / (shoulderRy * shoulderRy) <= 1;
      const isHair = inHead && y < headCy - headR * 0.22;
      const px = row + 1 + x * 3;
      if (isHair) {
        raw[px] = 44;
        raw[px + 1] = 36;
        raw[px + 2] = 32;
      } else if (inHead) {
        raw[px] = skin[0];
        raw[px + 1] = skin[1];
        raw[px + 2] = skin[2];
      } else if (inShoulders) {
        raw[px] = Math.max(20, Math.round(bg[0] * 0.52));
        raw[px + 1] = Math.max(20, Math.round(bg[1] * 0.52));
        raw[px + 2] = Math.max(20, Math.round(bg[2] * 0.52));
      } else {
        raw[px] = bg[0];
        raw[px + 1] = bg[1];
        raw[px + 2] = bg[2];
      }
    }
  }

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunks = [
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", new Uint8Array(0)),
  ];
  return Buffer.concat(chunks);
}

async function keepToTheDevice(context: BrowserContext, app: string): Promise<string[]> {
  const offOrigin: string[] = [];
  context.on("request", (request) => {
    const url = request.url();
    if (/^https?:/u.test(url) && new URL(url).origin !== app) {
      offOrigin.push(`${request.method()} ${new URL(url).pathname}`);
    }
  });
  await context.route((url) => url.origin !== app, async (route) => {
    const request = route.request();
    if (request.method() === "GET" && new URL(request.url()).pathname === PLAN_READ) {
      await route.fulfill({ json: { data: PLAN } });
      return;
    }
    await route.abort();
  });
  return offOrigin;
}

async function photoRecordsInIdb(page: Page, planId: string): Promise<{ readonly count: number; readonly maxBytes: number; readonly types: readonly string[] }> {
  return page.evaluate(async (prefix) => {
    if (!(await indexedDB.databases()).some((known) => known.name === "venviewer-guest-photos")) {
      return { count: 0, maxBytes: 0, types: [] };
    }
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("venviewer-guest-photos");
      req.onsuccess = () => { resolve(req.result); };
      req.onerror = () => { reject(new Error("Could not open photo db")); };
    });
    try {
      if (!db.objectStoreNames.contains("photos")) return { count: 0, maxBytes: 0, types: [] };
      const rows = await new Promise<{ key: string; value: { bytes?: Uint8Array; contentType?: string } }[]>((resolve, reject) => {
        const tx = db.transaction("photos", "readonly").objectStore("photos");
        const found: { key: string; value: { bytes?: Uint8Array; contentType?: string } }[] = [];
        const cursorReq = tx.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor === null) {
            resolve(found);
            return;
          }
          const key = typeof cursor.key === "string" ? cursor.key : "";
          const stored = cursor.value as { value?: { bytes?: Uint8Array; contentType?: string } };
          if (key.startsWith(prefix) && stored.value !== undefined) {
            found.push({ key, value: stored.value });
          }
          cursor.continue();
        };
        cursorReq.onerror = () => { reject(new Error("Could not read photo store")); };
      });
      const types = [...new Set(rows.map((row) => row.value.contentType ?? ""))];
      const maxBytes = rows.reduce((max, row) => Math.max(max, row.value.bytes?.byteLength ?? 0), 0);
      return { count: rows.length, maxBytes, types };
    } finally {
      db.close();
    }
  }, `${planId}:`);
}

async function keptSeatOf(page: Page, planId: string, guestName: string): Promise<number | null> {
  return page.evaluate(async ({ key, name }) => {
    if (!(await indexedDB.databases()).some((known) => known.name === "venviewer-guest-lists")) return null;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("venviewer-guest-lists");
      req.onsuccess = () => { resolve(req.result); };
      req.onerror = () => { reject(new Error("Could not open list db")); };
    });
    try {
      if (!db.objectStoreNames.contains("lists")) return null;
      const row = await new Promise<unknown>((resolve, reject) => {
        const req = db.transaction("lists", "readonly").objectStore("lists").get(key);
        req.onsuccess = () => { resolve(req.result); };
        req.onerror = () => { reject(new Error("Could not read list")); };
      });
      if (typeof row !== "object" || row === null || !("value" in row)) return null;
      const list = (row as { value?: { guests?: readonly { name?: string; seat?: number | null }[] } }).value;
      const found = list?.guests?.find((guest) => guest.name === name);
      return found?.seat ?? null;
    } finally {
      db.close();
    }
  }, { key: planId, name: guestName });
}

/** Whether the device's list store still holds a list under this plan. */
async function listKept(page: Page, planId: string): Promise<boolean> {
  return page.evaluate(async (key) => {
    if (!(await indexedDB.databases()).some((known) => known.name === "venviewer-guest-lists")) return false;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("venviewer-guest-lists");
      req.onsuccess = () => { resolve(req.result); };
      req.onerror = () => { reject(new Error("Could not open list db")); };
    });
    try {
      if (!db.objectStoreNames.contains("lists")) return false;
      const row = await new Promise<unknown>((resolve, reject) => {
        const req = db.transaction("lists", "readonly").objectStore("lists").get(key);
        req.onsuccess = () => { resolve(req.result); };
        req.onerror = () => { reject(new Error("Could not read list")); };
      });
      return row !== undefined && row !== null;
    } finally {
      db.close();
    }
  }, planId);
}

async function saveShot(page: Page, name: string): Promise<void> {
  if (SHOTS_DIR === undefined || SHOTS_DIR === "") return;
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: join(SHOTS_DIR, name), fullPage: false });
}

test.describe("named guest seating rings and local portraits", () => {
  test.describe.configure({ timeout: 90_000 });

  test("bulk-matches 12 portraits on a 12-seat round table, enforces round cap, swaps seats, prints host guide, and erases cleanly with zero egress", async ({ page, context, baseURL }) => {
    if (baseURL === undefined) throw new Error("baseURL is required");
    const app = new URL(baseURL).origin;
    const offOrigin = await keepToTheDevice(context, app);

    await page.setViewportSize({ width: 1440, height: 960 });
    await page.goto(LIST_ADDRESS);

    // 1. Paste 12 guests with parties, take room's 12-seat round table, seat everyone.
    await page.getByRole("button", { name: "Paste a list", exact: true }).click();
    const tsv = ["Name\tParty", ...GUESTS.map((g) => `${g.name}\t${g.party}`)].join("\n");
    await page.getByLabel("Paste the names").fill(tsv);
    await page.getByRole("button", { name: "Add 12 guests", exact: true }).click();
    await page.getByRole("button", { name: /^Use the room's 1 tables?$/ }).click();
    await page.getByRole("button", { name: "Seat everyone", exact: true }).click();
    await expect(page.getByText("12 of 12 guests have a seat.", { exact: true })).toBeVisible();

    // 2. Bulk match 12 portrait PNG files (+ 1 unmatched file that must not be guessed).
    await page.getByRole("button", { name: "Match photos", exact: true }).click();
    const bulkFiles = [
      ...GUESTS.map((g) => ({
        name: g.file,
        mimeType: "image/png",
        buffer: makePortraitPng(g.bg, g.accent),
      })),
      {
        name: "mystery-stranger.png",
        mimeType: "image/png",
        buffer: makePortraitPng([90, 90, 90], [200, 170, 150]),
      },
    ];
    await page.getByLabel("Choose guest portrait files").setInputFiles(bulkFiles);
    await expect(page.getByText("12 portraits matched by guest name.", { exact: true })).toBeVisible();
    await expect(page.getByText(/1 file had no match; none of those will be guessed/)).toBeVisible();
    await page.getByRole("button", { name: "Attach 12 photos", exact: true }).click();
    await expect(page.getByText("12 portraits were attached.", { exact: true })).toBeVisible();

    // 3. Open Table 1 and verify the 12-seat interactive Seating & Capacity round ring.
    await page.getByRole("button", { name: "Table 1", exact: true }).click();
    const ring = page.getByTestId("table-ring");
    await expect(ring).toBeVisible();
    await expect(ring.getByText("Seating & Capacity", { exact: true })).toBeVisible();
    await expect(ring.getByText("12 / 12", { exact: true })).toBeVisible();
    await expect(ring.getByRole("button", { name: "More seats", exact: true })).toBeDisabled();
    await expect(ring.getByText("D. L.", { exact: true })).toBeVisible();
    await expect(ring.getByText("S. T.", { exact: true })).toBeVisible();
    await expect(ring.getByText("K. M.", { exact: true })).toBeVisible();

    const ringImgs = ring.locator(".gl-ring-seat img");
    await expect(ringImgs).toHaveCount(12);
    const srcs = await ringImgs.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("src") ?? ""));
    expect(srcs.every((src) => src.startsWith("blob:"))).toBe(true);

    // Capture 12-seat dark evening lacquer round card (Initials).
    await ring.scrollIntoViewIfNeeded();
    await saveShot(page, "01-round-12-dark-initials.png");

    // 4. Verify normalized portraits stored locally in IndexedDB <= 40 KB.
    const stored = await photoRecordsInIdb(page, PLAN_ID);
    expect(stored.count).toBe(12);
    expect(stored.maxBytes).toBeGreaterThan(0);
    expect(stored.maxBytes).toBeLessThanOrEqual(40_960);
    expect(stored.types.every((t) => t === "image/webp" || t === "image/jpeg")).toBe(true);

    // 5. Inspect Sarah Taylor, check 12-seat Names mode, Ivory card, Long (12 -> 14 -> Round clamps to 12), One-sided.
    const sarahBtn = ring.getByRole("button", { name: /Sarah Taylor/ });
    const sarahBeforeLabel = (await sarahBtn.getAttribute("aria-label")) ?? "";
    const danielBeforeLabel = (await ring.getByRole("button", { name: /Daniel Lindsay/ }).getAttribute("aria-label")) ?? "";
    const sarahSeatBefore = /^Seat (\d+):/.exec(sarahBeforeLabel)?.[1];
    const danielSeatBefore = /^Seat (\d+):/.exec(danielBeforeLabel)?.[1];
    expect(sarahSeatBefore).toBeDefined();
    expect(danielSeatBefore).toBeDefined();
    expect(sarahSeatBefore).not.toBe(danielSeatBefore);

    await sarahBtn.click();
    await expect(ring.getByText(`Seat ${sarahSeatBefore ?? ""} of 12`, { exact: true })).toBeVisible();
    await ring.getByRole("button", { name: "Names", exact: true }).click();
    await expect(ring.getByText("Sarah T.", { exact: true })).toBeVisible();
    await saveShot(page, "02-round-12-dark-names.png");

    await ring.getByRole("button", { name: "Ivory card", exact: true }).click();
    await saveShot(page, "03-round-12-ivory-inspector.png");

    await ring.getByRole("button", { name: "Dark card", exact: true }).click();
    await ring.getByRole("button", { name: "Long", exact: true }).click();
    await expect(ring.getByText("12 / 24", { exact: true })).toBeVisible();
    await ring.getByRole("button", { name: "More seats", exact: true }).click();
    await expect(ring.getByText("13 / 24", { exact: true })).toBeVisible();
    await ring.getByRole("button", { name: "Round", exact: true }).click();
    await expect(ring.getByText("12 / 12", { exact: true })).toBeVisible();
    await ring.getByRole("button", { name: "Initials", exact: true }).click();

    // One-click swap: Sarah Taylor <-> Daniel Lindsay.
    await ring.getByRole("button", { name: "Move or swap", exact: true }).click();
    await ring.getByRole("button", { name: new RegExp(`^Seat ${danielSeatBefore ?? ""}: Daniel Lindsay — swap seats$`) }).click();
    await expect(ring.getByRole("button", { name: new RegExp(`^Seat ${danielSeatBefore ?? ""}: Sarah Taylor`) })).toBeVisible();
    await expect(ring.getByRole("button", { name: new RegExp(`^Seat ${sarahSeatBefore ?? ""}: Daniel Lindsay`) })).toBeVisible();

    // 6. Wait for autosave to commit the swap to IndexedDB, then reload and confirm persistence.
    await expect.poll(() => keptSeatOf(page, PLAN_ID, "Sarah Taylor")).toBe(Number(danielSeatBefore));
    await page.reload();
    await expect(page.getByText("12 of 12 guests have a seat.", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Table 1", exact: true }).click();
    await expect(page.getByTestId("table-ring").locator(".gl-ring-seat img")).toHaveCount(12);
    await expect(page.getByTestId("table-ring").getByRole("button", { name: new RegExp(`^Seat ${danielSeatBefore ?? ""}: Sarah Taylor`) })).toBeVisible();

    // 7. Open private Host & VIP guide and confirm 12 portraits render; Covers holds zero names/images.
    await page.getByRole("link", { name: "Host & VIP guide", exact: true }).click();
    const hostSheet = page.getByTestId("guest-paper-sheet");
    await expect(hostSheet).toHaveAttribute("data-sheet", "host-guide");
    await expect(hostSheet.getByText(/Private · Host & front-of-house only/)).toBeVisible();
    await expect(hostSheet.locator(".gp-ring__img")).toHaveCount(12);
    await saveShot(page, "04-host-vip-guide-12-seats.png");

    // The guide as it prints: every portrait drawn, decoded, over its guest's monogram.
    await page.emulateMedia({ media: "print" });
    await expect(hostSheet.locator(".gp-ring").first()).toBeVisible();
    await expect(hostSheet.locator(".gp-ring__img")).toHaveCount(12);
    for (const portrait of await hostSheet.locator(".gp-ring__img").all()) {
      await expect(portrait).toBeVisible();
      await expect.poll(() => portrait.evaluate((img) => img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0)).toBe(true);
    }
    await expect(hostSheet.locator(".gp-ring__seat .gp-ring__monogram")).toHaveCount(12);
    await page.emulateMedia({ media: "screen" });

    await page.getByRole("navigation", { name: "Sheets" }).getByRole("link", { name: "Covers for the caterer", exact: true }).click();
    const coversSheet = page.getByTestId("guest-paper-sheet");
    await expect(coversSheet).toHaveAttribute("data-sheet", "covers");
    await expect(coversSheet.locator("img")).toHaveCount(0);
    await expect(coversSheet).not.toContainText("Sarah Taylor");

    // 8. Return to list and delete everything; verify both lists & photos DBs are wiped.
    await page.getByRole("link", { name: "Back to the list", exact: true }).click();
    await page.getByRole("button", { name: "Delete the list from this device", exact: true }).click();
    // By the keys: for half a second after the question is put, the red button takes no press of a pointer, and this comes sooner.
    await page.getByRole("button", { name: "Delete 12 names for good", exact: true }).press("Enter");
    await expect(page.getByText("There are no guests on this list yet.", { exact: true })).toBeVisible();
    await expect.poll(() => photoRecordsInIdb(page, PLAN_ID)).toEqual({ count: 0, maxBytes: 0, types: [] });
    await expect.poll(() => listKept(page, PLAN_ID)).toBe(false);

    // 9. Zero egress check: only the plan reads ever left the app's own origin.
    expect(offOrigin.every((entry) => entry === `GET ${PLAN_READ}`)).toBe(true);
  });
});
