# Netlify + Supabase backend integration

Source prepared only. No deployment, credential provisioning, Cloud calls or activation
were performed. The owner reports migration 56 installed, two private buckets and no
Cloud users/objects. All enable flags remain absent. No VPS is required by the local proof.

## Entry points and packaging

`netlify.toml` packages six v2 Functions with Netlify's NFT bundler, targeting Node 24:

- `api`: owns `/api/*`; exact-origin admission, fixed route allowlist and IP rate limit
  of 30 requests/minute. Unknown APIs return JSON 404 rather than the SPA. It delegates
  encrypted ingress and authenticated gallery/owner/peer delivery to existing contracts.
- `photo-cleanup`: one scheduled invocation per minute, at most one reservation/two
  chunk objects per invocation, using the restricted cleanup capability. No image
  processing, global recovery or delivery queue drain. Disabled without ingress approval.
- `matching-tick`: one scheduled iteration per minute, one durable database lease,
  a 23-second dispatch budget and at most eight seconds of solver execution. It never
  accepts browser-supplied candidates or a synthetic root. `release:false` is the default:
  **publication stays disabled without a second explicit owner flag**. The prepared
  `BEYUNO_MATCHING_PUBLICATION_ENABLED=owner-approved` path reuses the existing SQL
  publisher and its release seal, admission window, eligibility and durable fences.
  No flag is configured by this source change. A lost publication result is reported
  as `unconfirmed` and never automatically replayed.
  After future activation, the existing tick may finalize due production rounds;
  activating it therefore requires separate review, not merely adding a scheduler.
- `privacy-event`: disabled secret-authenticated background processing for one exact
  deletion request; no schedule/queue drain, no photo-erasure bypass. See
  [the dedicated privacy contract](beyuno-hosted-privacy.md).
- `push-event`: a secret-authenticated background invocation, at most ten SQL-owned
  deliveries with fresh per-delivery leases and no new claim after sixty seconds.
  Uncertain, failed or retry outcomes stop the batch. It stays inert without separate push approval, credentials,
  VAPID configuration and the pending restricted-push correction.
- `push-tick`: an inert minute fallback; after approval it only requests `push-event`.
  Immediate delivery also needs a separately approved secure post-commit webhook.
  Netlify's background HTTP 202 proves acceptance only, not authorization/delivery.

Repeated invocations contend through the existing SQL leases/fences; no invocation
automatically replays an uncertain transaction. An unconfirmed matching result requires
inspection of durable ownership before operator action. Cleanup alone has bounded,
database-owned retry claims. Monitoring for exhausted/old debt is a release requirement.

Sharp's child, normalization modules, native libraries, matching compiler and solver
assets are explicitly included. No local policy, scenario, migration SQL, environment
file or runtime receipt is needed in a Function bundle. The official Netlify packager
has been exercised locally; packaged Sharp processed a generated exact 5 MB image and
the packaged solver solved a four-person synthetic graph with network forbidden.
Local execution uses Node 26.12.0 with Node 24 as the packaging target. The owner
previously observed hosted Node 24.22.2 and IPv4 TLS success in a credential-free
probe; this is not authenticated application acceptance evidence.

## Browser and gallery behavior

Production builds use reserve → at most two 2,500,000-byte chunks → complete for
add/replace. The 5,000,000-byte product limit is unchanged. No signed original-upload
URLs or plaintext temporary files are introduced. Each request verifies the current
user and exact Auth session; SQL independently enforces M56 session, lease, revision
and deletion fences. Server-side encryption/Sharp processing remain unchanged.

Progress reports confirmed original bytes; processing remains indeterminate. Stop
waiting aborts the browser wait, not the durable operation. Session storage contains
only the reservation UUID, session ID, revision, slot and content digests, never image
bytes, tokens or Storage keys. Reload/retry uses the same reservation. Missing chunks
require reselection of the same original. Cancellation is an explicit authenticated
operation; uncertain cleanup blocks new actions. New Auth sessions discard only local
retry authority, leaving old SQL leases/debt intact. Clearing browser storage is not
cleanup; operator inspection and SQL fencing remain authoritative.

Existing metadata, removal, owner and peer reads use the gallery adapter and original
RPCs. Auth is checked at dispatch and before response; peer/gallery versions are
rechecked and stale bytes suppressed. Legacy metadata RPCs retain their existing
trusted-backend actor contract, not a newly claimed atomic session fence. No global
`management.recover()` is invoked at Function startup. Default hosted Node startup
recovery checks remain unchanged. Private responses use no-store and never enter the
service worker cache; normalized JPEG delivery uses a v2 streaming response.

## Credentials and configuration

Frontend variables remain only `VITE_SUPABASE_URL` and
`VITE_SUPABASE_PUBLISHABLE_KEY`. No new public enable flag or credential is needed.
Build-time signup restrictions and production publication seals remain unchanged.

Server-only Function variables:

| Component | Required contract |
| --- | --- |
| Ingress and cleanup | Existing `BEYUNO_INGRESS_*` variables in [ingress documentation](beyuno-photo-ingress.md); exact `BEYUNO_INGRESS_ENABLED=owner-approved` only after separate authorization |
| Gallery | `BEYUNO_PHOTO_FUNCTIONS_ENABLED=owner-approved` only after authorization; `BEYUNO_PHOTO_DB_HOST`, `BEYUNO_PHOTO_DB_USER`, `BEYUNO_PHOTO_DB_PASSWORD`, `BEYUNO_PHOTO_DB_CA_FILE`, `BEYUNO_PHOTO_STORAGE_SECRET_KEY`, `BEYUNO_PHOTO_PUBLISHABLE_KEY` |
| Matching | `BEYUNO_MATCHING_ENABLED=owner-approved` only after authorization; existing `BEYUNO_MATCHING_HOST`, `BEYUNO_MATCHING_USER`, `BEYUNO_MATCHING_PASSWORD`, `BEYUNO_MATCHING_CA_FILE` |

The Netlify adapters now support an explicit Session Pooler connection mode:

| Adapter | Mode variable | Host / username variables |
| --- | --- | --- |
| Matching | `BEYUNO_MATCHING_CONNECTION_MODE=session` | `BEYUNO_MATCHING_HOST`, `BEYUNO_MATCHING_USER` |
| Gallery | `BEYUNO_PHOTO_DB_CONNECTION_MODE=session` | `BEYUNO_PHOTO_DB_HOST`, `BEYUNO_PHOTO_DB_USER` |
| Ingress / cleanup | `BEYUNO_INGRESS_DB_CONNECTION_MODE=session` | shared `BEYUNO_INGRESS_DB_HOST`; `BEYUNO_INGRESS_DB_USER` / `BEYUNO_INGRESS_CLEANUP_DB_USER` |
| Account privacy | `BEYUNO_PRIVACY_DB_CONNECTION_MODE=session` | `BEYUNO_PRIVACY_DB_HOST`, `BEYUNO_PRIVACY_DB_USER` (future dedicated LOGIN; photo-erasure gate unchanged) |
| Push | `BEYUNO_PUSH_DB_CONNECTION_MODE=session` | `BEYUNO_PUSH_DB_HOST`, `BEYUNO_PUSH_DB_USER` (future dedicated LOGIN) |
| Safety email | `BEYUNO_EMAIL_DB_CONNECTION_MODE=session` | `BEYUNO_EMAIL_DB_HOST`, `BEYUNO_EMAIL_DB_USER` (future dedicated LOGIN/provider) |

Session mode requires exactly `aws-1-eu-central-1.pooler.supabase.com`, port 5432,
database `postgres`, and `<physical-login>.exampleprojectrefabc` as the connection
username. Optional corresponding `_PORT` variables must be 5432; transaction mode,
6543, foreign endpoints and administrator identities are rejected. Missing mode
keeps the previous exact direct-host configuration for compatibility; no automatic
fallback exists. The SQL guards continue to require the unsuffixed physical LOGIN.
All existing SQL identity, privilege, `pg_stat_ssl`, role-switch and ledger assertions
are preserved. All four local authenticated read-only diagnostics subsequently passed
after the owner enabled SSL enforcement. Hosted credential scope/masking remains a
separate gate; see the disabled connectivity preview report.

Session mode defaults to the bundled PUBLIC `netlify/certs/supabase-prod-ca.pem`.
Its PEM SHA-256 is pinned to
`700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7`,
matching the previously reviewed owner certificate and the official production URL:
https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt
An explicit CA override must be absolute and contain exactly the pinned certificate.
Strict CA validity, hostname/SNI verification and SCRAM server proof are required.
Cleartext, MD5 and trust authentication are rejected. Pools force the restricted
Client class and use one connection per invocation; transaction-local SET ROLE and
session advisory locks stay on the same checked-out client until release. A session
lock is not a durable cross-invocation lease; SQL journals/fences retain that role.
No private configuration or password is included in a package.

Restricted LOGINs: `beyuno_ingress_login` → `photo_ingress_backend`,
`beyuno_ingress_cleanup_login` → `photo_ingress_cleanup`, `beyuno_photo_login` →
`photo_storage_backend`, and `beyuno_matching_login` → `matching_contract_worker`.
Each requires NOINHERIT, no superuser/create-role/create-database/replication/BYPASSRLS,
only its corresponding role membership (ADMIN false, INHERIT false, SET true), and
metadata-only USAGE on `supabase_migrations` plus SELECT on `schema_migrations` for
the exact 56-entry gate. Do not grant direct application/Auth/Storage table access.
All four LOGINs passed BCRED_CONNECTION_READONLY_VERIFIED at ledger 56, including
database-hop SSL and explicit role switching. This did not activate any worker.
The original local-only implementation evidence below predates those approved probes.

Keep the stable ingress KEK and provider secrets in Functions scope, outside Git,
logs and all `VITE_` variables. The provider Storage secret remains broad; fixed
bucket/exact-key transports and RPC authorization restrict code use, not the provider
credential's underlying privilege. Functions in one Netlify site are not a strong
secret-isolation boundary. Review deployment access and log handling before activation.

## Next separately authorized actions

1. Review the NEW durable diagnostic and its new manifest in
   [the hosted acceptance procedure](beyuno-hosted-acceptance.md). The missing old
   temporary bundle was not recovered and its pin must not be reused. Approve one
   matching diagnostic, then the other three only if each prior gate passes.
   Preserve all fifteen assertions; no speculative grant/TLS correction is justified.
2. Approve only missing restricted credentials and public CA provisioning; keep all
   three enable flags absent. Review packaged assets/secrets and deploy a **disabled**
   preview after separate deployment authorization. Verify routing, Node/native
   compatibility and no provider/database dispatch. Fixed Beyuno origin intentionally
   rejects arbitrary preview origins; use packaging smoke checks or an explicitly
   reviewed origin arrangement, not a wildcard CORS relaxation.
3. Separately approve a disposable Cloud-account test and component activation.
   Test exact 5 MB ingress, interrupted/duplicate chunks, session switching, revision
   conflict, cancellation, consent revocation and cleanup debt through the actual
   gateway. Confirm private cache exclusions, rate limits, scheduler claims and
   operator alerts. No current tests prove live gateway/Storage behavior.
4. Keep matching publication, signup, beta and push disabled. Production publication
   needs the separately approved database seal/release procedure and both matching
   enable flags. Source integration is present but has never been activated here.

Managed physical erasure remains **unproven**. DELETE/API absence and encrypted-key
destruction are not physical evidence. Photo-bearing account deletion remains blocked.
Temporary-original retention/privacy wording and cleanup monitoring require review
before real-user activation. The ten-minute lease is not a physical-erasure deadline.

## Focused verification

`tests/photo-ingress-client.test.mjs` exercises the real protocol with fake durable
Storage/auth ports; `tests/serverless-integration.test.mjs` checks routing, revocation,
bounded matching and official packaging/native execution. The existing ingress,
photo, privacy and matching regressions remain applicable. Mocked profile browser
tests cover recovery controls, preview clearing and blocked new actions. None of
these are evidence of live WebSocket, provider, Cloud or physical-device behavior.

Integration file inventory (existing pending hosted/ingress implementation preserved):

- `src/profile/photo-ingress-client.ts`, `src/profile/photo-service.ts`, `src/profile/PhotoManager.tsx`
- `scripts/serverless/api.mjs`, `scripts/serverless/gallery.mjs`, `scripts/serverless/ledger.mjs`, `scripts/serverless/matching.mjs`
- `scripts/hosted-photo/database.mjs`, `scripts/hosted-matching/manifest.mjs`, `scripts/matching-iteration.mjs`, `scripts/matching-daily-runner.mjs`, `scripts/matching-operational.mjs`
- `netlify.toml`, `netlify/functions/api.mjs`, `netlify/functions/photo-cleanup.mjs`, `netlify/functions/matching-tick.mjs`
- `tests/photo-ingress-client.test.mjs`, `tests/serverless-integration.test.mjs`, `tests/netlify-deployment.test.mjs`, `tests/profile-design-browser.test.mjs`, `tests/fixtures/profile-design-services.ts`
- `docs/beyuno-photo-ingress.md`, `docs/beyuno-netlify-backend-integration.md`

Final local verification: 286 selected regressions passed, none failed/skipped;
10 mocked profile/gallery browser checks passed, none failed/skipped. TypeScript,
Vite build, Cloud-targeted public environment/artifact checks, syntax and diff checks
passed. Lint has no errors and retains the existing unused `privateClient` warning;
Vite retains its bundle-size warning. All 55 historical sources match HEAD and the
migration-56 source retains its approved SHA-256. No SQL or infrastructure operations
were executed. The existing Linux solver digest remains unchanged.


## Additional hosted dependencies and acceptance boundaries

Auth registration, confirmation, recovery and safe-return code already exists and
remains unchanged. Configure exact HTTPS site/redirect URLs for the Beyuno domain
and a production SMTP sender through Supabase after separate owner authorization.
SMTP credentials stay in Supabase settings; never in Vite or Netlify browser assets.
Keep registration disabled until the legal/admission and operational release gates
are approved. Verify confirmation, recovery, token expiry and account switching with
disposable hosted accounts; mocked tests are not mail delivery evidence.

Realtime, Discover thresholds, bilateral photo permissions, Keep/Let go, Connections,
report/block and moderation already use server RPCs. Existing pure regressions and
mocked browser tests are reused; no alternative data store or authorization model
is introduced. Actual WebSocket/revocation tests remain a hosted acceptance gate.

Cloud push has a concrete schema compatibility blocker: migration 55's
`private.push_backend_guard()` requires session_user='postgres' as well as the
push_delivery_backend role. A new restricted push LOGIN would therefore fail even
with the intended membership. A pending forward-only correction now exists at
`supabase/pending-migrations/20261104133748_restricted_push_execution.sql`; it has
NOT been installed. Do not deploy an
administrator credential as a workaround. A separately reviewed forward-only
change and dedicated credential boundary are required before a restricted Cloud
push adapter can safely execute these functions. Moderation email needs its own
safety_email_backend credential and provider configuration. The bounded adapters are
now in `scripts/serverless/push.mjs` and `scripts/serverless/safety-email.mjs`. The four
current LOGINs must not be expanded to acquire those capabilities. The existing push
worker is explicitly Linux/local-origin-only and must not be deployed as a Cloud
worker. The new Cloud adapter reuses its deliverOne boundary; select an
approved VAPID contact/sender and an idempotent email provider before activation.
A provider acceptance response is not device display or email receipt evidence.
Managed photo erasure remains unresolved; photo-bearing deletion stays blocked.

The API rate limiter now uses aggregateBy:['ip','domain']; pinned ZISI 16.6.0 drops
string 'ip' to domain-only aggregation. The packaged manifest is tested for both
keys, not merely the source declaration. The source change needs a future deploy;
it does not alter the already deployed draft or its rate limits.

Focused local verification includes session endpoint/CA/SCRAM configuration, existing
Auth/photo/privacy/matching/chat/moderation/push regressions and mocked UI. Packaging
executes Sharp with a generated exact 5 MB image, the solver with four fictional
vertices, and the Session Pooler gallery configuration from packaged paths, with
network forbidden. No protected runtime, Cloud records or provider is used.


### Previous local verification pass (2026-11-04; superseded by the acceptance addendum)

No Cloud SQL, authenticated probe, provider request, credentials read/deployment,
protected runtime access or activation was performed. The approved temporary
assertion bundle was absent; it was not silently reconstructed or represented as
hash-verified. The subsequent pass created a new candidate with a distinct pin.
Use only the current command in beyuno-hosted-acceptance.md after separate approval.

The original local production environment targets Linux and is intentionally not
rewritten. Cloud-targeted build verification uses a synthetic public-key placeholder
and the real public Cloud URL, with network prohibited in browser acceptance. That
dist is an offline test artifact, not a deployable credential configuration. Netlify
must use its independently verified real public environment when building a preview.

A mocked chat viewport check exposed a timing race: setViewportSize can resolve
before the visualViewport resize listener updates shell height. The test now waits
for the observable viewport/shell-height boundary and retains the composer bounds
assertion; no chat application or authorization code changed. Real mobile keyboard
and Firefox behavior remain device acceptance checks.


Final results for this pass: 477 selected offline/configuration/packaging tests
passed, zero failed/skipped; 29 mocked Chromium design/Auth/profile/chat checks
passed, zero failed/skipped. The offline selection includes the built-site CSP and
signup-disabled browser smoke. TypeScript/Vite build, cloud-targeted output scanning,
lint, changed-JavaScript syntax and diff whitespace checks passed. Existing warnings:
one unused privateClient variable in the legacy RPC test and Vite chunk size.
An initial mocked composer assertion race was corrected as described above; the
full mocked suite was rerun successfully. These results do not prove actual hosted
SQL, Storage, SMTP, WebSocket, Web Push or physical mobile keyboard behavior.

Files changed in this pass (all prior uncommitted work retained):
- scripts/serverless/postgres.mjs, scripts/serverless/matching.mjs, scripts/serverless/gallery.mjs
- scripts/hosted-matching.mjs, scripts/hosted-matching/transport.mjs
- scripts/photo-ingress/runtime.mjs, scripts/photo-ingress/operator.mjs, scripts/photo-ingress/functions/photo-ingress.mjs
- netlify/functions/api.mjs, netlify.toml, netlify/certs/supabase-prod-ca.pem
- tests/session-pooler.test.mjs, tests/serverless-integration.test.mjs, tests/chat-design-browser.test.mjs
- docs/beyuno-netlify-backend-integration.md

At that previous checkpoint, all migration sources, Linux runtime code, privacy worker code, dependency pins and
service worker match the pre-pass file inventory byte-for-byte. No preexisting file
was removed. No source was staged, committed, pushed or deployed.
