# T-908: test and seed addresses use a reserved domain

- Status: built; held from merging until its live run passes.
- Impact: 2. Effort: half a day. Dependencies: Blake's step below.
- Source: T-899's review of the public record, 16 December 2026.

## What has changed

- Every email address in the seed, the Clerk test-user scripts, the unit tests and the browser specs now uses the
  reserved `example.test` domain (63 addresses in 17 files). The local parts and names are unchanged.

## Decisions

- 16 December 2026, the release lead: test identities do not use a real organisation's domain, even as Clerk
  `+clerk_test` aliases, since plus-addressing implies a real base mailbox. `example.test` first; `example.com` if Clerk
  refuses a `.test` address.
- 16 December 2026, the release lead: the Clerk test users at the new addresses are made only in the Clerk development
  instance, by `infra/dev-db/provision-clerk-test-users.mjs`. Running it reads the API's local settings file, so it
  is Blake's step, or a lane he clears for it. The old test users stay unless he chooses otherwise.

## Open

- Blake's step: the Clerk test users at the new addresses.
- Then the proof: the live specs that sign in with them (the Diary, the living timetable and layout co-editing) on the
  disposable local stack. Merge only after that run passes, since those specs never run in CI.
