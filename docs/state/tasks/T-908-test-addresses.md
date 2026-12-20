# T-908: test and seed addresses use a reserved domain

- Status: built and proven on a live local stack; in review.
- Impact: 2. Effort: half a day. Dependencies: none.
- Source: T-899's review of the public record, 16 December 2026.

## What has changed

- No test address uses the client's domain any more: in the seed, the Clerk test-user scripts, the unit tests and the
  browser specs, those addresses move to reserved domains. The five Clerk sign-in identities (`+clerk_test`) use
  `example.com`; the others use `example.test`. The local parts and names are unchanged.
- In two unit-test files this change already edits, four test addresses at other real domains move to `example.test`
  too. The venue's own public contact address stays.
- The five Clerk test users have new usernames ending in `-test`, in the provisioning script and the e2e supports,
  because the earlier test users keep theirs and Clerk usernames are unique.

## Decisions

- 16 December 2026, the release lead: test identities do not use a real organisation's domain, even as Clerk
  `+clerk_test` aliases. `example.test` first; `example.com` if Clerk refuses a `.test` address.
- 20 December 2026: Clerk's development instance refused `example.test` ("Email address must be a valid email
  address"), so the five sign-in identities use `example.com`, which is also reserved.
- 20 December 2026, the founder: this lane runs the provisioning script once, after checking the key is a development
  key; the earlier test users stay.

## Proof, 20 December 2026

- The five users were created and verified in the Clerk development instance by
  `infra/dev-db/provision-clerk-test-users.mjs`, which refuses any key that is not a test key.
- On a disposable local stack (PostgreSQL migrated and seeded from this branch, the API and the web app from this
  branch, with no mail, payment or AI keys), the Diary and living-timetable live specs signed all five in through Clerk
  with the new addresses, and each was linked to its seeded user on first sign-in.
- Both specs then stopped at their first case, on assertions about the product, not the addresses: the Diary's
  turnaround line is now rendered hidden, and the API refuses to link a client-owned plan to an event, as it has since
  25 October 2026. Both specs were last changed before those changes.

## Open

- The Diary and living-timetable live specs need updating for those two product changes. They never run in CI.
- Unit tests in 62 other files keep test addresses at real domains: 123 at `test.com`, and a few at `x.com`,
  `b.com` and `example.co.uk`.
