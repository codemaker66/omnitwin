import { describe, expect, it } from "vitest";
import { roomOf, whatChanged } from "../../kit/standing.js";
import { planNamed } from "./a-made-up-studio.js";

// ---------------------------------------------------------------------------
// What one change did to the room, in counts. A stack of chairs at a table is
// as many chairs as it is high.
// ---------------------------------------------------------------------------

type Stored = ReturnType<typeof planNamed>["document"]["room"]["pieces"][number];
const pieces = planNamed("dinner").document.room.pieces;
const group = pieces.find(({ groupId }) => typeof groupId === "string")?.groupId ?? "";
const AT = pieces.filter(({ groupId }) => groupId === group);
const room = (objects: readonly unknown[]): ReturnType<typeof roomOf> => roomOf(JSON.stringify({ objects, rev: 2, when: "2026-12-27T12:00:00.000Z", selected: null }), null);
const above = (from: Stored, count: number): readonly unknown[] => Array.from({ length: count }, (_, at) => ({ ...from, id: `f1c7a000-0000-4000-8000-${String(at).padStart(12, "0")}`, groupId: null }));

describe("the chairs that lost their table", () => {
  const [chair] = AT.filter(({ assetDefinitionId }) => AT.filter((one) => one.assetDefinitionId === assetDefinitionId).length > 1);
  if (chair === undefined) throw new Error("The dinner has no table with chairs");
  const stack = { ...chair, stacked: above(chair, 3) };
  const others = AT.filter(({ id }) => id !== chair.id);

  it("none, while everything keeps its group", () => {
    expect(whatChanged(room([stack, ...others]), room([...others, stack]))).toMatchObject({ tiesLost: 0, stacks: [4], pieces: AT.length + 3 });
  });

  it("one for a chair, and each of the four for a stack", () => {
    expect(whatChanged(room(AT), room([{ ...chair, groupId: null }, ...others])).tiesLost).toBe(1);
    expect(whatChanged(room([stack, ...others]), room([{ ...stack, groupId: null }, ...others])).tiesLost).toBe(4);
  });

  it("one still, where tables lie on top of its own: nobody sits at those", () => {
    const [table] = AT.filter(({ assetDefinitionId }) => assetDefinitionId !== chair.assetDefinitionId);
    if (table === undefined) throw new Error("The chairs have no table");
    const tables = { ...table, stacked: above(table, 2) };
    expect(whatChanged(room([chair, tables]), room([{ ...chair, groupId: null }, tables])).tiesLost).toBe(1);
  });

  it("a chair that is taken off a stack at a table, and is at no table then", () => {
    const [top, ...rest] = above(chair, 3);
    expect(whatChanged(room([stack, ...others]), room([{ ...chair, stacked: rest }, top, ...others])).tiesLost).toBe(1);
  });

  it("not the ones whose table has gone, or that have gone themselves", () => {
    const table = AT.filter(({ assetDefinitionId }) => assetDefinitionId !== chair.assetDefinitionId);
    expect(table).toHaveLength(1);
    expect(whatChanged(room([stack, ...others]), room([{ ...stack, groupId: null }, ...others.filter((one) => !table.includes(one))])).tiesLost).toBe(0);
    expect(whatChanged(room([stack, ...others]), room(others)).tiesLost).toBe(0);
  });
});
