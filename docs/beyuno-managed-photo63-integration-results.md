# Managed photo63 integration — local verification

11 November 2026. Completed local integration; no hosted mutation, credentials,
deployment, activation, commit, push or protected-runtime operation. The only Cloud
inspection was a read-only Storage column-type query, with no account/object rows.

## Changes

The supplied implementation manifest SHA256
7a62c96c9a8c2db0cdb3309ed5aab875bb1f48c1fc76b7db7216f80048a7a50b
and all seven component/source pins were verified before edits and remain unchanged.

Candidate63: `supabase/pending-migrations/20261111190358_provider_managed_photo_deletion.sql`; SHA256 `f6ef749e6362ee1b543202228b23c9a4f60b902f6d4e1b4fa44d022ef7850610`.
It adds ten private RLS-protected tables for policy/reviews, pre-PUT intended writes,
frozen inventory, jobs, claims, authority/control bindings, per-key API/namespace
receipts and reconciliation. Intended keys survive source pruning. New private
Storage fencing prevents late writes after deletion, including after asset pruning.
Original ingestion uncertainty is captured before cancellation can hide it.

The worker processes one exact durable request, at most25 keys/20seconds. SQL owns
claim UUIDs, monotonic fences and25-second leases; deferred COMMIT guards reject
expired evidence even if a caller ignores AbortSignal. Entire inventory, source and
Storage metadata coverage, receipt generations, authority, policy and cleanup work
are rechecked before managed application completion. Unknown writes/results remain
pending for separately approved reconciliation through existing ingress recovery.
No cleanup uncertainty is cleared by lease expiry alone.

Actual-credential SHA256 binds owner-reviewed full-object authority to two dedicated
positive controls, one per bucket. Each invocation performs authenticated bounded
positive reads with the same credential, hashes their streams and commits a claim
binding. It then uses the supplied exact DELETE/typed-absence transport. Bucket
metadata alone is insufficient. Owner renewals append review evidence; policy text
and prior evidence cannot silently change. Expired diligence fails closed.

The existing privacy LOGIN/capability gains exactly TWO restricted RPCs, for five
allowed signatures at63; older prefixes retain the original three. No worker gets
direct private/Auth/Storage table grants. Supabase-only configuration, strict TLS/
SNI/SCRAM, role validation and database trust are retained. Current disabled Edge
packaging includes managed deletion but compiles its dispatch OFF independently
of runtime flags. Netlify retains only credential-free solver and native photo compute.

A source-pinned forward correction lets genuine production beta baseline accounts
request deletion, while synthetic scopes/provenance remain barred. Separate managed
Auth/profile completion uses the supported Auth API and independent SQL checks.
Historical verified_at, operational_erasure_at, physical finalizer, quarantine
physical-debt rows, safety/fairness and retained history remain unchanged. Public
opaque receipts and the existing status page show separate managed stages; physical
proof and whole-account erasure remain FALSE. No API acknowledgment/absence or
quarantine encryption is represented as independently verified physical erasure.

Current Privacy amendments are merged verbatim into EN/RO, superseded contradictory
photo-block text removed, versions advanced to English v3 / Romanian v4 and hashes
regenerated. Terms are unchanged. Both languages remain unapproved. Before-images
are retained under `.local/beta-readiness/legal-before-managed63-20261111/`.

## Artifacts

* Schema review: `.local/beta-readiness/schema59-63-managed-final-20261111/manifest.json`
  SHA256 `2622f84417c7696c06cc5c9d36f1dea5ad6c6a2e5fa8ae24bc4ac76505303123`.33 hashed artifacts; approved:false/installable:false.
* Disabled backend/PWA/legal review: `.local/beta-readiness/backend63-managed-photos-reviewed-20261111/manifest.json`
  SHA256 `dc1dbbec8b3665350d8ec3c7005fc2e19aa5bd1b8beae6b1e9f59879fa8983eb`.120 hashed artifacts; no deployment/activation authority.
* The backend includes eight disabled Edge payloads, matching + privacy read-only
  readiness payloads pinned to63, two actual Netlify ZIPs, the guarded inactive
  scheduler and private unapproved legal-review copies OUTSIDE deployable dist.

All artifact/source hashes were verified after construction. Older62 artifacts
remain byte-preserved historical evidence; their source-input hashes naturally
precede this additive integration. Use only the new artifact for the current prefix.
Exact known62 compatibility remains; no arbitrary future migration is accepted.

## Verification

397 focused checks passed in the final scoped runs:329 executed backend/privacy/
PWA/component regressions,29 managed SQL/ports/status/installer/review checks,38
existing consent/retention/history regressions and one retained-ZIP acceptance.
The review check skipped in the broad run was executed with its SQL opt-in in the
29-check run; its nested checks are counted there, not skipped as a release gate.
No current failures remain.

Coverage includes atomic source+ledger63 installation and replay denial, old prefix
and function OID/ACL preservation, empty default policy, RLS/capability denial,
pre-PUT/pruned inventory, partial batches, explicit reconciliation, source/trigger
drift, stale claims, late COMMIT, lost API/SQL acknowledgments, failed positive
controls, changed authority, expiry, false-proof rejection and distinct account
stages. Existing signed solver, native5MB processing, gallery/ingress/debt, push/email
fences, built CSP and responsive PWA installation checks passed.

TypeScript, production Vite build and public output guard passed. Lint has zero
errors and only the pre-existing unused privateClient warning; Vite retains its
bundle-size advisory. Node24 is the packaging target; local execution was26.12.0,
with cached Deno2.9.6. The actual retained ZIPs ran after extraction outside the
checkout, including exact5MB generated-image processing and both compiled fuses.

Of88 baseline SQL/component/PWA/legal/config files,84 are unchanged and only the
four intended current legal files changed. All earlier migration sources, supplied
component files, PWA implementation, router, Netlify configuration, service worker,
manifest and icons remain unchanged. The protected runtime was not accessed.

Local fixtures are reduced PostgreSQL17/WASM and mocked/remote-blocked browsers,
not proof of hosted multi-session races, Supavisor sessions, provider behavior,
real inboxes, OS installation or independent physical erasure.

## Remaining gates and exact next operation

Owner approves final legal bytes, provider arrangements/retention and the proposed
runtime policy/credential-authority scope. From last-confirmed Cloud58, authorize
ONE bounded session: fresh closed-service identity/prefix/security/preservation
preflight; exactly two approved legal metadata rows at58;59→60→61→62→63, with an
independent checkpoint after each.63 requires PMD63_COMMITTED then
PMD63_READONLY_VERIFIED. Do not rerun57/58 or execute raw/unledgered sources.

Then separately authorize disabled backend deployment, Supabase-only restricted
credentials/SMTP, integrated matching/privacy connectivity acceptance and one
bounded generated-photo/cohort acceptance. Real processing, controls, typed provider
errors, interrupted writes, debt, concurrency, sessions, truthful receipts, inboxes
and physical devices remain hosted gates. Only after acceptance authorize the
reviewed active build, runtime policy and flags, signup/invitations, date/cohort
permit and inactive-to-active scheduler transition. Google OAuth is optional.

See [the exact acceptance procedure](beyuno-managed-photo63-acceptance.md). Nothing
in these local artifacts authorizes a hosted operation or weakens the original
physical-proof path.
