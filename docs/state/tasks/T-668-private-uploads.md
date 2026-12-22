# T-668 · Private uploads stay private, and abandoned ones are deleted

- [T-668](../tasks.md) is in progress. #134 (the private bucket) merged on
  9 December 2026. Pull request #280 is the nightly clean-up's half.

## 22 December 2026

#280 is brought up to date with the default branch.

- An upload that was meant for a loadout, and never attached to it, is deleted
  after a day. The clean-up used to delete its record only, so the file stayed
  in the private bucket with nothing pointing at it. It now deletes the file
  first and the record second. When the file cannot be deleted, the record
  stays for the next night, so no file is forgotten.
- The nightly job needs the four `PRIVATE_UPLOADS_R2_*` values as repository
  secrets ([where](../../PRODUCTION.md)). Without them it keeps the records and
  counts them. It loses nothing.
- Nothing has been left behind so far. The dry run after #134 went live, on
  9 December, found no private file in the public bucket, so there was nothing
  to move. The clean-up's own logs from 6 to 21 December show no abandoned
  upload on any night.

To do: the four secrets, the release review, the merge, and a run of the
clean-up started by hand that says how many it deleted and kept.
