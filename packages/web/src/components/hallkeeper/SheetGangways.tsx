import type { ReactElement } from "react";
import { gangwaysUnderWords, sheetGangways, type HallkeeperSheetV2 } from "@omnitwin/types";
import "./line-changes.css";

// ---------------------------------------------------------------------------
// The layout's tight gangways on its setup sheet, each by its mark on the
// plan: how wide, between what, who accepted it and the note they left for
// whoever sets the room (T-1164).
// Closed on the screen, open on paper. A sheet without one says nothing here:
// whether a list came at all is the reviewer's to know, not the porter's.
// ---------------------------------------------------------------------------

export function SheetGangways({ data, paper = false }: {
  readonly data: Pick<HallkeeperSheetV2, "gangwayReview" | "approval" | "venue" | "floorPlan">;
  readonly paper?: boolean;
}): ReactElement | null {
  const review = data.gangwayReview ?? null;
  const gangways = sheetGangways(review, data.venue.timezone, data.approval !== null);
  if (review === null || gangways.length === 0) return null;
  const list = <>
    <ol className="hk-changes__list">
      {gangways.map((gangway) => (
        <li key={gangway.key}>
          <b className="hk-changes__mark">{gangway.marks}</b> <strong>{gangway.title}</strong>{`: ${gangway.width}. ${gangway.standing}`}
          {gangway.note !== null && <> <q>{gangway.note}</q></>}
        </li>
      ))}
    </ol>
    <p className="hk-changes__rest">{gangwaysUnderWords(review, (data.floorPlan ?? null) === null ? null : "The plan")}</p>
  </>;
  return (
    <div className="hk-changes">
      {paper ? <section><h3>Tight gangways</h3>{list}</section> : <details><summary>Tight gangways on this plan</summary>{list}</details>}
    </div>
  );
}
