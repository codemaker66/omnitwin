import { describe, expect, it } from "vitest";
import { VenueSkySchema } from "@omnitwin/types";
import {
  COLLECTIONS_UNMATCHED_RETRY_MS,
  FORECAST_FAILURE_BACKOFF_MS,
  FORECAST_REFRESH_MS,
  MET_OFFICE_ATTRIBUTION,
  SkyUnavailableError,
  createVenueSkyService,
  presetHintFromCloud,
  type SkyLogger,
  type VenueForSky,
} from "../services/sky/sky-service.js";
import type { SkyNormalsFile } from "../services/sky/normals.js";
import {
  V1_COLLECTION_IDS,
  V2_COLLECTION_IDS,
  collectionsBody,
  forecastTimes,
  instancesBody,
  listingWithoutPercentilesBody,
  percentilesBody,
  probabilitiesBody,
  routedFetch,
} from "./fixtures/met-office-bpf-v2.js";

// ---------------------------------------------------------------------------
// Which source answers an instant, the forecast cache and the bodies
// (T-647). Upstream bodies are documented-structure fixtures with synthetic
// numbers; the normals file below is synthetic too (no HadUK-Grid file is
// committed), shaped by the normals schema.
// ---------------------------------------------------------------------------

const KEY = "test-key-not-a-real-key";
const HOUR = 3_600_000;
/** The percentile axis of a median-only percentile body. */
const MEDIAN = { name: "percentile", values: [50], at: 0 } as const;
const ISSUED = Date.parse("2026-10-08T09:00:00Z");
const VENUE: VenueForSky = { id: "8f6c2b1e-4d3a-4b5c-9e7f-0a1b2c3d4e5f", latitude: 55.8593, longitude: -4.2491, timezone: "Europe/London" };

const SYNTHETIC_NORMALS: SkyNormalsFile = {
  schemaVersion: 1,
  dataset: {
    name: "HadUK-Grid",
    version: "synthetic-test",
    period: "1991-2020",
    resolutionKm: 1,
    licence: "Open Government Licence v3.0",
    citation: "Synthetic test citation.",
    catalogueUrl: "https://example.invalid/catalogue",
    doi: "10.0000/synthetic",
  },
  generatedAt: "2026-10-08T00:00:00Z",
  generator: { name: "synthetic", version: "0" },
  inputs: [{ variable: "sun", url: "https://example.invalid/sun.nc", sha256: "0".repeat(64), bytes: 1, units: "hour", standardName: null, longName: null, cellMethods: null }],
  cell: { latitude: 55.8590, longitude: -4.2490, eastingM: 0, northingM: 0, gridIndex: { x: 0, y: 0 }, site: { latitude: 55.8593, longitude: -4.2491 }, siteDistanceM: 0 },
  months: Array.from({ length: 12 }, (_, index) => ({
    month: index + 1,
    rainDaysAtLeast1mm: 15,
    snowLyingDays: index < 2 ? 2 : 0,
    sunshineHours: 100,
    meanTemperatureC: 8,
    meanWindSpeedMs: null,
  })),
};

class RecordingLogger implements SkyLogger {
  readonly entries: { level: string; details: Record<string, unknown>; message: string }[] = [];
  warn(details: Record<string, unknown>, message: string): void {
    this.entries.push({ level: "warn", details, message });
  }
  info(details: Record<string, unknown>, message: string): void {
    this.entries.push({ level: "info", details, message });
  }
}

interface Harness {
  readonly service: ReturnType<typeof createVenueSkyService>;
  readonly calls: { url: string }[];
  readonly logger: RecordingLogger;
  readonly clock: { now: number };
}

function harness(options: {
  apiKey?: string | undefined;
  normals?: readonly SkyNormalsFile[];
  status?: (url: URL) => number;
  collections?: unknown;
  percentiles?: unknown;
  probabilities?: unknown;
  /** The run's steps (defaults to hourly to T+119 h, then three-hourly to T+185 h). */
  times?: readonly number[];
  dailyCallCap?: number;
  now?: number;
} = {}): Harness {
  const times = options.times ?? forecastTimes(ISSUED, 120, 22);
  const clock = { now: options.now ?? ISSUED + 30 * 60_000 };
  const { fetch, calls } = routedFetch((url) => {
    const status = options.status?.(url) ?? 200;
    if (status !== 200) return { status, body: { message: "no" } };
    if (url.pathname.endsWith("/collections")) return { status, body: options.collections ?? collectionsBody() };
    if (url.pathname.endsWith("/instances")) return { status, body: instancesBody(["2026-10-08T08:00:00Z", "2026-10-08T09:00:00Z"]) };
    if (url.pathname.includes("percentiles")) return { status, body: options.percentiles ?? percentilesBody(times) };
    return { status, body: options.probabilities ?? probabilitiesBody(times) };
  });
  const logger = new RecordingLogger();
  const service = createVenueSkyService({
    apiKey: "apiKey" in options ? options.apiKey : KEY,
    normals: options.normals ?? [SYNTHETIC_NORMALS],
    logger,
    fetchImpl: fetch,
    now: () => clock.now,
    ...(options.dailyCallCap === undefined ? {} : { dailyCallCap: options.dailyCallCap }),
  });
  return { service, calls, logger, clock };
}

describe("horizon selection", () => {
  it("serves the forecast for now", async () => {
    const { service } = harness();
    const answer = await service.skyFor(VENUE, ISSUED + HOUR);
    expect(answer.body.kind).toBe("forecast");
    expect(answer.body.degraded).toBeNull();
    expect(answer.body.validFrom).toBe("2026-10-08T09:30:00.000Z");
    expect(answer.body.validTo).toBe("2026-10-08T10:30:00.000Z");
  });

  it("serves a three-hourly step on day six", async () => {
    const { service } = harness();
    const answer = await service.skyFor(VENUE, ISSUED + 140 * HOUR);
    expect(answer.body.kind).toBe("forecast");
    expect(Date.parse(answer.body.validTo) - Date.parse(answer.body.validFrom)).toBe(3 * HOUR);
  });

  it("reads the forecast once to learn how far it reaches, then answers later dates without asking again", async () => {
    const { service, calls } = harness();
    const far = await service.skyFor(VENUE, ISSUED + 30 * 24 * HOUR);
    expect(far.body.kind).toBe("normals");
    expect(far.body.degraded).toEqual({ reason: "beyond_forecast_horizon" });
    expect(calls).toHaveLength(5);
    expect((await service.skyFor(VENUE, ISSUED + 40 * 24 * HOUR)).body.degraded).toEqual({ reason: "beyond_forecast_horizon" });
    expect(calls).toHaveLength(5);
  });

  it("serves the last core step itself, and normals a moment after it", async () => {
    const { service } = harness();
    const last = ISSUED + 185 * HOUR;
    const atLast = await service.skyFor(VENUE, last);
    expect(atLast.body.kind).toBe("forecast");
    expect(atLast.body.validTo).toBe(new Date(last).toISOString());
    expect((await service.skyFor(VENUE, last + 1)).body.degraded).toEqual({ reason: "beyond_forecast_horizon" });
  });

  it("serves a forecast as far as the core series reach, past the old 192 h limit", async () => {
    const { service } = harness({ times: forecastTimes(ISSUED, 120, 75) }); // to T+344 h, about 14.3 days
    expect((await service.skyFor(VENUE, ISSUED + 300 * HOUR)).body.kind).toBe("forecast");
    expect((await service.skyFor(VENUE, ISSUED + 344 * HOUR)).body.kind).toBe("forecast");
    expect((await service.skyFor(VENUE, ISSUED + 344 * HOUR + 1)).body.degraded).toEqual({ reason: "beyond_forecast_horizon" });
  });

  it("ends the forecast where the shortest core series ends", async () => {
    const times = forecastTimes(ISSUED, 120, 22);
    const toT99 = times.slice(0, 100);
    const { service } = harness({
      percentiles: percentilesBody(times, { windSpeed10m: { unit: "m/s", values: toT99.map(() => 4.5), times: toT99, extraAxis: MEDIAN } }),
    });
    expect((await service.skyFor(VENUE, ISSUED + 99 * HOUR)).body.windMs).toBe(4.5);
    expect((await service.skyFor(VENUE, ISSUED + 99 * HOUR + 1)).body.degraded).toEqual({ reason: "beyond_forecast_horizon" });
  });

  it("returns each other field as null past its own last step, never extrapolating", async () => {
    const times = forecastTimes(ISSUED, 120, 22);
    const toT47 = times.slice(0, 48);
    const toT71 = times.slice(0, 72);
    const { service } = harness({
      percentiles: percentilesBody(times, {
        visibilityInAir1p5m: { unit: "m", values: toT47.map(() => 15_000), times: toT47, extraAxis: MEDIAN },
        weatherCodePt01h: { unit: "1", values: toT71.map(() => 12), times: toT71, bounds: toT71.map((t) => [t - HOUR, t] as const) },
      }),
      probabilities: probabilitiesBody(toT47),
    });
    const lastVisibility = await service.skyFor(VENUE, ISSUED + 47 * HOUR);
    expect(lastVisibility.body.visibilityM).toBe(15_000);
    expect(lastVisibility.body.fog).toBe(0.05);
    const pastVisibility = await service.skyFor(VENUE, ISSUED + 47 * HOUR + 1);
    expect(pastVisibility.body.kind).toBe("forecast");
    expect(pastVisibility.body.visibilityM).toBeNull();
    expect(pastVisibility.body.fog).toBeNull();
    expect(pastVisibility.body.precipitation).toMatchObject({ type: "rain", probability: null, probabilityDefinition: null });
    const pastCodes = await service.skyFor(VENUE, ISSUED + 80 * HOUR);
    expect(pastCodes.body.kind).toBe("forecast");
    expect(pastCodes.body.weather).toBeNull();
    expect(pastCodes.body.precipitation.type).toBeNull();
    expect(pastCodes.body.cloud.total).toBe(0.5);
    expect(pastCodes.body.windMs).toBe(4.5);
    expect(pastCodes.body.temperatureC).toBeCloseTo(11, 9);
  });

  it("takes the precipitation type from the 3-hourly code where the hourly code has ended", async () => {
    const times = forecastTimes(ISSUED, 120, 22);
    const toT47 = times.slice(0, 48);
    const threeHourly = Array.from({ length: 40 }, (_, k) => ISSUED + (k + 1) * 3 * HOUR);
    const { service } = harness({
      percentiles: percentilesBody(times, {
        weatherCodePt01h: { unit: "1", values: toT47.map(() => 7), times: toT47, bounds: toT47.map((t) => [t - HOUR, t] as const) },
        weatherCodePt03h: { unit: "1", values: threeHourly.map(() => 24), times: threeHourly, bounds: threeHourly.map((t) => [t - 3 * HOUR, t] as const) },
      }),
    });
    expect((await service.skyFor(VENUE, ISSUED + 10 * HOUR)).body.weather?.code).toBe(7);
    const later = await service.skyFor(VENUE, ISSUED + 60 * HOUR);
    expect(later.body.weather?.code).toBe(24);
    expect(later.body.precipitation.type).toBe("snow");
    expect((await service.skyFor(VENUE, ISSUED + 130 * HOUR)).body.weather).toBeNull();
  });

  it("serves normals for the past", async () => {
    const { service, calls } = harness();
    const longAgo = await service.skyFor(VENUE, ISSUED - 3 * 24 * HOUR);
    expect(longAgo.body.degraded).toEqual({ reason: "before_forecast_window" });
    expect(calls).toHaveLength(0);
    const justBefore = await service.skyFor(VENUE, ISSUED - 2 * HOUR);
    expect(justBefore.body.degraded).toEqual({ reason: "before_forecast_window" });
  });

  it("serves normals marked forecast_not_configured without a key", async () => {
    const { service, calls } = harness({ apiKey: undefined });
    const answer = await service.skyFor(VENUE, ISSUED + HOUR);
    expect(answer.body.kind).toBe("normals");
    expect(answer.body.degraded).toEqual({ reason: "forecast_not_configured" });
    expect(calls).toHaveLength(0);
  });
});

describe("forecast body", () => {
  it("carries the median values in contract units with nothing invented", async () => {
    const { service } = harness();
    const { body } = await service.skyFor(VENUE, ISSUED + HOUR);
    expect(body.cloud).toEqual({ total: 0.5, low: 0.25, mid: null, high: null });
    expect(body.visibilityM).toBe(15_000);
    expect(body.temperatureC).toBeCloseTo(11, 9);
    expect(body.windMs).toBe(4.5);
    expect(body.fog).toBe(0.05);
    expect(body.precipitation).toEqual({ type: "none", probability: 0.2, probabilityDefinition: "rate_at_least_0_1_mm_per_hour", rateMmH: 0 });
    expect(body.weather).toEqual({ code: 7, description: "Cloudy" });
    expect(body.presetHint).toBeNull();
    expect(body.climatology).toBeNull();
    expect(body.issuedAt).toBe("2026-10-08T09:00:00.000Z");
    expect(body.attribution).toEqual([MET_OFFICE_ATTRIBUTION]);
    expect(VenueSkySchema.safeParse(body).success).toBe(true);
  });

  it.each([
    // Median rate, chance of 0.1 mm/h, median visibility, chance of fog: as the
    // two collections give them, then the chances an answer may carry.
    { rate: 1.1, wet: 0, visibility: 400, fog: 0.1, served: { wet: null, fog: null } },
    { rate: 0, wet: 0.8, visibility: 15_000, fog: 0.9, served: { wet: null, fog: null } },
    { rate: 1.1, wet: 0.7, visibility: 400, fog: 0.6, served: { wet: 0.7, fog: 0.6 } },
    { rate: 0, wet: 0.5, visibility: 15_000, fog: 0.5, served: { wet: 0.5, fog: 0.5 } },
  ])("never serves a chance its own median contradicts: $rate mm/h beside $wet, $visibility m beside $fog", async ({ rate, wet, visibility, fog, served }) => {
    const times = forecastTimes(ISSUED, 120, 22);
    const { service } = harness({
      percentiles: percentilesBody(times, {
        lwePrecipitationRate: { unit: "m/s", values: times.map(() => rate / 3_600_000), extraAxis: MEDIAN },
        visibilityInAir1p5m: { unit: "m", values: times.map(() => visibility), extraAxis: MEDIAN },
      }),
      probabilities: probabilitiesBody(times, wet, fog),
    });

    const { body } = await service.skyFor(VENUE, ISSUED + HOUR);

    expect(body.precipitation.rateMmH).toBeCloseTo(rate, 9);
    expect(body.visibilityM).toBe(visibility);
    expect({ wet: body.precipitation.probability, fog: body.fog }).toEqual(served);
    expect(body.precipitation.probabilityDefinition).toBe(served.wet === null ? null : "rate_at_least_0_1_mm_per_hour");
  });

  it("states provenance: when the forecast was requested, its age and the site used", async () => {
    const { service, clock } = harness();
    await service.skyFor(VENUE, ISSUED + HOUR);
    clock.now += 600_000;
    const { body } = await service.skyFor(VENUE, ISSUED + HOUR);
    expect(body.provenance.upstreamRequestedAt).toBe("2026-10-08T09:30:00.000Z");
    expect(body.provenance.cacheAgeSeconds).toBe(600);
    expect(body.provenance.forecastSite).toMatchObject({ latitude: 55.8611, longitude: -4.2502 });
    expect(body.provenance.forecastSite?.distanceM).toBeGreaterThan(150);
    expect(body.provenance.forecastSite?.distanceM).toBeLessThan(250);
  });

  it("leaves a parameter the source lacks as null, never a default", async () => {
    const times = forecastTimes(ISSUED, 120, 22);
    const { service } = harness({
      percentiles: percentilesBody(times, { visibilityInAir1p5m: undefined, windSpeed10m: undefined, weatherCodePt01h: undefined, lowTypeCloudAreaFraction: undefined }),
    });
    const { body } = await service.skyFor(VENUE, ISSUED + HOUR);
    expect(body.visibilityM).toBeNull();
    expect(body.windMs).toBeNull();
    expect(body.weather).toBeNull();
    expect(body.precipitation.type).toBeNull();
    expect(body.cloud.low).toBeNull();
    expect(body.cloud.total).toBe(0.5);
  });

  it("states no sunshine fraction for a forecast: the BPF has sunshine only as a 24 h sum", async () => {
    const { service, calls } = harness();
    const { body } = await service.skyFor(VENUE, ISSUED + HOUR);
    expect(body.kind).toBe("forecast");
    expect(body.sunshineFraction).toBeNull();
    expect(calls.some((call) => call.url.includes("durationOfSunshineSumPt24h"))).toBe(false);
  });

  it("logs what the first forecast was read from once per process, with no forecast values", async () => {
    const { service, logger, clock, calls } = harness();
    await service.skyFor(VENUE, ISSUED + HOUR);
    clock.now += FORECAST_REFRESH_MS + 1;
    await service.skyFor(VENUE, clock.now + HOUR);
    expect(calls.filter((call) => call.url.includes("/position"))).toHaveLength(4);
    const entries = logger.entries.filter((entry) => entry.details["event"] === "venue_sky_forecast_metadata");
    expect(entries).toHaveLength(1);
    expect(entries[0]?.level).toBe("info");
    expect(entries[0]?.details).toMatchObject({ collection: "uk-spot-percentiles", probabilityCollection: "uk-spot-probabilities" });
    // The instance's own members, by name only, to show whether it states an issue time.
    expect(entries[0]?.details["instance"]).toEqual(expect.arrayContaining(["(root) keys: extent, id, links"]));
    expect(entries[0]?.details["series"]).toEqual(expect.arrayContaining([expect.objectContaining({
      field: "fogProbability",
      axes: [{ name: "probabilityOfVisibilityInAirBelowThreshold1p5mValues", values: ["<200.0", "<1000.0", "<5000.0"], chosen: 1 }],
    })]));
    const logged = JSON.stringify(entries[0]);
    for (const value of ["284.15", "15000", "4.5", KEY]) expect(logged).not.toContain(value);
  });

  it("sets the preset hint from total cloud only", () => {
    expect(presetHintFromCloud(0.2)).toBe("sunny");
    expect(presetHintFromCloud(0.25)).toBe("sunny");
    expect(presetHintFromCloud(0.5)).toBeNull();
    expect(presetHintFromCloud(0.75)).toBe("overcast");
    expect(presetHintFromCloud(null)).toBeNull();
  });
});

describe("degraded reasons and logging", () => {
  it.each([
    [401, "forecast_key_rejected"],
    [403, "forecast_key_rejected"],
    [429, "forecast_quota_exhausted"],
    [500, "upstream_unavailable"],
  ] as const)("HTTP %i gives normals with %s, logged without the key", async (status, reason) => {
    const { service, logger } = harness({ status: () => status });
    const answer = await service.skyFor(VENUE, ISSUED + HOUR);
    expect(answer.body.kind).toBe("normals");
    expect(answer.body.degraded).toEqual({ reason });
    expect(answer.cacheControl).toBe("public, max-age=300");
    expect(logger.entries.some((entry) => entry.details["event"] === "venue_sky_upstream_failed")).toBe(true);
    expect(JSON.stringify(logger.entries)).not.toContain(KEY);
  });

  it("gives normals with upstream_unavailable for a malformed body", async () => {
    const { service } = harness({ percentiles: { type: "CoverageCollection", parameters: {}, coverages: [] } });
    const answer = await service.skyFor(VENUE, ISSUED + HOUR);
    expect(answer.body.degraded).toEqual({ reason: "upstream_unavailable" });
  });

  it("throws SkyUnavailableError when normals are needed and none cover the venue", async () => {
    const { service } = harness({ apiKey: undefined, normals: [] });
    await expect(service.skyFor(VENUE, ISSUED + HOUR)).rejects.toBeInstanceOf(SkyUnavailableError);
    const far = harness({ apiKey: undefined, normals: [{ ...SYNTHETIC_NORMALS, cell: { ...SYNTHETIC_NORMALS.cell, latitude: 51.5, longitude: -0.12 } }] });
    await expect(far.service.skyFor(VENUE, ISSUED + HOUR)).rejects.toMatchObject({ forecastReason: "forecast_not_configured" });
  });
});

describe("collections", () => {
  function logged(logger: RecordingLogger, event: string): Record<string, unknown> | undefined {
    return logger.entries.find((entry) => entry.details["event"] === event)?.details;
  }

  it("reads the forecast from the v2 collections and logs the choice with the listing", async () => {
    const { service, logger, calls } = harness();
    const { body } = await service.skyFor(VENUE, ISSUED + HOUR);
    expect(body.kind).toBe("forecast");
    expect(body.source).toContain("(uk-spot-percentiles, 50th percentile; probabilities from uk-spot-probabilities)");
    expect(calls.some((call) => call.url.includes("/collections/uk-spot-percentiles/instances"))).toBe(true);
    const selected = logged(logger, "venue_sky_collections_selected");
    expect(selected?.["percentiles"]).toEqual({ id: "uk-spot-percentiles", region: "uk", basis: "name" });
    expect(selected?.["probabilities"]).toEqual({ id: "uk-spot-probabilities", region: "uk", basis: "name" });
    expect(selected?.["offered"]).toEqual(V2_COLLECTION_IDS.map((id) => ({ id, title: id, parameters: null })));
  });

  it("names the sunshine parameters the chosen percentile collection declares", async () => {
    const { service, logger } = harness({
      collections: collectionsBody(V2_COLLECTION_IDS, {
        "uk-spot-percentiles": ["airTemperature1p5m", "cloudAreaFraction", "durationOfSunshineSumPt24h"],
      }),
    });
    await service.skyFor(VENUE, ISSUED + HOUR);
    expect(logged(logger, "venue_sky_collections_selected")?.["sunshineParameters"]).toEqual(["durationOfSunshineSumPt24h"]);
    const undeclared = harness();
    await undeclared.service.skyFor(VENUE, ISSUED + HOUR);
    expect(logged(undeclared.logger, "venue_sky_collections_selected")?.["sunshineParameters"]).toBeNull();
  });

  it("still reads a listing with the v1 names", async () => {
    const { service } = harness({ collections: collectionsBody(V1_COLLECTION_IDS) });
    const { body } = await service.skyFor(VENUE, ISSUED + HOUR);
    expect(body.kind).toBe("forecast");
    expect(body.source).toContain("improver-percentiles-spot-uk");
  });

  it("falls back to the global spot set when the listing has no UK set", async () => {
    const { service, logger } = harness({ collections: collectionsBody(["global-spot-percentiles", "global-spot-probabilities"]) });
    const { body } = await service.skyFor(VENUE, ISSUED + HOUR);
    expect(body.kind).toBe("forecast");
    expect(body.source).toContain("(global-spot-percentiles, 50th percentile; probabilities from global-spot-probabilities)");
    expect(logged(logger, "venue_sky_collections_selected")?.["percentiles"])
      .toEqual({ id: "global-spot-percentiles", region: "global", basis: "name" });
  });

  it("serves normals and logs what was offered when no percentile collection is usable", async () => {
    const { service, logger, calls } = harness({ collections: listingWithoutPercentilesBody() });
    const answer = await service.skyFor(VENUE, ISSUED + HOUR);
    expect(answer.body.kind).toBe("normals");
    expect(answer.body.degraded).toEqual({ reason: "upstream_unavailable" });
    expect(calls).toHaveLength(1);
    expect(logged(logger, "venue_sky_collections_unmatched")?.["offered"]).toEqual([
      { id: "uk-spot-probabilities", title: "uk-spot-probabilities", parameters: null },
      { id: "global-spot-probabilities", title: "global-spot-probabilities", parameters: null },
      { id: "uk-spot-percentiles-wind", title: "uk-spot-percentiles-wind", parameters: 2 },
      { id: "uk-spot-summary", title: "uk-spot-summary", parameters: 1 },
    ]);
    expect(logged(logger, "venue_sky_upstream_failed")?.["detail"]).toEqual([
      "percentile collection not offered",
      "offered: uk-spot-probabilities, global-spot-probabilities, uk-spot-percentiles-wind, uk-spot-summary",
    ]);
    expect(JSON.stringify(logger.entries)).not.toContain(KEY);
  });

  it("holds an unmatched listing for six hours instead of asking on every retry", async () => {
    const { service, calls, clock } = harness({ collections: listingWithoutPercentilesBody() });
    await service.skyFor(VENUE, clock.now + HOUR);
    expect(calls).toHaveLength(1);
    clock.now += FORECAST_FAILURE_BACKOFF_MS + 1;
    expect((await service.skyFor(VENUE, clock.now + HOUR)).body.degraded).toEqual({ reason: "upstream_unavailable" });
    expect(calls).toHaveLength(1);
    clock.now += COLLECTIONS_UNMATCHED_RETRY_MS;
    expect((await service.skyFor(VENUE, clock.now + HOUR)).body.degraded).toEqual({ reason: "upstream_unavailable" });
    expect(calls).toHaveLength(2);
  });
});

describe("cache", () => {
  it("fetches once per refresh period and coalesces concurrent requests", async () => {
    const { service, calls, clock } = harness();
    const answers = await Promise.all([
      service.skyFor(VENUE, ISSUED + HOUR),
      service.skyFor(VENUE, ISSUED + 2 * HOUR),
      service.skyFor(VENUE, ISSUED + 30 * HOUR),
    ]);
    expect(answers.every((answer) => answer.body.kind === "forecast")).toBe(true);
    // collections + (instances + position) for each of the two collections.
    expect(calls).toHaveLength(5);
    clock.now += FORECAST_REFRESH_MS - 1;
    await service.skyFor(VENUE, ISSUED + 3 * HOUR);
    expect(calls).toHaveLength(5);
    clock.now += 2;
    await service.skyFor(VENUE, ISSUED + 5 * HOUR);
    // The collection list is kept for a day: four calls per refresh.
    expect(calls).toHaveLength(9);
    expect(service.upstreamCallsToday()).toBe(9);
  });

  it("caps Cache-Control at the forecast's remaining life", async () => {
    const { service, clock } = harness();
    expect((await service.skyFor(VENUE, ISSUED + HOUR)).cacheControl).toBe("public, max-age=900");
    clock.now += FORECAST_REFRESH_MS - 120_000;
    expect((await service.skyFor(VENUE, ISSUED + HOUR)).cacheControl).toBe("public, max-age=120");
  });

  it("holds a failure for the backoff before trying again", async () => {
    let failing = true;
    const { service, calls, clock } = harness({ status: () => (failing ? 503 : 200) });
    await service.skyFor(VENUE, ISSUED + HOUR);
    const afterFailure = calls.length;
    failing = false;
    clock.now += FORECAST_FAILURE_BACKOFF_MS - 1;
    expect((await service.skyFor(VENUE, ISSUED + HOUR)).body.degraded).toEqual({ reason: "upstream_unavailable" });
    expect(calls).toHaveLength(afterFailure);
    clock.now += 2;
    expect((await service.skyFor(VENUE, ISSUED + HOUR)).body.kind).toBe("forecast");
  });

  it("holds a spent quota until the next UTC midnight", async () => {
    let status = 429;
    const { service, calls, clock } = harness({ status: () => status });
    await service.skyFor(VENUE, ISSUED + HOUR);
    const afterFailure = calls.length;
    status = 200;
    clock.now = Date.parse("2026-10-08T23:59:00Z");
    expect((await service.skyFor(VENUE, Date.parse("2026-10-09T01:00:00Z"))).body.degraded).toEqual({ reason: "forecast_quota_exhausted" });
    expect(calls).toHaveLength(afterFailure);
  });

  it.each([
    [429, "forecast_quota_exhausted"],
    [401, "forecast_key_rejected"],
    [503, "upstream_unavailable"],
  ] as const)("keeps the forecast that still reaches ahead when its refresh answers %i, with that forecast's own time", async (failure, reason) => {
    let status = 200;
    const { service, calls, clock } = harness({ status: () => status });
    const first = await service.skyFor(VENUE, ISSUED + 30 * HOUR);
    status = failure;
    clock.now += FORECAST_REFRESH_MS + 60_000;

    const kept = await service.skyFor(VENUE, ISSUED + 30 * HOUR);

    expect(kept.body).toEqual({
      ...first.body,
      provenance: { ...first.body.provenance, cacheAgeSeconds: (FORECAST_REFRESH_MS + 60_000) / 1000 },
    });
    // Asked about again soon, never held as long as a fresh one.
    expect(kept.cacheControl).toBe("public, max-age=300");
    // Past its end the failure is the reason, not the calendar.
    expect((await service.skyFor(VENUE, ISSUED + 500 * HOUR)).body.degraded).toEqual({ reason });
    // The failure is still held: one attempt, not one for each question.
    const afterFailure = calls.length;
    await service.skyFor(VENUE, ISSUED + 31 * HOUR);
    expect(calls).toHaveLength(afterFailure);
  });

  it("keeps the same forecast through a second failed refresh, and takes the next good one", async () => {
    let status = 200;
    const { service, clock } = harness({ status: () => status });
    const first = await service.skyFor(VENUE, ISSUED + 30 * HOUR);
    status = 503;
    clock.now += FORECAST_REFRESH_MS + 1;
    await service.skyFor(VENUE, ISSUED + 30 * HOUR);
    clock.now += FORECAST_FAILURE_BACKOFF_MS + 1;
    const twice = await service.skyFor(VENUE, ISSUED + 30 * HOUR);
    expect(twice.body.kind).toBe("forecast");
    expect(twice.body.provenance.upstreamRequestedAt).toBe(first.body.provenance.upstreamRequestedAt);
    status = 200;
    clock.now += FORECAST_FAILURE_BACKOFF_MS + 1;
    const fresh = await service.skyFor(VENUE, ISSUED + 30 * HOUR);
    expect(fresh.body.provenance.cacheAgeSeconds).toBe(0);
    expect(fresh.cacheControl).toBe("public, max-age=900");
  });

  it("stops at this server's daily cap and reports the quota", async () => {
    const { service, calls } = harness({ dailyCallCap: 2 });
    const answer = await service.skyFor(VENUE, ISSUED + HOUR);
    expect(answer.body.degraded).toEqual({ reason: "forecast_quota_exhausted" });
    expect(calls).toHaveLength(2);
  });

  it("keeps the median forecast when the cap only cuts the probability half", async () => {
    const { service, calls } = harness({ dailyCallCap: 3 });
    const { body } = await service.skyFor(VENUE, ISSUED + HOUR);
    expect(body.kind).toBe("forecast");
    expect(body.fog).toBeNull();
    expect(body.precipitation.probability).toBeNull();
    expect(body.precipitation.probabilityDefinition).toBeNull();
    expect(calls).toHaveLength(3);
  });
});

describe("normals answer", () => {
  it("serves the venue-local month, its rain-day share and sunshine fraction", async () => {
    const { service } = harness({ apiKey: undefined });
    // 23:30 UTC on 30 June is 00:30 BST on 1 July in Glasgow.
    const { body, cacheControl } = await service.skyFor(VENUE, Date.parse("2027-06-30T23:30:00Z"));
    expect(body.climatology?.month).toBe(7);
    expect(body.validFrom).toBe("2027-06-30T23:00:00.000Z");
    expect(body.validTo).toBe("2027-07-31T23:00:00.000Z");
    expect(body.precipitation).toEqual({ type: null, probability: 15 / 31, probabilityDefinition: "share_of_days_with_at_least_1_mm", rateMmH: null });
    expect(body.sunshineFraction).toBeCloseTo(100 / (body.climatology?.astronomicalDaylightHours ?? 1), 9);
    expect(body.cloud).toEqual({ total: null, low: null, mid: null, high: null });
    expect(body.fog).toBeNull();
    expect(body.windMs).toBeNull();
    expect(body.issuedAt).toBeNull();
    expect(body.provenance).toEqual({ upstreamRequestedAt: null, cacheAgeSeconds: null, forecastSite: null });
    expect(body.attribution[0]?.licence).toBe("Open Government Licence v3.0");
    expect(body.attribution[0]?.credit).toContain("Contains public sector information licensed under the Open Government Licence v3.0.");
    expect(cacheControl).toBe("public, max-age=3600");
  });
});
