11 November language/privacy update: English is now primary; current English drafts and new Romanian translations are in docs/legal-drafts/en/ and ro/. All remain unapproved. See docs/beyuno-privacy-release-60-61.md for consent60 and bounded retention61, their limits and the new requirement for ledger61 before matching dispatch. Earlier Romanian-only instructions below are superseded. No Cloud mutation occurred in this update.

# Controlled friends-beta release — local candidate, not installed

11 November execution status:57/58 installed and independently verified, ledger58.
Standalone temporary matching diagnostics remain suspended. The next dependency
is explicit review of the Romanian legal drafts, then a separately authorized
two-row legal metadata installation at ledger58 before59. Matching connectivity remains mandatory before dispatch
activation, integrated into actual backend installation. No new controls are to
be generated. Romanian drafts in `docs/legal-drafts/` are NOT approved/public text.
Local Romanian legal/consent presentation now validates the unchanged canonical
disclosure notice before rendering its translation. It does not record new
special-category consent. Before admission, resolve the durable separate consent
gap and the enforceable retention policy identified in
`docs/legal-drafts/pastrare-date-propunere-ro.md`; the three-month beta review
does not delete accounts. No photo-erasure requirement has changed.

10 November 2026. Only existing Netlify Starter and Supabase Free. No hosted
mutation or matching-readiness execution was performed by this implementation.
Supabase CLI3.1.0 and `migration new --help` were checked; the new filename was
created by the local CLI in an isolated preparation directory, then moved to pending.

## What is implemented

Candidate59: `supabase/pending-migrations/20261110212246_matching_beta_release.sql`.
SHA256: `f7e8a020f0acde795c92779a88767b98800ddddd8b696b355f7d5b91c91376f0`.
The existing56 migrations and candidates57/58 remain byte-identical.

The original operational_boundary row and CHECK(NOT production_enabled) remain
unchanged. A separate private, RLS-protected permit authorizes one calendar date
and the exact complete active invited production cohort,2–32 members. No permit
is inserted by installation. Only the actual postgres session with role none can
authorize or revoke. Browser, service_role and matching workers have no direct
permit/function privileges. No extra worker capability grant is introduced.

An owner must authorize today or tomorrow before that date's19:55 Bucharest cutoff.
The cohort must consist of newly admitted, confirmed, non-anonymous, non-deleted,
non-banned accounts with clean-initialization provenance. Enrollment, profile,
preferences, explicit disclosure, safety, blocks, history and pair eligibility
are STILL independently decided by the original matching implementation.

The permit is usable only on its date, before22:00 Bucharest. Exactly six reviewed
function bodies replace seven reads of the permanently false flag with the new
permit check. Every source hash, function owner/definer/search-path and old ACL is
checked. Everything else in those bodies, including original precompute_validate,
fairness projection, input digests, publication locks, leases,19:55/20:00/22:00
rules, expiry and idempotent completed receipts is retained verbatim. No solver,
clock, synthetic origin or result shortcut. Cohort drift stops NEW work. The owner
can revoke; permits cannot be deleted, rewritten or reauthorized for that date.
Re-admitting the exact cohort can restore an unrevoked permit until expiry; this
is not a substitute for deliberate owner revocation when a permanent stop is needed.

The existing lifecycle gate serializes owner authorization/revocation and matching
publication. Revocation waits for an already admitted transaction rather than
pretending it can undo a committed match. Existing conversation authorization and
due finalization remain independent of admission of new rounds. A new date needs
another explicit permit; this bounded acceptance release is not unlimited public
matching. No guarantee that the solver will pair particular users.

Hosted adapters accept only exact pinned56/57/58/59 prefixes. Operational email
accepts58 or59 only AFTER the exact ledger/source verification; provider's24-hour
dedupe is still backed by migration58's durable attempt/payload fence.

## Dependency order and exact hosted approval scope

All steps below are proposals. Owner approval is required before every hosted
mutation category; they can be authorized together with conditional ordering.
Stop on the first failure/uncertainty. No automatic retry, reset or repair.

1. Verify owner CLI/read-only administrative access and name-only secret inventory.
   Do not run or renew standalone matching-readiness sessions. Their local controls
   remain preserved; no secret entry is required for the next schema batch.
2. Completed: fresh target/project/Free/Auth closure/ledger56/capability/preservation/
   activity checks and reviewed57 then58 installation, with independent checkpoints
   and final preservation/role/RLS verification at ledger58. Do not rerun. Used57 manifest
   `68b3491e3bf8ff31e7063e9183f19c537c2d03a29d9e822127dd68e2ed521211`
   and paired58 manifest
   `b6e5f9cd675f20f049dd72c44b0b4d67486e2a71d4fe8ceb79361efb2c22ae05`.
   Still no users, beta, signup or push.
3. Owner supplies approved legal text, versions and exact hashes. Use the existing
   registration preparer, then separately authorize its legal metadata insertion
   at ledger58, while empty. Publish no enabled registration file yet. No invented
   legal documents, false erasure claims or extra database fields.
4. Review the new59 bundle:
   `.local/beta-readiness/matching-release59-final-reviewed-20261110`;
   manifest `d829fe5afe66f7091b99ea6fe16a789071683211bba4b9d4c80139c139fef57c`.
   Fresh independent project/role/Auth closure/locks checks, then00-preflight.sql
   requires RELEASE59_PREFLIGHT_VERIFIED/58. Run059 installer ONCE and require
   RELEASE59_COMMITTED, then90-verify.sql/RELEASE59_READONLY_VERIFIED/59. The ledger
   insert is in the same transaction as the schema/source checks. No permits,
   signup, schedules or workers are created. On uncertainty run95 read-only
   reconciliation and stop; never rerun blindly. Earlier unapproved preparation
   `matching-release59-reviewed-20261110` is superseded; do not mix bundles.
5. Review and provision only the existing dedicated push/privacy/email LOGIN
   capabilities needed, and corresponding Supabase-only server secrets. Existing
   four LOGINs remain unchanged. Project-wide visibility requires explicit acceptance
   beyond matching. Never use administrator credentials in workers or Netlify.
6. Configure Auth hook `private.check_signup_age`, exact canonical callback/reset
   redirects, verified Resend Free SMTP and existing templates. Keep signup closed.
   Configure generic operational email through the existing HTTPS transport and
   migration58 fence. Owner supplies sending-only keys, domain/DNS verification,
   tracking-off choice and actual sender. No API key exists in source or bundles.
7. Deploy reviewed disabled/current real Edge integration plus the credential-free
   solver and native image preview, and verify actual runtime/readiness/negative
   paths. No Netlify production replacement until explicit promotion approval.
   Include restricted matching read-only connectivity here, under the exact
   installed ledger prefix, before any activation. Retain all authentication,
   TLS/SCRAM/database-hop/identity/capability checks and stop on failure; this
   removes a separate diagnostic cycle, not an essential security prerequisite.
   Keep photo upload/deletion blocked until hosted processing qualification AND
   the independent erasure-policy/evidence decision are implemented and accepted.
8. With approved legal/privacy/operator readiness: authorize empty beta initialization,
   exactly the consenting friends' invitations, closed-to-others server admission,
   canonical frontend release and two verified adult accounts. No synthetic-scope
   shortcut. Complete onboarding/preferences/disclosure before the real cutoff.
9. Owner explicitly authorizes one date/cohort/evidence permit. Template ONLY:

       select private.authorize_production_round(
         DATE 'OWNER_APPROVED_DATE',
         ARRAY['FRIEND_A_UUID'::uuid,'FRIEND_B_UUID'::uuid],
         'OWNER_APPROVAL_UUID'::uuid,
         'OWNER_APPROVAL_EVIDENCE_SHA256',
         'owner-approved-invited-beta-round');

   Values are placeholders; never execute them unchanged. Use privately verified
   exact IDs, not browser-supplied matching targets. Cohort sorting is canonical.
   Runtime matching requires both existing owner flags and the authenticated
   invocation token; the permit never starts an invocation or changes an env flag.
10. Authorize bounded matching calls/schedules, then the actual natural20:00–22:00
    solver publication. Inspect sanitized counts/deadline. Chat/Realtime/Discover/
    Keep/Connections and actual next-day20:00 expiry/finalization use existing RPCs.
    Explicitly approve notification recipients/devices/provider dispatch. Inactive
    schedules and free quotas must be checked before activation; no paid fallback.
11. Complete `scripts/hosted-acceptance.mjs plan` on desktop/Android/iPhone. Real
    inbox delivery, reconnect/background, private photos and truthful deletion
    evidence must pass. Mocked browser and in-memory SQL are not Cloud acceptance.

Rollback: revoke the exact permit by approval ID using
`select private.revoke_production_round('APPROVAL_UUID'::uuid);` with separate
owner approval. Stop authorized admission/workers, restore compiled-disabled code
and the prior frontend deploy if approved; preserve accounts, receipts, journals
and already published conversations. Never drop the original seal, delete history,
remove operation locks manually or rewrite installed migrations. Permits contain
private cohort identifiers and approval digests; access/retention is part of the
owner's approved audit policy, not public logs or acceptance screenshots.

## Remaining real blockers

- Cloud59 installation/security/readiness has NOT been performed. Its core SQL
  was tested in isolated PostgreSQL with explicit fixture-only clock/dependencies;
  original matching behavior is covered by its existing regressions, not a new
  claim of complete Cloud publication proof. The generated installer/verifier still
  needs fresh authoritative Cloud preflight and separately authorized execution.
- Managed physical-erasure proof remains unavailable. Storage acknowledgment/404
  and quarantine encryption do not unblock photo-bearing deletion. A separately
  approved evidence policy or adequate provider evidence remains mandatory.
- Owner legal text, verified sender/domain/Resend keys, extended project-secret
  trust, actual hosted processing, real email/push and phone acceptance remain.

Resend public setup: smtp.resend.com, username resend, port465 with implicit TLS,
password = owner sending API key. Auth SMTP and operational HTTPS are separate
uses; no broad key is loaded on clients. Free quotas documented at review time are
100 transactional messages/day and3,000/month (sent/received share allowance).
Verify the actual team's remaining allowance and keep paid overages/add-ons off.
Official sources: https://resend.com/docs/send-with-smtp and
https://resend.com/docs/knowledge-base/account-quotas-and-limits . No real email sent.

## Local verification and exact changed files

Combined selected run: 1,033 passed, zero failed, four legacy live-runtime tests
skipped. This includes isolated PostgreSQL57/58 privilege/fence tests, release
SQL, strict Session Pooler transports, photo pipeline/cleanup/deletion failure
checks, real native packaging and mocked Chromium registration/navigation.
The expanded release-focused rerun passed13 tests, including source-replay refusal
and generated installer integrity. TypeScript/Vite and output scanning passed;
lint has zero errors and the existing unused privateClient warning, and Vite has
its existing chunk-size warning. Generated photos/PG fixtures are local only.
Actual hosted image processing, email/push delivery, Cloud matching, physical
photo erasure and real phone acceptance remain unverified. The source patch was
executed in isolated PostgreSQL; the composed Cloud installer/verifier was generated
and hash-checked, not executed against a complete Supabase Cloud clone. Require its
fresh independent target preflight and owner review before installation.

Added: the pending59 SQL above; scripts/matching-release/candidate.mjs;
scripts/matching-release/installation.mjs; tests/matching-release-isolated.test.mjs;
this document. Modified: scripts/serverless/ledger.mjs;
scripts/serverless/safety-email.mjs; scripts/serverless/email-readiness.mjs;
tests/email-fence-worker.test.mjs; tests/email-readiness.test.mjs; the owner manual,
launch execution and hosted E2E handoff documents. No other prior work was removed.
111 protected historical migration/Linux source paths and exact57/58 hashes were
verified unchanged. Branch main and HEAD f4ffadca1f420d36ac57c6ea6bdce03147915348
remain unchanged, all work stays uncommitted, and nothing is staged.
