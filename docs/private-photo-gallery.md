# Phase 3.1.4A.1 — secure private gallery

Later implementation: [bilateral photos and Connections](bilateral-photos-and-connections.md)
adds separately authorized conversation delivery. The Phase A.1 evidence below
describes the owner-only boundary at that earlier checkpoint.

Implemented locally. A profile may have **zero to three** owner-only photos, one
primary whenever nonempty, and an explicit persistent order. Bilateral consent
and peer delivery remain absent/denied, including at Level 4. Matching eligibility,
onboarding requirements and processing limits are unchanged.

## Inventory

Added:

- `supabase/migrations/20261015060000_private_photo_gallery.sql`.
- `scripts/private-photo/gallery-migrate.mjs`, `gallery-acceptance.mjs`.
- `tests/private-photo-gallery.test.mjs`, `private-photo-gallery-order.test.mjs`,
  `photo-gallery-service.test.mjs`.
- This document.

Modified:

- `scripts/private-photo/database.mjs`: three explicit backend function signatures.
- `scripts/private-photo/management.mjs`: gallery status, slot reads and admission
  through the existing journal; existing recovery/debt protocol retained.
- `scripts/private-photo/service.mjs`: slot header, bounded metadata requests,
  gallery route, safe fixed-category diagnostics. Same local listener/Auth checks.
- `scripts/private-photo/fixtures.mjs`: fingerprint gallery state and remove exact
  fixture memberships/changes in FK-safe order after exact Storage deletion.
- `scripts/chat-local-fixture.mjs`: recognizes the exact additional migration;
  retains strict total-ledger, six-account and provenance checks.
- `src/profile/photo-service.ts`, `PhotoManager.tsx`, `photo.css`: gallery transport,
  fail-closed preview lifecycle, accessible three-slot controls and layout.
- `vite.config.ts`: exact gallery path added to the existing fixed-target proxy.
- `tests/private-photo.test.mjs`: updated exact proxy contract.
- `tests/private-photo-local.test.mjs`: expected migration count is now 33.
- `tests/private-photo-storage.test.mjs`: expected count 33 and current UI selectors;
  existing single-photo backend, faults and preservation assertions retained.
- Historical photo documentation points to this current phase.

No dependency, processing decoder, Auth/disclosure function, profile column,
matching algorithm, bucket policy, Docker setting, port or environment file changed.
No existing work was discarded, staged, committed or pushed.

## Migration and legacy compatibility

The additive migration was rehearsed with `ROLLBACK`, then applied to verified
local project `dating-app` / `desktop-linux`, using named PostgreSQL volume
`supabase_db_dating-app` at `/var/lib/postgresql/data`. There are **33 migrations**.
The original 32 source files and ledger checksum are preserved. No existing user,
photo or operation rows are backfilled or rewritten by the migration.

Prior assumptions were one active asset per owner, `photo_accounts.active_asset`
as the only member, and scalar preview state. The account pointer is now the primary
asset. The old unique-active-owner index is replaced by bounded memberships plus
deferred consistency constraints. Existing single-photo routes still read/replace/
remove the current primary, preserving the original receipt format. Historic
committed receipts are returned unchanged and never replayed against new state.

An existing single photo with no membership rows projects as slot 1, position 1,
primary. Read-only access does not materialize it. Only a subsequent authorized
owner mutation adds its membership while preserving that asset and prior receipt.
This was tested using a newly created synthetic legacy-shaped record, not an edit
to a protected user. The actual pre-phase database had no photo records/objects.

## Database invariants

New private tables:

| Entity | Keys and purpose | Access/lifecycle |
| --- | --- | --- |
| `photo_gallery_items` | `(user_id, slot)` PK; slot 1–3; unique immutable asset reference; owner/asset composite FK; position 1–3 with deferred `(user_id, position)` uniqueness | Current gallery membership; deleted on authorized slot removal; no browser/backend direct table grants |
| `photo_gallery_changes` | `(user_id, request_id)` PK and FK to existing operation; validated gallery action and bounded details | Immutable-in-normal-API extension of the existing durable journal; no new independent execution system |

Both have RLS enabled and explicit revocations from PUBLIC, anon, authenticated,
service_role, matching worker and photo backend. New SECURITY DEFINER helpers use
fixed empty search paths and qualified statements; PUBLIC EXECUTE revoked. Only
the existing NOLOGIN photo backend role can call the three new entry functions:
`photo_gallery_status`, `photo_gallery_read`, `photo_gallery_prepare`. Internal row
projection and constraint helpers are not executable by browser/backend roles.
No public RPC, Realtime table or browser Storage grant was added.

Deferred consistency triggers on gallery memberships, accounts and assets enforce:

- At most three active photos: three bounded unique slots, exactly accounting for
  all active assets. A fourth active asset without membership cannot commit.
- Exactly one primary for a nonempty gallery: the single account pointer must
  reference an active member belonging to that owner. An empty gallery has no
  primary. The explicit unchanged legacy-single case is allowed.
- Positions are unique and contiguous `1..N`; assets cannot occupy multiple slots.
- Owner IDs cannot be changed through the triggered tables.

Statement gates run before row locks on membership/account/asset writes. All
admission and application functions use the existing global lifecycle gate. This
keeps safety state changes and competing backend sessions serialized consistently.
Deferring ordering constraints permits atomic swaps without temporary-order tricks.

## Operations and concurrency

The existing per-owner revision, one-pending-operation index, request ID/hash,
prepared assets, durable result receipts, Storage write fence and cleanup journal
remain authoritative. The new change row records the gallery intent for the same
operation. Add/replace use the existing journal's `put` transport class; remove,
primary and reorder use its no-image `remove` class, with their distinct gallery
intent stored privately. They do not call the legacy single-photo removal branch.

- **Add:** reserve an empty slot; first becomes primary; append at the end.
- **Replace:** swap only that slot's immutable asset; primary status/order remain.
- **Remove:** retire/delete only that image; compact positions. If primary, choose
  the remaining member with lowest `(position, slot)` deterministically.
- **Primary:** change only the primary pointer, without changing order or bytes.
- **Reorder:** require an exact permutation of current slots, no missing/duplicate/
  unknown entries; update all positions atomically, preserving primary designation.

Preparation checks the current gallery and expected revision while gated; application
rechecks revision, capacity, membership and confirmed Storage metadata. The entire
active gallery/primary/order and receipt update is transactional. The gate and
pending-owner uniqueness ensure one winner when two sessions compete for the last
slot or submit primary/reorder operations at the same revision. No locks are held
during decoding or Storage network I/O.

Retries bind action, slot/order, bytes and revision. A committed retry returns its
original receipt without changing the current gallery. Old removed/replaced assets
cannot be resurrected. Interrupted uploads and lost acknowledgments use the original
abort/fence/recovery paths. Applied cleanup debt remains durable; failed Storage
deletion cannot silently report successful cleanup. Metadata-only operations have
no object debt but use the same atomic receipt/fencing protocol.

The existing Storage fence permits new object metadata only for a staged/pending
asset. Original paths are never reused or client-selected. Successful replacement/
removal deletes retired keys via the Storage API, verifies exact-object absence,
then clears debt. No SQL object deletion or broad bucket cleanup was introduced.

## HTTP and privacy boundaries

Same listener `127.0.0.1:55330`, Supabase `http://127.0.0.1:55321`; no new ports.
The explicit service command remains
`node scripts/private-photo/service.mjs --local-photo-processing`.

The Vite proxy matches only `/api/private-photo/(process|self|status|gallery)` with
anchored boundaries and a fixed loopback target. Non-loopback proxy clients are
denied. Preview has no proxy. Origin/Referer/Fetch-Metadata, Host, Bearer Auth,
no-CORS/no-cookie, request deadlines and no-store protections remain active.

| Request | Owner-only behavior |
| --- | --- |
| GET `gallery` | Revision, cleanup state, ordered `{slot, position, primary}` descriptors |
| GET `self`, `X-Photo-Slot: 1..3` | Currently authorized owner's bytes for that slot |
| POST `self`, slot header | Add a normalized image to that empty slot |
| PUT `self`, slot header | Replace only that slot |
| DELETE `self`, slot header | Remove only that slot |
| PATCH `self` | At most 1024-byte JSON: `{action:'primary',slot}` or `{action:'reorder',order:[...]}` |

Every mutation requires the existing UUID idempotency key and expected revision.
Unknown fields, arbitrary user IDs/paths, invalid slots and non-permutations are
rejected. Original `process`, `status`, and no-slot single-photo requests remain
compatible. All peer routes and query-selected owners are denied. No object key,
asset UUID, owner UUID, hash or signed URL appears in gallery responses.

Server identity is verified through local Supabase Auth. The existing adult,
completed-profile, confirmed and unrestricted safety eligibility function remains
in force; missing/suspended/deleting/excluded state fails closed. No matching or
disclosure enrollment requirement was added for owner photo management. Private
delivery rechecks current slot identity/hash/revision and Auth/eligibility after
Storage I/O. General profile/disclosure responses do not include gallery data;
Level 4, missing enrollment and withdrawn enrollment never grant peer access.

The broad local Storage credential remains server-memory-only, and client table
access remains denied; this is not a claim that service-role credentials are
bucket-scoped. The frontend uses authenticated fetch and temporary blob URLs.
Partial/failed gallery loads return no previews, and a final gallery revision check
rejects mixed versions. All URLs are revoked on refresh, mutation, auth failure or
unmount. Already delivered bytes cannot reliably be recalled from another device.

Processing is unchanged: **5,000,000 original bytes per file**, JPEG/PNG/WebP only,
actual decode, EXIF/GPS/metadata stripping, pixel/dimension bounds, normalized JPEG,
single-flight decode, bounded child lifetime and existing request/rate limits.
No HEIC, browser conversion or 15 MB expansion. No matching/profile-completion
requirement changed and no enrollment/consent is inferred from uploading.

## My Profile

Three labelled slots show only private owner previews. Primary is visibly labelled.
Users can add/replace/remove a selected slot, choose primary, and move photos earlier/
later with keyboard-accessible buttons. Controls are disabled during a mutation;
an indeterminate progress element and status text describe work without inventing
an upload percentage. Errors clear all previews and preserve the exact retry request;
Reload discards that request and obtains authoritative current state. Focus refresh,
sign-out and account-key isolation retain the existing privacy behavior.

The grid has mobile/desktop layouts, visible focus states and no motion. No new demo
route or production mock images were added; the existing real-profile acceptance
infrastructure demonstrates the feature more effectively using synthetic images.

## Verification

Final executed unique checks: **164 passed, 0 failed, 0 skipped/deferred in those
targeted runs**:

- 100 frontend/transport/profile/chat/progress/diagnostic unit regressions.
- 29 existing processor and loopback HTTP security tests.
- 16 gallery SQL/HTTP/mobile+desktop browser checks, including the parent suite.
- 1 focused SQL check covering all six order permutations.
- 17 prior single-photo Storage/Auth/browser regression checks.
- 1 processor-only real Auth regression.

The gallery tests cover 0–3, fourth rejection (including direct privileged SQL that
must fail constraints), every-slot replacement, deterministic primary deletion,
persisted order/primary, genuine independent-session last-slot and metadata races,
stale revisions, receipt replay, interrupted uploads, lost acknowledgments, deletion
outages, legacy non-destructive handling, grants, owner/peer isolation, direct
Storage denial, Level 4/missing/withdrawn enrollment, real profile controls, auth-loss
preview clearing, logout and mobile/desktop overflow checks. The existing decoder
tests cover malformed, truncated, oversized, metadata-rich and bomb-like inputs.
Expired-session denial/cancellation is covered at the mocked Auth/transport boundary;
no protected account was authenticated or had its token lifetime changed.

The test harness advances its injected HTTP rate-window counter between groups,
preserving production rate limits. That counter does not affect database, Auth,
conversation, publication or timezone clocks. The existing fixture bootstrap still
uses its established private synthetic publication clock and provenance protocol.

Earlier nonfinal runs: the unapplied migration rehearsal found a reserved-word
syntax issue, corrected before successful rehearsal/application. An HTTP UUID
validation typo rejected valid requests and caused dependent checks to fail; it
was fixed. A browser test used the unchanged photo count as a completion signal
and could reload during a pending reorder. SQL permutation testing passed; waiting
for `aria-busy=false` fixed the browser test. Fixtures were scoped and cleaned in
failed runs. One initial backend-only run intentionally deferred the browser check;
the final browser-enabled run actually executed it. These are not counted as passes.

TypeScript, lint, production build and diff checks passed. Existing unrelated
`privateClient` unused warning, >500 kB Vite chunk/timing notices and Git line-ending
notices remain. No new lint warning remains.

## Preservation and limitations

Before/after full protected fingerprints include all six Auth rows (timestamps
included), profile/preference/legal/safety/participation/history, Auth identities,
interests and disclosure records. All matched. The migration additionally compares
all pre-existing photo records without backfilling. Historical migration source and
ledger checksums, Storage bucket/policy configuration and unrelated SQL function
definitions remain unchanged. Final synthetic user/gallery/object scopes are empty;
the intended private bucket remains. Matching remains synthetic-only with no
production release enabled. Ordinary Auth audit retention is unchanged; no audit
log purge was introduced.

Existing Phase P/A limits remain: native libvips memory lacks an OS-enforced hard
RSS cap; the Node/Docker backend credential model is local development infrastructure,
not approved production hosting. Storage-internal disk/container crash forensics,
large-load/fuzzer campaigns and remote deployment remain deferred. Normal Auth JWT
semantics apply. Retention/whole-account erasure is unresolved; RESTRICT FKs prevent
silent orphaning. No bilateral consent or peer media gateway is implemented.

No protected record, existing backup, Docker/network configuration, Cloud project,
Git history or unrelated roadmap phase was modified/accessed.

## One owner acceptance workflow

Keep local Supabase running. Close manually launched Vite/photo services so the
existing ports **5173 and 55330** are free; conflicts fail without choosing another
port. The harness uses the existing Chromium, creates fresh synthetic users only,
runs the full 16-check gallery workflow and removes exactly their objects/records.
It verifies protected-row equality and starts/closes its own local listeners.
No personal photograph, account ID or credentials are supplied by the owner.

```powershell
# Run from the repository root.
node .\scripts\private-photo\gallery-acceptance.mjs --local-synthetic-private-gallery acceptance
```

Expected: **16 passed, zero failures/skips**, plus sanitized confirmation of full
protected preservation, 33 unchanged migrations and exact gallery/Storage cleanup.
The real browser component is headless and includes mobile and desktop widths;
no additional browser URL is required. The owner CLI was not executed automatically;
its parser was unit tested and the automated test files were run directly.

If preservation or cleanup fails, stop and retain the sanitized failure. Do not
reset, restore timestamps, run broad cleanup or retry until the cause is understood.
Stop after Phase 3.1.4A.1; bilateral reveal requires a separate phase.
