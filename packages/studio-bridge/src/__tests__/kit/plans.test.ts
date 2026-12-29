import { describe, expect, it } from "vitest";
import type { Issue } from "../../ports/studio-surface.js";
import { link } from "../records/studio.js";
import { decode, FIRST_PLAN_NAMES, pageAt, planNamed, SAMPLE_PLAN_NAMES } from "./a-made-up-studio.js";

const NAMES = [...SAMPLE_PLAN_NAMES, ...FIRST_PLAN_NAMES];

describe("each sample plan, opened through the real bridge", () => {
  it.each(NAMES)("%s comes to what its description says", async (name) => {
    const { expect: expected } = planNamed(name);
    const page = await pageAt(name);
    const report = page.kit.report();
    expect(page.outcome.kind).toBe(expected?.outcome);
    expect(page.outcome.issues.map(({ index, reason }: Issue) => ({ index, reason }))).toEqual(expected?.issues);
    expect(page.plan.status.get().readOnly?.reason ?? null).toBe(expected?.outcome === "refused" ? "refused-layout" : expected?.readOnly);
    expect(report.pieces.length).toBe(expected?.rows);
    // What is refused is placed whole, for the drawing it can be looked through in.
    expect(report.pieces.filter(({ base }) => base === null).length).toBe((expected?.draw.topLevel ?? 0) + (expected?.issues.length ?? 0));
  });

  it.each(NAMES)("%s is view only for as long as saving is closed", async (name) => {
    const page = await pageAt(name, { readOnly: "saving-not-open" });
    expect(page.plan.status.get().readOnly).not.toBeNull();
  });

  it("a stack has its members in the order they stand in, from the bottom up", async () => {
    const page = await pageAt("stack-of-ten");
    const [stack] = planNamed("stack-of-ten").document.room.pieces;
    expect(page.room().objects[0]?.stacked?.map(({ id }) => id)).toEqual(stack?.stacked?.map(({ id }) => id));
    expect(stack?.stacked?.length).toBe(9);
  });

  it("a plan whose list of sets is there and empty is given an empty list, and one that has none is given none", async () => {
    expect((await pageAt("empty-document")).room().groups).toEqual([]);
    expect((await pageAt("stack-of-ten")).room().groups).toBeUndefined();
  });
});

describe("Studio's own reader of a room, as it is in this repository", () => {
  // This reader ends 3 mm nearer than the newest one, whose limit the plan was written for.
  const BEYOND_THIS_READER = ["centre-at-limit"];
  it.each(NAMES.filter((name) => !BEYOND_THIS_READER.includes(name)))("%s: it draws what the plan is expected to draw", async (name) => {
    const page = await pageAt(name);
    const layout = link.decode(page.room());
    const { expect: expected } = planNamed(name);
    if (expected?.outcome === "refused") {
      expect(layout).toBeNull();
      return;
    }
    const seated = (layout ?? []).flatMap(({ seats }) => seats);
    const numbered = (layout ?? []).filter(({ id }) => Object.hasOwn(expected?.draw.tableNumbers ?? {}, id)).map(({ id }) => id);
    expect({
      topLevel: (layout?.length ?? 0) + seated.length, chairsAtTables: seated.length, tables: numbered,
      stacks: (layout ?? []).flatMap(({ stacked }) => (stacked === undefined ? [] : [stacked.length + 1])),
    }).toEqual({ topLevel: expected?.draw.topLevel, chairsAtTables: expected?.draw.chairsAtTables, tables: Object.keys(expected?.draw.tableNumbers ?? {}), stacks: expected?.draw.stacks });
    expect(Object.values(expected?.draw.tableNumbers ?? {})).toEqual(numbered.map((_, index) => index + 1));
  });

  it("this repository's reader still ends before the newest one does", async () => {
    const room = (await pageAt("centre-at-limit")).room();
    expect([link.decode(room), decode(room, [])]).toEqual([null, room.objects]);
  });

  it("the theatre is one that Studio would put right, and is given as it is stored", async () => {
    const { clearFormerTheatre } = await import(new URL("../../../../studio/theatreAisle.js", import.meta.url).href) as { readonly clearFormerTheatre: (layout: unknown) => { readonly moving: readonly number[] } | undefined };
    const layout = link.decode((await pageAt("former-theatre")).room());
    expect(clearFormerTheatre(layout)?.moving.length).toBe(12);
    expect(planNamed("former-theatre").document.room.pieces.map(({ positionX, positionZ }) => [positionX, positionZ])).toEqual((layout as readonly { x: number; z: number }[] | null)?.map(({ x, z }) => [x, z]));
  });
});
