// Claims in a review that the receipt itself can settle. The guided screen and
// the command line both ask here, and each words its own refusal, so that one of
// them cannot accept such a claim while the other refuses it.
import type {
  FoundryUniversalIntakeFile,
  FoundryUniversalIntakeReceipt,
} from "./intake-receipt.js";

/**
 * The first file, in the order given, that is excluded as a duplicate although
 * the receipt does not bear that out. Null when every such claim is true.
 */
export function findUntrueDuplicateExclusion(
  receipt: Pick<FoundryUniversalIntakeReceipt, "duplicateGroups">,
  excludedAsDuplicate: Iterable<string>,
  admittedPaths: ReadonlySet<string>,
): { readonly path: string; readonly problem: "no_exact_copy" | "no_copy_admitted" } | null {
  const copiesByPath = new Map<string, readonly string[]>();
  for (const group of receipt.duplicateGroups) {
    for (const path of group.paths) copiesByPath.set(path, group.paths);
  }
  for (const path of excludedAsDuplicate) {
    const copies = copiesByPath.get(path);
    if (copies === undefined) return { path, problem: "no_exact_copy" };
    if (!copies.some((copy) => copy !== path && admittedPaths.has(copy))) {
      return { path, problem: "no_copy_admitted" };
    }
  }
  return null;
}

/** Whether the receipt knows a file as raw XGRIDS: by the detector, its first bytes or its name. */
export function receiptSaysXbin(
  file: Pick<FoundryUniversalIntakeFile, "path" | "detection" | "inspection">,
): boolean {
  return (
    file.detection.candidates.some((candidate) => candidate.inputType === "xgrids_xbin") ||
    file.inspection.magicHex.startsWith("58424147") ||
    file.path.toLowerCase().endsWith(".xbin")
  );
}
