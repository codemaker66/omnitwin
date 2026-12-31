import { useEffect, useState } from "react";
import type { ConfigurationReviewStatus } from "@omnitwin/types";
import { getLatestSnapshot, type SnapshotEnvelope } from "../../api/configuration-reviews.js";
import { useSheetReviewStatus } from "./useSheetReviewStatus.js";

// ---------------------------------------------------------------------------
// HallkeeperStatusBanner
//
// The printed sheet's box (the screen has ApprovalBand.tsx), which tells the
// hallkeeper at a glance:
//   - Is this sheet approved? (source-of-truth) or awaiting approval?
//   - Which snapshot version are they looking at?
//   - When was it approved + by whom (surfaced as a terse "v3 · approved
//     Sat 14:42" summary)
//
// A red ribbon for "awaiting" statuses signals "do not rely on this yet"; a
// green ribbon for approved means "trust this".
//
// Paper cannot catch up, and a sheet without this box reads as one with
// nothing against it. So a sheet that carries no approval always has it: also
// when the page could not tell, or has not been told yet, where the layout
// stands (useSheetReviewStatus.ts). An approved sheet carries its own stamp;
// there the box stands only while the venue's answer says approved as well.
// Where the mark of a sheet that is no longer in force is printed
// (SheetStandingMark.tsx), the page leaves this box out.
// ---------------------------------------------------------------------------

interface StatusMeta {
  readonly label: string;
  readonly detail: string;
  readonly background: string;
  readonly borderColor: string;
  readonly color: string;
  readonly critical: boolean;
}

function describeStatus(
  status: ConfigurationReviewStatus,
  snapshot: SnapshotEnvelope | null,
  timeZone: string,
): StatusMeta {
  const version = snapshot !== null ? ` · v${String(snapshot.version)}` : "";
  const approvedAt = snapshot?.approvedAt ?? null;

  switch (status) {
    case "approved": {
      const approvedStamp = approvedAt === null
        ? ""
        // The venue's own clock and a British 24-hour time, whatever the
        // reader's device is set to.
        : ` · approved ${new Date(approvedAt).toLocaleString("en-GB", {
            weekday: "short", day: "numeric", month: "short",
            hour: "2-digit", minute: "2-digit", timeZone,
          })}`;
      return {
        label: "Approved — source of truth",
        detail: `Sheet${version}${approvedStamp}`,
        background: "#e8f7ec",
        borderColor: "#0b6b2c",
        color: "#0b6b2c",
        critical: false,
      };
    }
    case "submitted":
      return {
        label: "Awaiting approval",
        detail: `Preview only${version} — the venue hasn't signed off yet.`,
        // Awaiting = the register's signal hue, sage ink (--vv-sage-ink), on
        // an ivory ground (--vv-ivory-3) so it cannot be read as the green
        // "Approved"; "Changes requested" below takes oxblood (--vv-oxblood
        // on --vv-oxblood-bg). Fix round 1 had put both on one copper ink.
        background: "#fbf8ee",
        borderColor: "#4a6650",
        color: "#4a6650",
        critical: true,
      };
    case "under_review":
      return {
        label: "Under review",
        detail: `Preview only${version} — the venue is actively evaluating this layout.`,
        background: "#e6f1fd",
        borderColor: "#1f4e9b",
        color: "#1f4e9b",
        critical: true,
      };
    case "changes_requested":
      return {
        label: "Changes requested",
        detail: "The venue asked the planner for revisions. A new version will replace this draft.",
        background: "#fbf0ec",
        borderColor: "#8e3a2c",
        color: "#8e3a2c",
        critical: true,
      };
    case "rejected":
      return {
        label: "Rejected",
        detail: "The venue rejected this layout. Do not prepare the room from this sheet.",
        background: "#fdecec",
        borderColor: "#a02020",
        color: "#a02020",
        critical: true,
      };
    case "withdrawn":
      return {
        label: "Withdrawn",
        detail: "The planner withdrew this submission. Await a new version.",
        background: "#f5f5f5",
        borderColor: "#777",
        color: "#555",
        critical: true,
      };
    case "archived":
      return {
        label: "Archived",
        detail: `Closed out${version}. Historical record only.`,
        background: "#eeeeee",
        borderColor: "#666",
        color: "#555",
        critical: false,
      };
    case "draft":
      return {
        label: "Draft",
        detail: "This layout has never been submitted. Hallkeepers should not rely on it.",
        background: "#f7f5f0",
        borderColor: "#999",
        color: "#666",
        critical: true,
      };
  }
}

/** The page had not been told where the layout stands when it was printed. */
const NOT_KNOWN: StatusMeta = {
  label: "Approval not known",
  detail: "When this was printed, the page could not tell whether the venue had approved or rejected this layout. Ask the duty manager before you prepare the room.",
  background: "#fbf0ec",
  borderColor: "#8e3a2c",
  color: "#8e3a2c",
  critical: true,
};

/** The layout is approved, but this is the sheet from before that. */
const FROM_BEFORE_THE_APPROVAL: StatusMeta = {
  label: "Not the approved sheet",
  detail: "The venue approved this layout after this sheet was opened. Print the approved one before you set up from it.",
  background: "#fdecec",
  borderColor: "#a02020",
  color: "#a02020",
  critical: true,
};

interface HallkeeperStatusBannerProps {
  readonly configId: string;
  /** Whether the sheet this box stands on carries the venue's approval. */
  readonly approved: boolean;
  /** The venue's IANA zone, for the approval time. */
  readonly timeZone: string;
  readonly compact?: boolean;
}

export function HallkeeperStatusBanner(
  { configId, approved, timeZone, compact = false }: HallkeeperStatusBannerProps,
): React.ReactElement | null {
  const review = useSheetReviewStatus(configId);
  const [snapshot, setSnapshot] = useState<SnapshotEnvelope | null>(null);

  useEffect(() => {
    let cancelled = false;
    getLatestSnapshot(configId).then((snap) => {
      if (!cancelled) setSnapshot(snap);
    }, () => {
      // No version to name: the box stands without one.
    });
    return () => { cancelled = true; };
  }, [configId]);

  if (approved && review !== "approved") return null;

  let meta: StatusMeta;
  if (review === null || review === "unknown") meta = NOT_KNOWN;
  else if (review === "approved" && !approved) meta = FROM_BEFORE_THE_APPROVAL;
  else meta = describeStatus(review, snapshot, timeZone);

  return (
    <div
      role={meta.critical ? "alert" : "status"}
      aria-live={meta.critical ? "assertive" : "polite"}
      style={{
        margin: compact ? 0 : "0 0 12px",
        display: compact ? "flex" : "block",
        flexWrap: "wrap",
        alignItems: "center",
        gap: compact ? 8 : 0,
        padding: compact ? "6px 10px" : "10px 14px",
        borderLeft: `4px solid ${meta.borderColor}`,
        background: meta.background,
        color: meta.color,
        borderRadius: "0 6px 6px 0",
        fontFamily: "inherit",
        // Nothing operational under 12 px (roadmap N4).
        fontSize: compact ? 12 : 13,
        lineHeight: 1.4,
      }}
    >
      <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0.4, textTransform: "uppercase" }}>
        {meta.label}
      </div>
      <div style={{ marginTop: 2 }}>{meta.detail}</div>
    </div>
  );
}
