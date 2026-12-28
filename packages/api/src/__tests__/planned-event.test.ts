import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { PLAN_BRIEF_ROOMS, type PlanBrief, type PlanBriefRoom } from "@omnitwin/types/plan-brief";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { configSubmitted } from "../services/email-templates.js";
import { plannedDayWords, plannedEventOf } from "../services/planned-event.js";

const ROOMS = Object.keys(PLAN_BRIEF_ROOMS) as PlanBriefRoom[];
const activity = { key: "00000000-0000-4000-8000-000000000001", use: "Dinner", time: "", fold: 0, setup: "", finish: "", layout: "", guests: "", covers: "", coversReview: false } as const;
const brief = (more: Partial<PlanBrief>): PlanBrief => ({ title: "", date: "", guests: "", exclusive: false, schedule: [], ...more });
const mail = { eventName: "Winter dinner", venueName: "Trades Hall Glasgow", spaceName: "Grand Hall", snapshotVersion: 1, submittedByName: "Jane Smith", reviewUrl: "https://example.test/review" };

describe("what a plan says of its event, for the venue", () => {
  it("says nothing for whatever nobody gave", () => {
    expect(plannedEventOf(brief({ exclusive: true }))).toEqual({ title: null, date: null, guests: null, exclusive: true, activities: [] });
    expect(plannedEventOf(brief({ schedule: [{ ...activity, room: "saloon" }] })).activities).toEqual([{
      room: "Saloon", use: "Dinner", startsAt: null, endsAt: null, setUpFrom: null, layout: null, guests: null, covers: null, coversToConfirm: false,
    }]);
  });

  it("calls every room what Studio calls it", async () => {
    const studio: unknown = await import(pathToFileURL(resolve(import.meta.dirname, "../../../studio/venueInfo.js")).href);
    const { data } = z.object({ data: z.record(z.string(), z.object({ name: z.string() })) }).parse(studio);
    const { activities } = plannedEventOf(brief({ schedule: ROOMS.map((room) => ({ ...activity, room })) }));
    expect(activities.map(({ room }) => room)).toEqual(ROOMS.map((room) => data[room]?.name));
  });

  it("puts the running order in the order in which Studio shows it, whatever the order it was given in", async () => {
    const at = (use: string, time = "", fold: 0 | 1 = 0) => ({ ...activity, room: "saloon", use, time, fold }) as const;
    // The night the clocks go back: ten past one comes a second time after half past one.
    const schedule = [at("Whenever"), at("Again", "01:10", 1), at("Dinner", "19:00"), at("Before", "01:30"), at("Arrivals", "18:00"), at("Speeches", "19:00"), at("Any time")];
    const studio: unknown = await import(pathToFileURL(resolve(import.meta.dirname, "../../../studio/deskPlan.js")).href);
    const { ordered } = z.object({ ordered: z.custom<(plan: unknown) => readonly { readonly use: string }[]>((it) => typeof it === "function") }).parse(studio);
    const shown = ordered({ date: "2027-10-31", entries: schedule.map(({ room: id, ...entry }) => ({ ...entry, id })) }).map(({ use }) => use);
    expect(shown).toEqual(["Before", "Again", "Arrivals", "Dinner", "Speeches", "Whenever", "Any time"]);
    expect(plannedEventOf(brief({ date: "2027-10-31", schedule })).activities.map(({ use }) => use)).toEqual(shown);
  });

  it("names the day in the mail to the reviewers as the plan's, and leaves the line out where the plan gives none", async () => {
    expect(plannedDayWords("2027-10-02")).toBe("Saturday 2 October 2027");
    const { html } = await configSubmitted({ ...mail, plannedDay: plannedDayWords("2027-10-02") });
    expect(html).toContain("Planned for");
    expect(html).toContain("Saturday 2 October 2027");
    expect((await configSubmitted({ ...mail, plannedDay: null })).html).not.toContain("Planned for");
  });
});
