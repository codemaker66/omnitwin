import { createHash } from "node:crypto";
import { FoundryIntegrityError } from "./errors.js";

/** One SHA-256 over a byte stream that several nested collectors observe. */
export class SourceFactsStreamDigest {
  private readonly hash = createHash("sha256");
  private countedBytes = 0;
  private digestHex: string | null = null;

  /** Counts these bytes once, however many collectors hand them in. */
  update(chunk: Uint8Array, absoluteOffset: number): void {
    const finished = this.digestHex !== null;
    const end = absoluteOffset + chunk.length;
    if (!finished && end <= this.countedBytes) return;
    if (finished || absoluteOffset !== this.countedBytes) {
      // Each collector checks the order of its chunks first, so none should get here.
      throw new FoundryIntegrityError(
        "SOURCE_FACTS_DIGEST_NONCONTIGUOUS",
        "Source Facts digest chunks must follow what is already counted, and none may follow the finished digest.",
      );
    }
    this.hash.update(chunk);
    this.countedBytes = end;
  }

  /** The digest of everything counted. Asking again gives the same answer. */
  hex(): string {
    this.digestHex ??= this.hash.digest("hex");
    return this.digestHex;
  }
}
