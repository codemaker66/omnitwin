# T-668 · Private uploads stay private, and abandoned ones are deleted

- [T-668](../tasks.md) is live. #134 (the private bucket) merged on
  9 December 2026, and #280 (the nightly clean-up's half) on 22 December 2026
  as ce75071b6. A real deletion has not been seen yet.

## 22 December 2026

#280 is brought up to date with the default branch.

- An upload that is not on a loadout, because it was never attached to it or was
  taken off it, is deleted once it is a day old. The clean-up used to delete its record only, so the file stayed
  in the private bucket with nothing pointing at it. It now deletes the file
  first and the record second. When the file cannot be deleted, the record
  stays for the next night, so no file is forgotten.
- The nightly job needs the four `PRIVATE_UPLOADS_R2_*` values as repository
  secrets ([where](../../PRODUCTION.md)). Without them it keeps the records and
  counts them. It loses nothing.
- The box that asks before a photo is removed used to promise that its file
  would not be deleted from storage. It now says that the file is deleted for
  good, within a few days: the clean-up is due each night at 02:00 UTC, but
  GitHub often starts it hours later, and a file it cannot delete waits for
  the next night. (#280 said "two days"; the change after it corrects that.)
- Nothing has been left behind so far. The dry run after #134 went live, on
  9 December, found no private file in the public bucket, so there was nothing
  to move. The clean-up's own logs from 6 to 21 December show no abandoned
  upload on any night.

To do: the proof that it deletes. A run on an empty list says "Deleted 0 ... kept 0" whether the secrets
are right or wrong, so the proof is one throwaway photo: upload it to a loadout,
take it off, and once it is a day old the clean-up's log says "Deleted 1 ...
kept 0".
