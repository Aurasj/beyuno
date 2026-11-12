# Free-tier backend candidate — 9 November 2026

Local implementation and offline evidence only. No hosted change, activation,
credential upload, SQL execution against Cloud, protected runtime operation or Git
checkpoint occurred. All previous uncommitted work is preserved. This does not
declare the complete beta deployable: photo processing and erasure remain blocked.

## Component placement

| Component | Placement and evidence | Remaining acceptance |
|---|---|---|
| Vite/PWA, Auth, authorized RPCs, Realtime, Discover, decisions, Connections, moderation UI | Existing Netlify static frontend and Supabase Free native services; contracts unchanged | Hosted sessions, real WebSocket recovery and phone/PWA checks |
| Matching orchestration | `beyuno-matching` Edge Function reuses `runMatchingTick`, SQL leases, exact ledger, restricted LOGIN and publication seals | Hosted Deno/Session Pooler read-only verification, then separately authorized natural-time cohort |
| Exact matching computation | Credential-free Node Netlify function `beyuno-solver`; existing algorithm, capacity 128, fairness and deterministic ties | Hosted CPU/cold-start budget within the existing runner deadline and Starter quota |
| Private gallery | `beyuno-gallery` Edge Function reuses `runGallery`, caller Auth/session validation and RPC authorization fences | Restricted LOGIN and separately approved Storage key; no ingress enablement implied |
| Quarantine cleanup | `beyuno-cleanup` Edge Function reuses one-reservation cleanup, fencing and cleanup debt | Approval for Storage mutations and invocation; no automatic recovery in this pass |
| Web Push | `beyuno-push` Edge Function reuses authorized dispatch with one delivery per invocation | Candidate migration 57, dedicated LOGIN/VAPID, event dispatch/throughput and actual provider acceptance |
| Account deletion | `beyuno-privacy` Edge Function reuses one-request hosted privacy workflow; `erasure_complete:false` | Dedicated role/Auth/Storage secrets; photo-bearing requests still fail closed on missing physical-erasure evidence |
| Signup/verification/recovery mail | Native Supabase Auth with custom SMTP | Free provider and sender/domain approval; default SMTP is not a production delivery solution |
| Operational/moderation mail | Existing durable job-ID provider port; not selected or implicitly started | Concrete free HTTPS email provider satisfying durable deduplication and retention requirements |
| New photo uploads/processing | Existing encrypted ingress and Sharp sources preserved; deliberately absent from Edge deployment candidate | Qualified processor and physical-erasure decision; no public originals, smaller product limit or browser-only validation substituted |

Supabase documents 256 MB memory, 2 seconds CPU/request and 150 seconds Free worker
lifetime. Sharp/libvips and subprocess/worker-based solver execution are unsuitable
for this runtime. Async database/network waits do not consume the CPU allowance.
See [runtime limits](https://supabase.com/docs/guides/functions/limits).

Free quotas include 500,000 Edge invocations/month, 500 MB database, 1 GB Storage,
5 GB uncached and 5 GB cached egress, and Realtime limits of 200 concurrent clients
and 2 million messages/month. Projects can pause after a week of inactivity. There
is no production uptime guarantee on this tier. Capacity is limited, not an
unlimited or guaranteed-free-at-any-scale deployment. See [pricing](https://supabase.com/pricing).
The existing Netlify Starter quota/usage must also be checked before hosted acceptance;
no new provider, paid plan or entitlement is assumed.

## Matching: credentials remain in Supabase

`createDelegatedSolver` builds the same authorized compatibility graph, checks it
against the independent compatibility implementation and replaces participant IDs
with order-preserving aliases. The 30-second, version-bound Ed25519-signed request
contains only this graph and its fairness weights. No profile fields, identifiers,
email, sessions or database credentials are sent to Netlify. The graph is still
private derived data and must not be logged or cached; aliases do not make arbitrary
publication of that graph safe.

Netlify receives only a PUBLIC verification JWK and the non-secret enable flag.
Private signing material remains in Supabase. No Functions-only secret entitlement,
canary or real secret on Starter is needed for this compute port. The function has
no SQL, Auth, Storage, filesystem or subprocess adapter. It verifies the signature,
expiry, exact code version, size and graph structure before computing. Rate limiting
is configured at 10 requests/minute by IP/domain. A replay within 30 seconds can
repeat stateless computation; there is no claim of durable replay suppression.

Edge makes one fixed HTTPS call, bounds its timeout and output, checks nonce,
version and graph hash, maps aliases back, validates the result and runs the existing
independent oracle for small rounds. The existing SQL validates proposal/publication
and owns eligibility, fairness, cutoff, leases, revisions and finalization. An uncertain
request never causes immediate replay or speculative publication. No smaller cohort
or alternative algorithm is silently selected. The inline Edge solver is an investigation
port, not a production fallback after timeout.

## Authentication and secrets

Each thin Edge entry uses an explicit per-component environment allowlist. It never
enumerates project secrets or falls back to built-in `SUPABASE_DB_URL`/administrator
keys. All database adapters still require project-qualified dedicated LOGINs, port
5432 Session Pooler mode, the pinned public CA, hostname/SNI verification, SCRAM,
database-hop TLS and `SET LOCAL ROLE`. Transaction pooling is rejected.

Supabase secrets are **project-scoped**. The allowlists are code discipline, not
platform-enforced per-function secret isolation. Other trusted functions in this
project can access injected secrets; Supabase also injects broad default keys.
This trust boundary needs owner review before credentials are configured. No third
party or unreviewed function may be deployed to this project. The public CA is not
a private key. See [Supabase secrets](https://supabase.com/docs/guides/functions/secrets).

Gallery paths preserve the existing frontend contract via five exact same-origin
Netlify proxies: `/api/private-photo/{status,gallery,self,peer,peer-gallery}`. Caller
JWT/session and origin checks remain authoritative; gallery bytes stay uncached.
Unknown APIs, including ingress, fail closed before the SPA fallback. The root
Netlify config, frontend, service worker and installed migration sources are unchanged.

Operator functions require separate 256-bit bearer tokens, reject browser origins,
query strings and arbitrary input, and return fixed sanitized errors. Disabled flags
return before reading credentials. Gateway `verify_jwt=false` only delegates to
these explicit operator or user/session checks; it never makes business routes public.

Required variable contracts (names only):

- Matching: existing `BEYUNO_MATCHING_{HOST,PORT,USER,PASSWORD,CONNECTION_MODE}`,
  `BEYUNO_EDGE_MATCHING_TOKEN`, `BEYUNO_EDGE_SOLVER_MODE=netlify-signed`,
  `BEYUNO_EDGE_SOLVER_PRIVATE_KEY`. Publication needs its separate existing flag/seal.
- Gallery: `BEYUNO_PHOTO_DB_{HOST,PORT,USER,PASSWORD,CONNECTION_MODE}`,
  `BEYUNO_PHOTO_{PUBLISHABLE_KEY,STORAGE_SECRET_KEY}`.
- Cleanup: `BEYUNO_INGRESS_DB_{HOST,PORT,CONNECTION_MODE}`,
  `BEYUNO_INGRESS_CLEANUP_DB_{USER,PASSWORD}`,
  `BEYUNO_INGRESS_STORAGE_SECRET_KEY`, `BEYUNO_EDGE_CLEANUP_TOKEN`.
- Push: `BEYUNO_PUSH_DB_{HOST,PORT,USER,PASSWORD,CONNECTION_MODE}`,
  `BEYUNO_PUSH_VAPID_{PUBLIC_KEY,PRIVATE_KEY,SUBJECT}`, `BEYUNO_EDGE_PUSH_TOKEN`.
- Privacy: `BEYUNO_PRIVACY_DB_{HOST,PORT,USER,PASSWORD,CONNECTION_MODE}`,
  `BEYUNO_PRIVACY_{AUTH_SECRET_KEY,STORAGE_SECRET_KEY}`, `BEYUNO_EDGE_PRIVACY_TOKEN`.
- Netlify compute ONLY: `BEYUNO_SOLVER_PUBLIC_KEY` (public Ed25519 JWK) and
  `BEYUNO_SOLVER_COMPUTE_ENABLED`. Never send the private JWK or SQL credentials.

All activation flags remain absent. The five components require their existing
explicit `owner-approved` enable values before business dispatch. Secret creation,
upload and activation are separate approvals; this document authorizes none.

## Scheduling and recovery

`edgeSchedulePlan()` defaults to no jobs. `prepareEdgeScheduleSql()` only prepares
an approval-gated transaction. It installs selected matching/cleanup/push jobs as
INACTIVE, refuses conflicting job names and requires Vault secrets. Actual installation
and activation are separate owner actions. Three every-minute jobs consume at most
133,920 scheduled calls in a 31-day month, leaving 366,080 of the 500,000 allowance
for other calls; retries/interactive traffic consume the remainder.

`pg_net` queues can retain decrypted Authorization headers. The prepared SQL refuses
PUBLIC, browser or restricted-worker access to that queue or decrypted Vault secrets.
Fresh Cloud ACL verification is mandatory; stock extension grants must never be assumed
safe. Any required ACL correction needs separate review/approval. No privileges are
changed here. See [supported scheduling](https://supabase.com/docs/guides/functions/schedule-functions).

Each tick performs bounded work under existing durable SQL ownership. Overlap uses
existing leases; process death or lost acknowledgement returns uncertainty rather
than declaring success. Future ticks must respect existing recovery rules. Matching
remains restricted to the actual Bucharest schedule, deadlines and production seals.
No fixed UTC offset or clock advancement is introduced.

The push Edge port is deliberately bounded to one delivery/15-second soft budget;
this is not a hard preemption timer or proof of hosted CPU fit. Every-minute polling
alone can add up to one minute latency and cannot satisfy immediate incoming-message
notification dispatch or unrestricted multi-device volume. Event-driven invocation
and measured throughput remain acceptance requirements before push activation.

## Photo investigation and unchanged blocker

Pinned ImageMagick WASM 0.0.46 was tested on generated images only. A small JPEG
and a padded 5,000,000-byte small PNG normalized locally. A valid 4000x4000 PNG at
the same 5 MB limit consumed about 2.4–2.5 seconds CPU and 256–262 MiB RSS in the
observed runs. This exceeds the CPU limit and approaches/exceeds memory before
hosted overhead. Complete framing, animation, warnings, metadata stripping and
format-equivalence coverage is also unproven. The proof is not a production decoder.

No WASM processor replaces Sharp, no browser-only normalization is trusted, no
5 MB/16-megapixel allowance is lowered and no original becomes publicly accessible.
The current candidate therefore has NO upload/processing Edge handler. A separately
reviewed credential-free Sharp delegation protocol or a demonstrably safe, bounded
WASM implementation is still needed. Neither is represented as implemented.

Logical Storage removal, encrypted quarantine and inaccessible URLs do not prove
physical erasure. The evidence gate and `erasure_complete:false` behavior remain;
photo-bearing account deletion stays blocked. See
[managed Storage evidence assessment](beyuno-managed-storage-erasure.md). The owner
must approve a supported evidence/retention contract or another verifiable storage
architecture before photo-bearing beta acceptance. Hosting changes alone cannot
resolve that independent privacy requirement.

## Local evidence and reproduction

Exact file scope for this pass:

- Modified: `scripts/serverless/push.mjs` (injectable CA reader and optional narrower
  execution bounds; existing Node defaults unchanged).
- Added: `scripts/supabase-edge/{build,delegated-solver,handlers,image-proof,schedule}.mjs`,
  `scripts/supabase-edge/{solver,solver-compute}.ts`,
  `deployment/supabase-edge/deno.lock`,
  `tests/{supabase-edge,free-solver,free-image-proof}.test.mjs`, and this document.

All other pre-existing source bytes were checked against the start-of-pass snapshot;
713 files were preserved, none deleted and none staged. Root frontend/configuration,
dependencies, Linux runtime tooling, all approved migrations and the service worker
were not modified by this pass.

| Selected final run | Pass | Fail | Skip |
|---|---:|---:|---:|
| Integration/security, isolated PostgreSQL/WASM, Edge, signed solver, image investigation and packaging | 669 | 0 | 0 |
| Matching/chat/profile/photo/safety product regressions | 252 | 0 | 4 |
| Six mocked Chromium suites (mobile/touch/desktop) | 53 | 0 | 0 |
| Total, excluding repeated targeted reruns | 974 | 0 | 4 |

The four legacy skips require live publisher races/recovery/finalization and were
not run against the protected runtime. Frozen-lock Deno 2.1.4 imported all five entries,
executed disabled routes, signed solver delegation, Web Push encryption and strict TLS
configuration with no network/subprocess permissions. All five entries also typecheck.
Full-capacity Edge graph/signing/result validation with a precomputed Node response
used approximately 22 ms locally and 114 MiB RSS; the expensive solver ran outside
that Deno request. This is a local measurement, not a hosted capacity guarantee.
Earlier Deno 2.9.6 checks passed; neither version proves the actual hosted Supabase
runtime or a real database connection. The Netlify compute port was packaged using
the official NFT bundler, Node 24 target, as one function with no schedule or privileged
dependencies. Supabase ESZIP/deployment packaging and hosted resource limits still
need disabled hosted acceptance. The WASM investigation passing its test means the
unsafe substitution is prevented, not that image compatibility passed.

TypeScript/Vite build, public environment/output guards, lint, syntax and whitespace
checks passed. Existing warnings: Vite chunk size and unused `privateClient` in the
legacy RPC test. The root dependency manifests and all 56 approved migration sources
remain byte-for-byte unchanged from the start of this pass.

Logs: `/home/developer/.beyuno-development/free-edge-{integration,product,browser,build,lint}-final-20261109.log`,
`free-edge-typecheck-final-20261109.log`, `free-edge-frozen-final-20261109.log`.
Dev tools and generated evidence are owner-local/ignored; no production secret was loaded.

Build a NEW owner-private directory (builder refuses overwrite):

```sh
node scripts/supabase-edge/build.mjs .local/beta-readiness/free-edge-new-candidate
```

Current source-only candidate awaiting owner review:
`.local/beta-readiness/free-edge-final-reviewed-20261109/`.
Manifest SHA-256:
`b718e43e0e24270cf322b45d949592ac316075c72377263c6344e95231f9bfa4`.
It pins public CA, dependency lock, reused source inputs, five disabled Edge entries
and one signed public-key-only compute function. Prior local candidate versions
are superseded and must not be mixed with this bundle. No credentials are embedded.

## Shortest acceptance sequence — future approvals required

1. Review this trust boundary and candidate. Authorize a DISABLED deployment of the
   five Edge entries and credential-free Netlify compute using the separate candidate
   config; no new canary, credentials, schedule or activation. Do not run the existing
   root Netlify function inventory as if it were this free candidate. Verify actual
   hosted Deno/Node, inert routing, packaging, static/PWA paths and no private assets.
2. Separately approve restricted credentials only in Supabase secrets and read-only
   hosted identity/TLS/role probes. Preserve the existing Cloud SQL/Auth preflight and
   no business dispatch. Review Storage broad-secret containment. Never upload real
   credentials to Starter; only the solver PUBLIC verification key belongs there.
3. Review/install candidate migration 57 and provision the missing restricted push,
   privacy/email roles only by separate approval. Select/verify a free SMTP sender and
   HTTPS operational-email adapter; complete its durable deduplication before sending.
4. Resolve the processor/evidence blockers before creating photo-bearing accounts.
   Review inactive cron SQL and queue/Vault ACLs; separately authorize setup and later
   activation. Verify bounded concurrency, recovery, quotas, natural-time publication
   and expiry rather than bypassing the release seals or schedule.
5. Approve exactly two disposable Cloud users and the existing hosted acceptance
   contract, controlled mail/push and generated images only when photo gates permit.
   Test signup/recovery, chat/reconnect, four Discover levels, consent/revocation,
   Keep/Connections, safety, expiry and truthful deletion evidence. Then real Android,
   iPhone Home Screen/PWA and desktop checks. Mocked tests do not replace these.
6. Only after accepted hosted evidence, legal/retention/admission prerequisites and
   quota review, request explicit production launch authorization. Keep GitHub private.

No mandatory paid hosting subscription was introduced. The complete photo-capable
public beta remains NO-GO pending the concrete processing and privacy decisions above.

## 10 November implementation update

The native Sharp limitation now has a locally tested free-tier alternative:
signed credential-free Netlify compute pulls exact chunks through a live-authorized
Supabase broker and streams normalized JPEG output. It does not run the codec on
Edge, send5MB through the buffered gateway or expose Storage URLs/keys. This is
local qualification, not hosted acceptance or erasure proof. See the consolidated
implementation/approval sequence in [the launch execution handoff](beyuno-beta-launch-execution.md).
Historical bundle/test pins above remain historical and must not be mixed with new source.
