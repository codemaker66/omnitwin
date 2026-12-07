# Upload Access Policy

Venviewer upload authorization is scope-first. A signed-in identity is not enough to upload customer or venue assets.

## Policy

- Every upload request must declare a known context and UUID scope.
- Private venue/customer assets use private R2 key prefixes and do not receive permanent public URLs.
- Public URLs are only returned for the explicit `public_marketing` context.
- `venue` uploads require staff, hallkeeper, or admin access to that venue.
- `space` and `loadout` uploads resolve their parent venue before applying the same venue access rule.
- `enquiry` uploads require enquiry ownership or staff/admin access to the enquiry venue.
- Global `asset` catalogue uploads are admin-only.
- `public_marketing` uploads are admin-only and must request `public` visibility explicitly.

## File Safety

The presign API validates:

- declared content type against an allowlist: JPEG, PNG, WebP, PDF
- filename extension against declared content type
- declared content length against type-specific limits
- optional SHA-256 format when supplied

## Storage

Private and public uploads live in different buckets, because R2 cannot keep one prefix of a public bucket private: a bucket's r2.dev URL (or custom domain) serves every object in it to anyone holding the key, and presigned URLs work only on the S3 API endpoint, so a public bucket makes signatures irrelevant.

- `private/…` keys are written to and signed against `PRIVATE_UPLOADS_R2_BUCKET` only. That bucket has no r2.dev URL and no custom domain, so an unsigned request cannot read it. Its token is scoped to that bucket alone and must differ from `R2_ACCESS_KEY_ID`, which also lives in developer `.env` files for splat publishing.
- `public/…` keys (explicit `public_marketing` uploads) go to `R2_BUCKET_NAME`, the publicly served bucket that also holds published splats and capture assets.
- The bucket comes from the visibility and the key prefix must agree with it (`uploadStorageFor` in `packages/api/src/routes/uploads.ts`). There is no fallback: if the private bucket is not configured, private uploads return 503 rather than landing in the public bucket. Production refuses to boot without it.
- Private files are read only through five-minute signed URLs returned by the API (`readUrl`). Clients never build a URL from a file key; the web app has no public bucket base for uploads.
- Reference loadout reads (`GET /venues/:venueId/spaces/:spaceId/loadouts[/:id]`) require venue staff or admin access, and sign only files uploaded into that loadout's own scope. Their photo counts and covers use the same scope.
- Presigned writes sign `Content-Type` as well as `Content-Length`, so the stored type is the declared, allow-listed one. The client sets `requestChecksumCalculation: "WHEN_REQUIRED"`, as the asset clients do: otherwise SDK 3.729+ presigns the CRC32 of an empty body. Responses carrying signed URLs are `Cache-Control: private, no-store`.

Guard tests: `private-upload-storage.test.ts` (routing for every context, the no-fallback refusal, the loadout gates, reads with only the public bucket set), `private-upload-signing.test.ts` (the real presigner's URLs), `reference-loadouts-postgres.test.ts` and `reference-loadouts-private-postgres.test.ts` (the loadout reads on real PostgreSQL), `enquiry-files-postgres.test.ts` (an enquiry's files through the real routes), and the private-upload cases in `env.test.ts`, all in `packages/api/src/__tests__/`.

## Keeping the private bucket private

The code cannot see the bucket's dashboard settings, so these are checked by hand after any change to the bucket or its tokens:

- Cloudflare dashboard → R2 → `omnitwin-private-uploads` → Settings: Public Development URL **disabled**, Custom Domains **none**. Turning either on publishes every private upload. Only the dashboard shows these two settings; no script here can read them.
- The bucket's **Location** is Automatic with **no jurisdiction**. A jurisdiction bucket (EU or FedRAMP) answers only on its own endpoint (`<account>.eu.r2.cloudflarestorage.com`), which the API does not use, so every private upload and read would fail although the API boots. A location hint is fine.
- Its token is `Object Read & Write`, scoped to this bucket only. An `Admin` R2 token reaches every bucket in the account, so no Admin token belongs in a developer `.env`.
- CORS admits only the app's two origins (`PUT`, `GET`, `HEAD`, header `Content-Type`).
- The move script's dry run (below) is the scripted check. Before it lists anything, it requires that the private bucket answers to its own token, and it reports whether the public token can also open it (it must say no). It then counts the `private/` keys in the public bucket, which must be 0 once the move has run.

The public bucket is whatever `R2_BUCKET_NAME` names on the production API; read it there rather than from an example file.

## Moving private uploads out of the public bucket

Before the split, the API wrote private uploads to `R2_BUCKET_NAME` under `private/…` keys. Once the split is live it reads those keys only from the private bucket, so any such object must move there, under the same key, before its link works again. Until it moves, the file shows no picture or link in the app.

Ask for the owner's yes to `--apply` before the deploy, so the window between the deploy and the move stays short. Then, with the production settings injected by Railway so no value is typed or stored:

1. **Wait out the old release's upload links.** A presigned upload link lasts 600 s, so an upload the previous release signed can still arrive in the public bucket up to ten minutes after it stops serving. Start the move no earlier than ten minutes after the new deployment is live and the old one has stopped. Allow longer if a very large upload may still be in flight.
2. **Dry run**, which writes nothing:
   ```sh
   railway run --service @omnitwin/api --environment production -- \
     pnpm --filter @omnitwin/api exec tsx src/scripts/move-private-uploads.ts
   ```
3. **Move**: copy, check, then delete.
   ```sh
   railway run --service @omnitwin/api --environment production -- \
     pnpm --filter @omnitwin/api exec tsx src/scripts/move-private-uploads.ts --apply
   ```
   - Each object is copied under the same key and content type, and its size in the private bucket is checked; only then is the original deleted. An object whose size the provider does not report is kept.
   - At the end the run lists the public bucket again. It exits 1 if any `private/` key remains there, whether one that failed or one that arrived during the run. In that case wait and run it again: a rerun resumes without copying twice.
   - Nothing outside `private/` is touched.
4. **Finish with a dry run that finds nothing**, and record that count.

The output prints counts, and each failed key only as a fingerprint (its shape with every id as `*`, plus a short hash). A full key in the public bucket is a working public link, so never paste one into a session log, a PR or a chat. Record counts only.

**Rolling back.** Never roll the API back past this change once the move has run; fix forward. A pre-split API writes new private uploads to the public bucket again, and it signs every moved file against the public bucket, where none of them is any longer. If a rollback is ever unavoidable, roll forward again as soon as possible and repeat the steps above.

**Deploy order.** The web tolerates a detail response without `readUrl` (it shows the filename), so the web and API may deploy in either order.

Guard test: `move-private-uploads.test.ts`.
