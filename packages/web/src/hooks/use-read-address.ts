import { useCallback, useState } from "react";

export interface ReadAddress {
  /** Where the picture is shown from, or null while it cannot be. */
  readonly address: string | null;
  /** The address did not answer: for the picture's `onError`. */
  readonly failed: () => void;
}

/**
 * Where a picture from the venue's private store is shown from. The store
 * gives an address for a few minutes only, and each read of what the picture
 * is with brings a new one. The first is kept for as long as it answers, so
 * that the picture is not fetched again with every read; then the newest is
 * tried, and once that has failed too the picture waits for the next.
 */
export function useReadAddress(readUrl: string | null): ReadAddress {
  const [kept, setKept] = useState(readUrl);
  const [unseen, setUnseen] = useState<string | null>(null);
  const stands = kept !== null && kept !== unseen;
  // Taken as it comes, before anything is drawn, and kept from then on like the first.
  if (!stands && readUrl !== null && readUrl !== unseen) setKept(readUrl);
  const address = stands ? kept : null;
  const failed = useCallback((): void => {
    if (address === readUrl) setUnseen(address);
    else setKept(readUrl);
  }, [address, readUrl]);
  return { address, failed };
}
