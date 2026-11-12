# Real Edge integration — controlled handoff, 10 November 2026

Local implementation only. No deployment, secret upload, migration, business SQL,
activation, schedule, Cloud Auth change or protected-runtime operation was performed.
The smoke functions already accepted by the owner remain unchanged. The following
real functions have different names; deploying them requires separate approval.

## Implemented contracts

`routing.mjs` normalizes the documented `/function-name/...` hosted transport and
public `/functions/v1/function-name/...` paths using project/component constants
compiled into the entrypoint. Transport Host/Forwarded headers are discarded.
Caller Origin, JWT, session checks and request bodies remain subject to the original
ports. A browser-controlled header is never deployment identity or authorization.
GET `/health` is metadata-only and reads no environment variable or credential.
Business routes have a compile-time fuse as well as the existing runtime flag,
operator token or browser Auth checks, restricted SQL roles and database seals.
A disabled build cannot become active through environment changes.

Readiness is an explicit separate build mode, still compiled business-disabled.
POST `/readiness` requires an individual 64-hex bearer, expiry no more than 30 minutes
in the future, no browser Origin and empty input or exactly `{}`. It opens one
strict-CA/SNI/SCRAM Session Pooler connection on port 5432, checks all fifteen LOGIN
assertions, the exact private capability allowlist, source-pinned ledger and
`SET LOCAL ROLE`, then ROLLBACK/disconnect. No business RPC, Auth admin or Storage
request is reachable. Failure stops without driver replay or repeated cleanup.
Expected result: `EDGE_CONNECTION_READONLY_VERIFIED`; never count a timeout as pass.

Matching keeps the existing durable claim/generation/lease/fairness/result checks.
The solver alone runs on Netlify, using only an Ed25519 PUBLIC verification key,
anonymized weighted graph and a signed 30-second request. Supabase retains the
private key. Exact version, request ID, graph hash, bounded 128 vertices/8,128 edges,
valid unique graph edges, response size and result/oracle checks are mandatory.
There is one network request, no transport retry. Bounded instance-local nonce
rejection reduces repeated compute; it is NOT global replay deduplication across
Netlify instances. Replayed responses cannot match a new request ID, and only SQL
leases/fences authorize durable mutations. Signed replays may consume compute on
another instance during their 30-second life; platform IP/domain rate limits and
quota monitoring remain necessary, never a source of matching authority.

A future unpublished solver draft is supported only when the compiled Edge endpoint
pins that exact 24-hex draft URL and Netlify's trusted context confirms the exact
site/deploy and `published:false`. Request headers cannot select an endpoint. The
canonical production URL remains the default; no draft or production was changed.

Frontend signup/onboarding/preferences/messages/progress/disclosure/decisions/
Connections still use their existing Auth/RLS/RPC contracts, not operator Edge
endpoints. Private Realtime is unchanged. Gallery requests preserve the existing
same-origin `/api/private-photo/{status,gallery,self,peer,peer-gallery}` contracts
through exact optional Netlify proxy rules in the separate candidate. Unknown APIs
and upload paths stay denied. No root route, frontend screen or service worker was
changed in this pass. Production routing is not applied by preparing a candidate.

## Credential boundary and exact secret names

`secret-contract.json` in the candidate is the authoritative names-only inventory.
Its database keys are:

| Function | Physical LOGIN → capability | Database environment keys |
|---|---|---|
| matching | `beyuno_matching_login` → `matching_contract_worker` | `BEYUNO_MATCHING_{HOST,PORT,USER,PASSWORD,CONNECTION_MODE}` |
| gallery | `beyuno_photo_login` → `photo_storage_backend` | `BEYUNO_PHOTO_{DB_HOST,DB_PORT,DB_USER,DB_PASSWORD,DB_CONNECTION_MODE}` |
| cleanup | `beyuno_ingress_cleanup_login` → `photo_ingress_cleanup` | `BEYUNO_INGRESS_{DB_HOST,DB_PORT,CLEANUP_DB_USER,CLEANUP_DB_PASSWORD,DB_CONNECTION_MODE}` |
| push | future `beyuno_push_login` → `push_delivery_backend` | `BEYUNO_PUSH_{DB_HOST,DB_PORT,DB_USER,DB_PASSWORD,DB_CONNECTION_MODE}` |
| privacy | future `beyuno_privacy_login` → `account_privacy_backend` | `BEYUNO_PRIVACY_{DB_HOST,DB_PORT,DB_USER,DB_PASSWORD,DB_CONNECTION_MODE}` |
| email (optional sixth) | future `beyuno_safety_email_login` → `safety_email_backend` | `BEYUNO_EMAIL_{DB_HOST,DB_PORT,DB_USER,DB_PASSWORD,DB_CONNECTION_MODE}` |

Connection usernames are the physical LOGIN plus `.exampleprojectrefabc`, host
`aws-1-eu-central-1.pooler.supabase.com`, port5432, database postgres, mode session.
The reviewed CA is PUBLIC and compiled/pinned (PEM SHA256
`700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7`).
Do not upload a private TLS key, admin connection, VITE database secret or raw URL.

Readiness needs only that component's database keys and
`BEYUNO_EDGE_<COMPONENT>_READONLY_{TOKEN,EXPIRES_AT}`. It needs no Storage/Auth admin,
VAPID, solver, mail-provider keys or business flags. Recommended first credential
stage is MATCHING ONLY, not all credentials together. Existing private configs
remain owner-controlled; none was loaded for local tests or artifacts.

**Supabase secrets are project-wide, not per-function isolation.** Code reads only
allowlisted component names and never default `SUPABASE_SERVICE_ROLE_KEY`/
`SUPABASE_DB_URL`. This does not prevent another trusted function or compromised
function runtime from reading project secrets. Supabase also injects broad default
keys. Owner approval of this managed-project trust boundary is required before ANY
restricted credential upload. Never describe code allowlists as a vault boundary.
See [official secrets documentation](https://supabase.com/docs/guides/functions/secrets).
The [routing documentation](https://supabase.com/docs/guides/functions/routing)
supports function-name-prefixed paths; smoke acceptance established the actual
transport-origin rewrite. Neither public URL nor Origin authorizes operator work.

Future business keys, NOT approved for upload/activation now:

- Matching: `BEYUNO_MATCHING_ENABLED`, `BEYUNO_MATCHING_PUBLICATION_ENABLED`,
  `BEYUNO_EDGE_MATCHING_TOKEN`, `BEYUNO_EDGE_SOLVER_MODE`,
  `BEYUNO_EDGE_SOLVER_PRIVATE_KEY`. Netlify receives only
  `BEYUNO_SOLVER_PUBLIC_KEY` plus `BEYUNO_SOLVER_COMPUTE_ENABLED` after approval.
- Gallery: `BEYUNO_PHOTO_FUNCTIONS_ENABLED`, `BEYUNO_PHOTO_STORAGE_SECRET_KEY`,
  `BEYUNO_PHOTO_PUBLISHABLE_KEY`. Storage access is broader than SQL permissions;
  do not load it during matching-only acceptance.
- Cleanup: `BEYUNO_INGRESS_ENABLED`, `BEYUNO_EDGE_CLEANUP_TOKEN`,
  `BEYUNO_INGRESS_STORAGE_SECRET_KEY`. No decryption KEK is needed for cleanup.
- Push: `BEYUNO_PUSH_ENABLED`, `BEYUNO_EDGE_PUSH_TOKEN`,
  `BEYUNO_PUSH_VAPID_{PUBLIC_KEY,PRIVATE_KEY,SUBJECT}`; approved subscriptions,
  disabled database configuration and migration57 remain separate gates.
- Privacy: `BEYUNO_PRIVACY_ENABLED`, `BEYUNO_EDGE_PRIVACY_TOKEN`,
  `BEYUNO_PRIVACY_AUTH_SECRET_KEY`, `BEYUNO_PRIVACY_STORAGE_SECRET_KEY`.
  Photo-bearing deletion stays blocked; no erasure claim is manufactured.
- Email: `BEYUNO_SAFETY_EMAIL_ENABLED`, `BEYUNO_EDGE_EMAIL_TOKEN`,
  `BEYUNO_RESEND_ENABLED`, `BEYUNO_RESEND_API_KEY`, `BEYUNO_EMAIL_FROM`,
  `BEYUNO_EMAIL_DOMAIN_VERIFIED`, `BEYUNO_EMAIL_TRACKING_DISABLED`.
  Auth SMTP is configured separately in Supabase Auth, never Vite or Netlify.

## Pending SQL and provisioning — NOT executed

Migration57 remains byte-for-byte unchanged:
`supabase/pending-migrations/20261104133748_restricted_push_execution.sql`, SHA256
`c58c5673e76c3de33bb7c9f7c4570865dd9087588c0db7b16b0bafa0c9685b0c`.
Existing separately reviewed installation bundle:
`.local/beta-readiness/restricted-push-installation-20261109`, manifest
`760a7df8b979c6aa3954eeb2aa7ab9b06f286529da7b48479d4510f4a23b534f`.
Fresh complete Cloud preflight and separate install authorization are still required.

New candidate58:
`supabase/pending-migrations/20261110145543_safety_email_attempt_fence.sql`, SHA256
`48235350e47c6b4013fc9f251706e54e1955f6ab2ebcd10a0686e98e7f0bd1dd`.
Generated using the CLI migration command in an ignored private workdir; not installed.
Requires exact57 source pin and ledger57, PostgreSQL17 and the existing email role;
refuses historical attempted-undelivered jobs requiring reconciliation.
Preserves claim/finish API, RLS, empty-search-path SECURITY DEFINER/worker grants.
Adds payload-bound persistent first-attempt, acceptance, uncertainty and review
fields plus two restricted RPCs. Claim is bounded to ONE job. Permit commits before
one provider request; acceptance commits before finish. Lost acknowledgment retains
uncertainty; confirmed acceptance skips future sends. Retries keep the same durable
job/payload and stop before23h (provider window24h). Changed payload, stale lease,
recipient deletion, lifecycle closure or expired uncertainty cannot become a fresh
send. Such jobs require audited operator reconciliation; no auto repair/replay.
The candidate needs its own separately reviewed atomic install/ledger bundle after
57; this source and isolated tests do not authorize Cloud installation.

New LOGIN provisioning dependencies in `dependencies.json`: push, privacy, email,
minimum ledgers57/56/58 respectively. LOGIN, NOINHERIT, NOSUPERUSER, NOCREATEDB,
NOCREATEROLE, NOREPLICATION, NOBYPASSRLS; ONLY corresponding existing capability
membership ADMIN FALSE/INHERIT FALSE/SET TRUE. Metadata grants only USAGE on
supabase_migrations and SELECT on its ledger; no application tables, direct private
EXECUTE or CREATE. Unique owner-generated SCRAM passwords and independent strict
read-only probes are required. No credentials/grants are created by these artifacts.
Matching/chat acceptance does not require push/email/privacy LOGIN provisioning.

## Exact next hosted operation requiring approval

Durable owner-private bundle:
`.local/beta-readiness/real-edge-integration-reviewed-20261110`.
Manifest SHA256: `3a0a7c6f1b38b9f2c750ee9805314d476f8bdcba35e7f9d5469f61b96268cd11`.
Use its operations.json and immutable requests, never rebuild during execution.

1. Fresh read-only identity/Free-plan, Auth and independent SQL preservation gate:
   exact project, healthy PostgreSQL, SSL enforcement, exact unchanged ledger56,
   LOGIN contracts, empty approved counts, two private buckets, beta uninitialized,
   publication/push/ingress/signup disabled, no conflicting clients/locks. Verify
   manifest plus both nested manifests and every artifact/source-input hash. Stop
   on drift; no repair or retry. Netlify production remains6ae242534655a148b28a3203.
2. Separately approve deploying EXACTLY the five `requests/disabled/beyuno-*.json`
   payloads (matching/gallery/cleanup/push/privacy), sequentially. These are REAL
   bundled handlers with compiled dispatch false and readiness false. No new secrets,
   migration, schedule, Netlify operation or email deployment. Each must be absent
   before create; require version1/ACTIVE, GET `/health`200 `EDGE_HANDLER_READY`
   and POST root `{}`503 `EDGE_DISABLED`, no credential access. Stop at first failure.
3. After those pass, separately approve project-wide matching credential placement,
   nonce lifetime and ONE matching-only replacement from `requests/readiness/`.
   Do not upload gallery/cleanup/push/privacy/email/Storage secrets now. Require one
   unauthenticated readiness denial and one approved nonce-authenticated read-only
   POST with `EDGE_CONNECTION_READONLY_VERIFIED`. Never print nonce/password or
   place it in URL/CLI arguments. Runtime flags remain absent. Preserve production.
   Restore the reviewed disabled matching payload and remove only newly introduced,
   unused readiness controls after separately approved cleanup.
4. Optional future solver draft: compile reviewed Netlify public-key-only function
   with allowDrafts, deploy unpublished WITHOUT production promotion; pin returned
   draft URL in a separately reviewed Edge build. Supabase holds the private signing
   key; Netlify holds only public verification material and its explicit compute
   flag. Exact context/signature/rate-limit acceptance precedes any real round.

Rollback is explicit, never automatic: read current state; disable/delete ONLY new
real-function names or restore prior reviewed disabled version with approval. Keep
all five accepted smoke functions, production frontend, DB receipts, data and schema.
Remove only newly introduced unused secrets after reference review. No Cloud reset,
ledger repair, destructive fixture cleanup or production deploy restoration.

## Shortest actual two-user workflow

1. Complete disabled real-handler and matching-only read-only credential acceptance.
2. Approve scoped forward-only release design: installed migration37 declares
   `CHECK(NOT production_enabled)` with no activation API. Environment flags CANNOT
   enable publication. Do not drop this seal manually, put genuine accounts into a
   synthetic scope or force pair users. A separately reviewed minimal release
   migration/activation procedure, fairness/readiness baselines and controlled
   admission scope are necessary before a live round. This is an implementation
   gate, not a credential/deployment issue. No such release change is made here.
3. Approve real SMTP sender/DNS/confirmation/recovery configuration, legal/admission
   prerequisites and initialization while Cloud is still empty; use existing beta
   invitation/admission mechanisms for exactly A/B. No broad public signup. Confirm
   explicit enrollment and compatible preferences before19:55 Europe/Bucharest.
4. After scoped release review and solver acceptance, approve one real matching
   invocation at20:00 inclusive/before22:00 with SQL-authoritative time. Revalidate
   only A/B are eligible; solver may legitimately not pair incompatible users.
   Preserve cutoff/fairness, lease/revision fences and uncertain-outcome stop rules.
5. In independent browsers verify ordered messages, private Realtime reconnect and
   refresh, authorized Discover levels at total5/10/15/20 and each2/4/6/8, separate
   private Keep decisions, Sheet-close/reconciliation behavior. Photos stay blocked.
6. Wait for actual following-day20:00 expiry, authorize existing finalizer once,
   observe permanent Connection/messages, then End and historical Report/Block;
   restricted moderator notice/appeal and operational email after57/58/provider
   approval. No forced clock/expiry or auto-finalization during this preparation.
7. Android browser/PWA and iPhone Safari/Home Screen: keyboard, safe areas,
   reconnect/background, accessible navigation. Push/reminders need independent
   VAPID/provider/device approval while the temporary conversation remains active.
8. Export and separately approved no-photo deletion scope with truthful retention
   receipts; preserve detailed evidence privately. Photos/photo-bearing deletion
   remain blocked until qualified5MB/16MP processing and provider erasure evidence
   are independently resolved. No-photo acceptance is PARTIAL, not complete beta.

Use `node scripts/hosted-acceptance.mjs plan`; keep photos/push/etc explicitly blocked
until tested. Report completeness checker does not authenticate owner evidence and
cannot activate services. No account, provider delivery or hosted operation is
performed by the local plan. All test credentials/images are synthetic only.

## Local evidence

Final selected runs (exclude repeated targeted reruns): integration/security722
passed; product252passed/4legacy-live-runtime skips; mocked Chromium53passed.
Total1,027passed,0failed,4skipped. PostgreSQL17/WASM isolated tests cover candidate57
and the new58, revocation, lease/payload fencing and recovery. They do not prove a
multi-session hosted race or provider delivery. Deno2.1.4 checks all six real entries;
frozen/cached Deno runtime tests import five core entries with no network/run
permissions. Official Netlify NFT packaging confirms one credential-free solver,
no schedule or privileged dependency. TypeScript/Vite, lint, syntax and diff checks
pass; existing Vite chunk-size/legacy unused-privateClient warnings remain.

Logs are under `/home/developer/.beyuno-development/real-edge-*-final-20261110.log`.
Chromium fixtures are mocked; no real phones, hosted DB connections, provider
push/email, signed hosted solver, images or hosted business E2E were tested here.
Read-only provider metadata confirms ACTIVE_HEALTHY, Free, ledger56 names/count,
five unchanged smoke versions and unchanged Netlify production; this is not a fresh
SQL/LOGIN/Auth/lock preflight for a future deploy. Execute that gate immediately
before an authorized hosted mutation.
