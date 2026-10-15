# Phase 3.1.4A — private profile photo storage and owner management

Historical single-photo phase report. The subsequent owner-approved gallery
extension is documented in [private-photo-gallery.md](private-photo-gallery.md)
(33 migrations, up to three owner-only photos). The later
[bilateral photos and Connections](bilateral-photos-and-connections.md) report
records the separately authorized peer boundary at 36 migrations. The original
Phase A-only conclusions below are historical.

Implemented locally, October 15, 2026. Owner upload, private preview, replacement
and removal are operational. **Peer-photo retrieval and bilateral consent remain
unimplemented and denied at every milestone.** No production publication enabled.

## Files and migrations

Applied additive migrations (both rehearsed with rollback first):

- `20261015050000_private_profile_photos.sql`: private bucket, restrictive browser
  Storage policies, private account/asset/operation tables, backend-only functions.
- `20261015051000_private_photo_storage_fencing.sql`: forward correction granting
  the trusted local postgres connection membership in its backend role, a Storage
  metadata write fence, and activation requiring confirmed Storage metadata.

There are now **32** local ledger entries. The original 30 source files and full
ledger checksum match the pre-phase baseline. The first new migration was not
rewritten after application. No backfill, legacy enrollment, old profile update,
database reset, volume recreation or remote operation occurred.

New server files in `scripts/private-photo/`: `database.mjs`, `storage.mjs`,
`management.mjs`, `migrate.mjs`, `fixtures.mjs`, `acceptance.mjs`. Existing
`service.mjs` extends the Phase P boundary. Sharp/libvips, limits and decoder
children are unchanged. No dependency was added in this phase.

New frontend files: `src/profile/photo-service.ts`, `PhotoManager.tsx`, `photo.css`.
`src/pages/ProfilePage.tsx` embeds the self-contained manager without changing
other profile fields or onboarding. `vite.config.ts` extends the anchored proxy
to the exact processing/self/status routes. Preview has no proxy; LAN clients
remain denied. Existing `scripts/chat-local-fixture.mjs` preflight recognizes only
the two exact new migration identities in addition to the existing ledger entries.
Its fixture creation/cleanup semantics are unchanged.

Tests: new `tests/private-photo-storage.test.mjs` and `tests/photo-service.test.mjs`;
updated processor-only test ledger expectation, proxy contract test and ProfilePage
test mocks. No messaging, disclosure, enrollment, matching or Auth implementation
was changed. Earlier uncommitted work was preserved.

## Private bucket and trust boundary

Bucket `private-profile-photos` has `public=false`, `file_size_limit=5000000` and
`allowed_mime_types=['image/jpeg']`. Storage RLS remains enabled. Restrictive
policies deny anon/authenticated operations for this bucket even if a future broad
permissive policy exists. No browser upload/read/sign/list policy was introduced.
No Realtime publication or public view was added for photo state.

The local service obtains the existing local Storage `SERVICE_KEY` in memory from
the exact project-labelled Docker container through the existing verified local
Docker socket. It never prints or persists the key, reads a backup, accepts a
remote endpoint, places credentials in arguments or passes them to the decoder.
This is a broad trusted Storage credential, **not** a claim of bucket-scoped RLS:
service keys bypass RLS. The fixed adapter permits only this bucket, strict
server-generated UUID `.jpg` keys, no upsert and no user-selected URLs. Frontend
requests never supply an owner ID or object path. Production credential/service
deployment remains a separate security review.

Storage bytes are managed through the Storage API. No SQL deletion of
`storage.objects`, object copying into Git, or raw browser upload was used.
[Supabase explains the metadata/physical-object distinction](https://supabase.com/docs/guides/storage/schema/design)
and [service-key bypass](https://supabase.com/docs/guides/storage/security/access-control).

The SQL role `photo_storage_backend` is NOLOGIN, NOINHERIT, NOBYPASSRLS, with private
schema usage and EXECUTE only on the narrow photo functions. It has no direct
photo-table grants and no browser/client role membership. The fixed local Docker
SQL helper connects as the trusted local postgres owner then SET ROLEs for these
calls. This local process has Docker/admin capability; it is not a production
least-privilege credential deployment. Only postgres receives the role membership.
All new tables have RLS, no client policies, and explicit grant revocation for
anon/authenticated/service_role/matching worker. SECURITY DEFINER functions have
fixed empty search paths and qualified statements; default PUBLIC EXECUTE revoked.

## Data model

`private.photo_accounts`: one lazy-created row per participating owner, monotonic
revision and nullable active asset. No rows are created for the protected accounts.

`private.photo_assets`: immutable asset identity, owner, originating request,
random server-generated object key, SHA-256 normalized-content hash, byte size,
state (`staged`, `active`, `retired`, `deleted`), cleanup request and creation time.
One active asset per owner is enforced by a partial unique index; composite owner
foreign keys prevent another owner's asset becoming the active pointer. Asset
keys are unique and never overwritten or reused for replacement.

`private.photo_operations`: `(owner, request_id)` primary key, action, request
hash, expected revision, state, durable result and completion time. The request
hash binds action, revision and original upload bytes; normalized hashes separately
verify persisted bytes. A partial unique index permits one unfinished operation
per owner. Original committed receipts are returned without replaying mutations.
Reusing an ID with different content/action/revision is a conflict.

Foreign keys use RESTRICT so user erasure cannot silently orphan objects or erase
receipts. Retention periods and account-erasure implementation are deferred; no
automatic retention/deletion policy was invented. Active object replacement and
removal delete bytes while preserving the private operation/asset evidence.

## Authorization and endpoints

Same approved listener `127.0.0.1:55330`, exclusive bind with no fallback port.
Service CLI remains:

```powershell
node .\scripts\private-photo\service.mjs --local-photo-processing
```

Start Vite normally in another terminal to use My Profile on `http://localhost:5173`
or `http://127.0.0.1:5173`. These are developer integration commands, not the owner
acceptance workflow below. No service is left running by automated tests.

Routes (all require authorization; none take query parameters):

| Route | Behavior |
| --- | --- |
| POST `/api/private-photo/process` | Existing transient normalized-byte response; no persistence |
| GET `/api/private-photo/status` | Own revision, `has_photo`, `cleanup_pending` only |
| GET `/api/private-photo/self` | Own current authorized JPEG bytes, or denial |
| PUT `/api/private-photo/self` | Normalize original input, then upload/replace |
| DELETE `/api/private-photo/self` | Remove own active asset and confirm cleanup |

PUT/DELETE require an UUID `Idempotency-Key` and numeric `If-Match` revision. No
path/owner/filename payload, multipart or JSON management body is accepted.
Other routes, including peer routes, are denied. Only the exact three paths are
proxied to the fixed target by Vite. Non-loopback proxy clients fail closed.

Supabase identity is verified server-side before work and before success. Database
authorization also requires the existing `private.disclosure_profile_eligible`:
confirmed non-anonymous undeleted/unbanned account, adult completed profile, present
unrestricted safety record. Missing, suspended, deletion-pending and safety-excluded
states fail closed. This reuses eligibility without requiring or changing disclosure
enrollment. Enrollment, matching participation and photo sharing are independent.
SQL ownership arguments originate only from verified server identity.

Every relevant SQL call takes the existing global lifecycle/admission gate. Activation
rechecks eligibility; self delivery checks eligibility, current active asset,
length/hash and revision again after Storage I/O and Auth verification. A successful
read is admitted at that final database check. Later removal/restriction cannot
recall already admitted/delivered bytes; no claim of byte recall is made. There is
no lock held across decoding or network delivery. Auth uses Supabase's current
JWT/session behavior; this does not implement a new JWT revocation system.

Mutation requests require an allowlisted Origin. Same-origin browser GET fetches
normally omit Origin, so GET alone also permits allowlisted Referer plus
`Sec-Fetch-Site: same-origin`. This is additional browser protection, not identity.
Cookie authentication and CORS permission remain absent. Local Host/socket checks,
header/body deadlines and binary-size enforcement remain active.

All responses are no-store, private, nosniff, same-origin resource policy. The
frontend uses authenticated fetch and transient blob URLs, not signed Storage URLs.
Preview URLs are revoked on refresh, mutation, failure and unmount. Central auth
loss unmounts My Profile. Focus refresh verifies access again; no polling added.
Already downloaded bytes can be retained by a client and cannot reliably be erased.

## Transaction, retry and cleanup protocol

1. Stream/cap the original at decimal **5 MB**, decode in the existing bounded
   child, validate JPEG/PNG/WebP content, strip metadata and normalize to JPEG.
2. `photo_prepare` acquires the global gate, authorizes the owner, checks revision
   and durable request identity, then reserves a private staged asset. No upload
   occurs without an authoritative journal entry. Staged assets are never readable.
3. The backend uploads only normalized bytes to its generated key with no upsert.
   It reads the object back and verifies content hash before activation.
4. `photo_apply` reacquires the gate, authorizes, checks current operation/revision
   and confirmed matching Storage metadata. In one transaction it retires the old
   asset, activates the new one (or clears the pointer), increments revision and
   records an immutable result in `cleanup` state.
5. The service deletes only journal-owned retired keys through the Storage API,
   checks exact-object absence, marks each debt cleared, then commits the receipt.
   Removal cannot report success until cleanup is confirmed. If deletion fails,
   the owner loses access to the old image immediately and durable cleanup remains.
6. A lost activation acknowledgment calls `photo_abort`. If activation committed,
   this returns the applied outcome and completes cleanup; it never deletes the
   new active asset. Otherwise it marks the pending operation `aborting` and its
   staged object `retired`, then attempts cleanup. Failed requests cannot restart
   with the same ID. A committed retry cannot restore a removed image.

`photo_storage_guard` on Storage metadata takes the same gate and allows a new
photo object only for a currently staged/pending journal entry. Renaming/moving a
photo object is prohibited. Delayed metadata commits after abort therefore fail.
Storage timestamp-only bookkeeping updates remain permitted. Normal Storage
backend rollback/cleanup remains responsible for its own physical write failures.

The fixed service binds before startup recovery and admits no requests until the
bucket check and recovery finish. Interrupted pending operations are aborted;
applied cleanup is finished. Unresolved Storage/DB errors stop startup. During
runtime, uncertain mutations emit only `private_photo_operation_unconfirmed` and
return a generic error; own status exposes cleanup pending. No background scheduler,
global object-list/delete endpoint or broad cleanup exists. Clients can retry the
same request or reload authoritative state before a fresh action.

| Failure | Persistent evidence | Recovery |
| --- | --- | --- |
| Decode fails | No new journal/object | Correct file, new action |
| Upload fails/lost acknowledgment | Reserved key, pending/aborting operation | Abort, fence late metadata, exact API deletion |
| Crash after upload before activation | Staged object, no active pointer | Startup abort and exact cleanup |
| Activation committed, reply lost | Applied result, cleanup journal | Finish cleanup; return original receipt |
| Delete fails | Inaccessible retired key, unfinished cleanup | Retry/startup cleanup; no false success |
| Different concurrent replacement | One pending-owner winner | Conflict; reload before fresh action |
| Startup recovery fails | Journal retained, no listening readiness | Investigate sanitized failure; no reset/restore |

Global HTTP single-flight admission remains; reads have a total budget of 60
requests/minute and mutations/normalization at most 10/minute across the local
service. No unbounded queue is created. These local limits are deliberately small.
Database fencing protects independent backend sessions as well as HTTP requests.

## Verification evidence

Final unique checks: **139 passed, 0 failed, 0 skipped/canceled**:

- **121** processor, proxy, photo transport, profile, chat progress/disclosure and
  acceptance-diagnostic unit/HTTP regressions.
- **17** database/Storage/real-browser integration checks, including the parent
  suite. Real mobile Chromium signs in only a new fixture account, uses My Profile
  through Vite, uploads, refreshes the page, replaces, removes, verifies malformed
  errors and preview clearing after forced authorization denial, and logs out.
- **1** existing processor-only real Auth integration regression after Storage
  integration (only its ledger expectation changed from 30 to 32).

Tests prove normal stored JPEG MIME and EXIF/GPS/ICC removal; anonymous, direct
raw upload, read, update, delete, sign and list denial; owner/peer isolation; no
peer access even with persisted Level 4 counts and fixture enrollment; unchanged
general disclosure response allowlist; private SQL function/table permissions;
idempotent replay; aborted late writes; two independent reservation sessions;
two full concurrent replacements; lost upload and commit acknowledgments;
durable deletion failure/retry; pre-activation crash recovery and scoped cleanup.
The cleanup harness rejects mismatched fixture-owner arrays before the first
Storage deletion and rechecks provenance before deleting private metadata.
The delayed-write race uses genuine independent transactions with bounded waits.
No deadlock or serialization failure was detected in those final race checks.

TypeScript, lint, production build and `git diff --check` passed. Existing warning:
unused `privateClient` in `tests/rpc-security-test.mjs`; existing Vite >500 kB
chunk/timing notices and Git CRLF notices remain. No new lint warning remains.

Earlier runs are not concealed as passes: local postgres initially could not SET
ROLE, corrected in the second additive migration; a Storage DELETE with RLS can
return 200/empty rather than an error, so tests now assert no effect; fixture safety
edits needed the existing monotonic clock; browser cold navigation needed DOM-ready
waiting. One mistakenly parallel test launch collided at 55330 and was rerun
sequentially. A milestone test originally ran after irreversible safety closure;
it was reordered before safety testing, preserving the existing no-reopen rule.
Final runs listed above all passed.

Final aggregate comparison to the pre-phase baseline:

- Six full Auth rows **including timestamps** unchanged; all protected profile,
  preference, legal, safety, participation and input-history groups unchanged.
- Additional Auth identity and interests/enrollment/notice/session/event/receipt fingerprints match
  before/after each integration run; no protected account was enrolled or given
  a photo. Strict equality remains active, without timestamp exceptions.
- Original 30 ledger/source checksums unchanged; 32 applied migrations total.
- One intended private bucket; **zero objects, photo accounts/assets/operations,
  and active synthetic fixture scopes** after tests.
- Zero non-synthetic release receipts; unrelated SQL functions unchanged. Matching
  publication remains synthetic-only, with no new scheduler or activation path.
- The actual Storage credential was checked in memory against built frontend JS:
  no match. No secret value or private account identifier was printed.

## Limitations and deferred work

No bilateral consent, peer endpoint, signed URL, photo reveal or enrollment UI
change was implemented. Phase B must bind approvals to immutable asset IDs and
recheck lifecycle, enrollment, both consents and current versions at delivery.

Phase P's native resource limits remain: V8 heap is not a hard native RSS cap,
and child processes are not an OS sandbox. Production requires OS isolation,
credential scoping, abuse controls and deployment review. Chaos testing Storage
itself during disk failure/container death, filesystem forensics, antivirus and
all possible native decoder exploits were not performed. API absence/journal
cleanup is verified; this is not proof against every Storage-internal physical
orphan after a backend crash. There is no new production readiness claim.
Normal Supabase Auth audit events from synthetic logins can remain under the
existing audit policy; no audit-log purge was introduced. Fixture users, their
sessions, photo metadata/objects and application scopes are cleaned by exact scope.

LAN photo management is intentionally blocked. A missing local media process
produces a safe unavailable state. This UI has no caching/polling system or
instantaneous remote erasure promise. Retention and whole-account erasure remain
unapproved dependencies; RESTRICT foreign keys make that explicit.

No private backup, Cloud, deployment, Docker/network/port reconfiguration, Git
commit/push or next phase was accessed/performed.

## One bounded owner acceptance workflow

Keep the existing local Supabase stack running. **Stop your manually launched
Vite/photo service first** so 5173 and 55330 are free. The workflow uses the
already installed Chromium, opens only loopback project services, creates only
fresh provenance-registered synthetic accounts, runs the 17 integration checks
above and cleans up its exact objects/records. It starts and closes its own Vite
and photo listener. No credentials or personal photo input is required.

```powershell
# Run from the repository root.
node .\scripts\private-photo\acceptance.mjs --local-synthetic-private-photo acceptance
```

Expected: **17 passed, 0 failed/skipped**, with full protected-row, 32-migration
and exact Storage/fixture cleanup confirmation. The browser test is headless;
no manual browser URL or account selection is needed. The owner CLI was not
executed automatically; its command guard was unit tested, and underlying
automated checks were executed directly as described above.

If any preservation/cleanup check fails, retain the sanitized failure and stop.
Do not restore Auth timestamps, reset Supabase, run broad cleanup or rerun until
the failure is understood. Port conflicts fail instead of selecting another port.

Stop after Phase 3.1.4A. Phase 3.1.4B requires separate approval.
