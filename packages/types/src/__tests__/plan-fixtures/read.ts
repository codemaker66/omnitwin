import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { PlanDocumentV1 } from "../../plan-document.js";
import type { PlanRow, UnfitValue } from "../../plan-rows.js";

export const PLAN_FIXTURE_NAMES = ["dinner", "theatre", "empty", "odd-values"] as const;
export type PlanFixtureName = (typeof PLAN_FIXTURE_NAMES)[number];

export interface PlanFixture {
  readonly about: string;
  readonly room: { readonly venueSlug: string; readonly spaceSlug: string };
  readonly plan: { readonly name: string; readonly guestCount: number };
  readonly rows: readonly PlanRow[];
  readonly document: PlanDocumentV1;
  readonly carried: readonly { readonly pieceId: string; readonly carried: Readonly<Record<string, unknown>> }[];
  readonly unfit: readonly UnfitValue[];
}

export function planFixture(name: PlanFixtureName): PlanFixture {
  return JSON.parse(readFileSync(fileURLToPath(new URL(`./${name}.json`, import.meta.url)), "utf8")) as PlanFixture;
}
