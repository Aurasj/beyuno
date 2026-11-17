# Encrypted photo ingress — durable candidate and hosted adapters

Runtime update (17 November 2026): the native Sharp processor is prepared as a compile-disabled Netlify Server pinned to Frankfurt (`fra`), not as a US-region Lambda Function. It uses the same short-lived signed job tickets and Supabase processing broker; it has no SQL/Auth/Storage credentials and is limited to one concurrent job per server instance. No dispatch, upload or photo access is activated by this packaging.

Status: **migration 56 installed and verified by the owner; ingress remains disabled**.
The reported Cloud baseline is 56 migrations, two private buckets and zero users or
objects. No Cloud operations were performed during this frontend/serverless integration.
Production frontend add/replace now uses the encrypted protocol; development retains
the existing local photo transport. The complete Netlify routing, credentials and
separate deployment gates are documented in [Netlify backend integration](beyuno-netlify-backend-integration.md).
Photo-bearing Cloud account deletion remains blocked; physical erasure is not proven.

## Bounded protocol

`scripts/photo-ingress/handler.mjs` exports a Request/Response factory, not an
automatically discovered Netlify Function. It accepts only the Beyuno HTTPS origin,
a Bearer token and exact routes, with no query parameters. Mutations require the
exact Origin header. Same-origin GETs may instead carry Fetch Metadata when the
browser omits Origin; these headers never replace authentication or SQL authorization.
All responses are `no-store`; provider responses and raw errors are never relayed.

1. `POST /api/private-photo/ingress/reserve`: JSON (at most 2 KB) containing a new
   UUID `id`, `total`, whole-original SHA-256 `hash`, ordered chunk `hashes`, expected
   gallery `revision`, `action` (`add`/`replace`) and `slot` (1–3).
2. `PUT /api/private-photo/ingress/<id>/chunks/0` and, only when needed, `/chunks/1`:
   raw `application/octet-stream`. At most 2,500,000 original bytes per request,
   5,000,000 total. Exact chunk lengths and digests must match the reservation.
3. `POST /api/private-photo/ingress/<id>/complete`: no body. Authenticated decrypt,
   full digest verification, unchanged bounded Sharp processing, then the existing
   `createPhotoManagement().mutate()` path for normalized gallery images.
4. `GET /api/private-photo/ingress/<id>`: same user **and Auth session** only;
   exposes state and cleanup classification, never keys or object names. A repeated
   complete request returns the exact committed gallery receipt without reprocessing.
5. `DELETE /api/private-photo/ingress/<id>`: cancel this reservation, fence pending
   work and attempt exact-key cleanup. It never removes a committed gallery photo.

Authentication must verify the bearer with Auth and check the exact live
`auth.sessions` row and account restrictions server-side. Do not adapt the existing
user-only authentication return value by trusting a decoded session claim. Session,
account, lease, expected revision and operation fence are checked again at every
durable write and gallery-function dispatch. No browser signed upload URL is used.

The reservation expires exactly ten minutes after authoritative database creation;
replays never extend it. A processing claim lasts at most 30 seconds and never past
reservation expiry. One active or unresolved reservation per account, ten new
reservations per hour, and thirty valid chunk attempts per reservation bound normal
usage. Production additionally requires gateway/account/IP rate and concurrency
limits **before expensive buffering/authentication**; invalid requests are not
covered by the durable valid-request budget.

## Encryption and persistence

Each reservation has a random 256-bit data key, wrapped with a server-only 256-bit
key-encryption key. AES-256-GCM uses fresh random 96-bit nonces and 128-bit tags.
Authenticated associated data binds version, reservation, user/session, original
size/hash, ordered chunk hashes, gallery revision/action/slot, expiry and chunk
index. A chunk envelope is nonce + ciphertext + tag: at most 2,500,028 bytes.
Keys are absent from browser responses, bundles, Storage metadata and logging.
The wrapped key belongs only in the restricted journal; the key-encryption key
must live in server secrets. Do not prefix its name with `VITE_`.

The key factory accepts an injected Buffer; the runtime loads its server-only KEK
from the validated configuration. Versioned key rotation is not automated; the
deployment/rollback procedure below must retain key availability.
Callers must wipe their original key buffer after constructing the factory and
destroy the factory on shutdown. Buffer zeroing reduces exposure; JavaScript/Sharp
memory handling is not a guarantee of physical memory erasure.

Only encrypted originals enter `private-photo-quarantine`, a separate private
bucket, under opaque per-chunk UUID `.bin` keys. Never use these as profile assets,
gallery handles or peer-photo grants. Plaintext is assembled only in bounded
function memory and passed to the existing Sharp child. No plaintext disk spill,
public URLs, image-CDN route, offline cache or new gallery read API is introduced.
Existing processed JPEG writes and revision/consent checks remain authoritative.

Persist the exact write intent/hash before each immutable, non-upsert Storage PUT.
A lost PUT acknowledgment permits exact-key GET/authentication reconciliation,
**not another PUT**, new key or fresh reservation. Confirmed commits return the
original gallery receipt. A gallery mutation with uncertain outcome becomes
`uncertain`; ordinary requests never rerun it or invoke global photo recovery.

## Cleanup, late writes and deletion

Terminal processing, cancellation and expiration attempt immediate exact-key
removal. The operator-only `reconcile({limit:10})` entry point selects at most twenty
due journal entries, fences expired/abandoned operations and retries cleanup only.
It does not normalize or publish photos, traverse a bucket, start timers or expose
an HTTP recovery route. The prepared scheduled wrapper invokes one reservation
per minute with a database-owned bounded claim; it remains disabled. Continued failure must be
visible as debt/age metrics and operator alerts; never loop on provider uncertainty.

DELETE acknowledgment plus authoritative API absence is named
`acknowledged_absent`, **not physical erasure**. Unknown PUT outcomes retain
`cleanup: uncertain` even after a later 404, because late backend writes remain a
concern. Storage metadata insert/update fencing must serialize with reservation
termination and account deletion using the existing lifecycle gate and exact
journal row locks. This blocks late authorization; it does not independently prove
that a managed Storage backend left no orphan bytes. Retain all exact write intents
and debt until independently approved evidence settles them.

The draft adds quarantine debt to deletion-job scope and captures every dispatched
chunk before invalidating reservations. The shared worker and hosted adapter reject
that debt **before Auth/Storage mutations**, including an account with zero processed
gallery assets. A database retention-state fence also blocks finalization while
quarantine debt exists. No operator evidence bypass or physical-proof flag is exposed.
Destroying a wrapped key, DELETE success, API 404, or an empty gallery is not proof
of physical erasure. Retention, backups and managed-provider evidence remain gates.

## Candidate migration 56 and durable database adapter

Candidate: `supabase/pending-migrations/20261030162412_photo_ingress_quarantine.sql`.
The timestamp was generated with pinned Supabase CLI 2.121.0, then the new file was
moved to pending migrations. The old unversioned draft is a non-executable pointer.
The exact source hash is exported by `scripts/photo-ingress/candidate.mjs`; no live
Dev Mode ledger approval has been expanded beyond 55 migrations.

The candidate checks the exact approved 55-entry ledger (including the 52–55 SQL
hashes), execution role and disabled production publication. It creates the three
private journal/debt tables, private ciphertext bucket, restrictive browser-denial
policies, Storage/processed-write/deletion fences, and two NOLOGIN capabilities:

- `photo_ingress_backend`: only the actor command and narrow maintenance functions.
- `photo_ingress_cleanup`: maintenance only; no actor/gallery RPC or direct table access.

All new functions have closed search paths and revoked PUBLIC/browser/service-role
execution. The only existing routine replaced is `privacy_job`, adding the debt
boolean while preserving its owner, ACL, original scope checks and processed-object
contract. The migration does not create LOGIN credentials, activate features, alter
existing gallery functions, rewrite old receipts or record its own ledger entry.

`database.mjs` parameterizes fixed calls, checks current LOGIN/capability privileges,
TLS, PostgreSQL 17 and the exact installed 56-entry ledger before work. Every actor
operation rechecks the exact live Auth session and existing photo eligibility. Each
mutation takes the existing lifecycle gate and exact journal row lock. Gallery
function calls occur inside the same transaction as the processing/session/fence
checks. Only the committed operation's own revision increment is permitted.

A COMMIT acknowledgment failure poisons that invocation's connection and prevents
all subsequent dispatch. A later invocation can inspect the durable state. Maintenance
may adopt an existing, exact **committed** gallery receipt; it never replays photo
prepare/apply, aborts a global queue or resolves unfinished gallery debt by assumption.
Uncertain gallery operations require explicit operator review of the existing journal.

Cleanup has a database-owned token/20-second lease and at most twenty attempts,
with exponential delay capped at an hour. A batch contains at most twenty reservations;
the prepared scheduled wrapper deliberately requests **one** reservation per minute.
Unknown chunk PUT outcomes remain uncertain even after an API 404. Exhausted cleanup
attempts appear in operator summaries and must be alerted on; no force/evidence bypass
exists. Both capability roles remain unable to mark physical erasure as verified.

## Isolated validation

Run only from the owner terminal in this checkout:

```sh
node scripts/validate-privacy-disposable.mjs --run --ingress56
```

This reuses the existing exact-ID/label/daemon-verified validator. It uses cached
PostgreSQL 17.11.0.004, GoTrue 2.197.0, Storage 1.82.1 and Realtime 2.143.4 images,
an internal uniquely named network, tmpfs database storage, no host ports or existing
volumes, and checks the disposable cluster identity before every SQL dispatch.
It reconstructs all 55 approved migrations and new disposable fixtures, applies
candidate 56 atomically with its ledger entry, and compares every pre-existing
application table's contents (excluding only the new quarantine bucket row).

Seven P56 categories cover RLS/roles, reservation/session/chunks, leases/revisions/
gallery writes, late writes/cleanup debt, deletion/revocation, transaction rollback/
receipt recovery, and simultaneous claims from two independent PostgreSQL sessions.
Storage rows in the SQL test simulate metadata; no image/provider requests occur.
The run must end with `disposable_sql_passed` and `cleanup: verified_removed`.
Record paths are printed by the validator. Never clean resources manually by prefix.

Offline checks:

```sh
node --test tests/photo-ingress.test.mjs tests/photo-ingress-integration.test.mjs tests/hosted-privacy.test.mjs tests/privacy-disposable.test.mjs
npm run build
npm run lint
```

The tests package both actual v2 handlers with Netlify's pinned packager, include
Sharp/native dependencies and its decoder child, prohibit `.env`, local policies,
scenario state and runtime evidence in the bundle, and invoke the packaged bootstrap
with external network prohibited. Real Sharp processes a generated exact 5 MB PNG.
These checks do not prove real Netlify gateway admission, Cloud Auth/Storage behavior,
managed physical erasure, or live scheduling reliability.

## Deployment runbook — source prepared, separate approval required

Migration 56 installation is complete; do not install it again. Use the current
[Netlify backend integration runbook](beyuno-netlify-backend-integration.md) for
restricted LOGIN provisioning, CA/connectivity verification, disabled preview
packaging and later explicitly authorized disposable-account verification.
`netlify/functions` now owns the API and two bounded scheduled entry points.
No enable flags, credentials, scheduler configuration or Cloud settings were changed.
The browser integration includes stable reservation recovery and authenticated gallery
routing; provider delivery, actual gateway behavior and live scheduling remain unverified.

Server-only variables (Functions scope, never printed):

| Variable | Requirement |
| --- | --- |
| `BEYUNO_INGRESS_ENABLED` | Absent by default; exact `owner-approved` only after authorization |
| `BEYUNO_INGRESS_DB_HOST` | `db.exampleprojectrefabc.supabase.co` only |
| `BEYUNO_INGRESS_DB_USER` / `BEYUNO_INGRESS_DB_PASSWORD` | Restricted ingress LOGIN and secret |
| `BEYUNO_INGRESS_CLEANUP_DB_USER` / `BEYUNO_INGRESS_CLEANUP_DB_PASSWORD` | Separate cleanup LOGIN and secret |
| `BEYUNO_INGRESS_DB_CA_FILE` | Absolute path to project DB CA; TLS verification mandatory |
| `BEYUNO_INGRESS_STORAGE_SECRET_KEY` | Privileged modern Storage secret; server-only |
| `BEYUNO_INGRESS_PUBLISHABLE_KEY` | Exact project's publishable key for Auth verification |
| `BEYUNO_INGRESS_KEK` | Cryptographically random 32-byte key encoded as 64 lowercase hex characters |

The provider secret is still broad within Supabase Storage. It is isolated from
browser data and used only through fixed project/bucket/exact-key transports and
SQL fences, but this is not provider-enforced per-key least privilege. Restrict
operator access, deployment/log access and secret scopes; never expose it to the
frontend. A separate provider credential/access review is a launch gate. Netlify
Function-scope environment variables are not a process-security boundary between
functions in the same site; the cleanup code does not read/use the KEK, but platform
secret isolation must not be overstated.

## Read-only operator visibility and failure handling

Only after separate credential provisioning/activation approval:

```sh
node scripts/photo-ingress/operator.mjs --inspect
node scripts/photo-ingress/operator.mjs --inspect <upload-uuid>
```

These perform role/ledger verification and READ ONLY SQL, returning aggregate debt
counts or a selected reservation's state/attempts/expiry. No Auth/Storage requests,
keys, object names or user data are returned. Scheduler timeouts leave a durable
claim that expires; another invocation may retry cleanup under a new token. Unknown
PUTs and unfinished gallery mutations remain operator-review states. Do not manually
remove debt or pretend DELETE/404 is physical evidence. No force-retry CLI exists.

**Release gates:** independently approved managed-erasure evidence, fresh read-only Cloud
verification, restricted credentials/CA/connectivity, actual Netlify/Storage verification, cleanup
monitoring/alerts and an owner-reviewed temporary-original/metadata retention notice.
Ten minutes is the upload lease, not a promise that provider backups or uncertain
objects are physically erased within ten minutes. Photo-bearing Cloud account deletion
remains blocked and full public-beta readiness is not claimed.
