# English legal release, explicit preference consent and bounded retention

Local preparation only, 11 November 2026. Owner-confirmed Cloud baseline 58; this
work did not query or mutate Cloud. Existing 58 sources, candidate 59, protected
Alex–Mira records and runtime are untouched. Supabase Free + Netlify Starter only.
No service, schedule, LOGIN, secret, deployment or Git checkpoint is activated.

## Concrete implementation

Primary review documents are `docs/legal-drafts/en/terms-of-service.txt` and
`en/privacy-policy.txt`. New corresponding Romanian translations are under
`docs/legal-drafts/ro/`; the original two Romanian drafts remain byte-identical.
The review config remains approved:false, manifest installable:false.

The public registration JSON still defaults to enabled:false. Its strict parser
now optionally accepts exactly translations.ro.terms/privacy, each independently
versioned and SHA256-verified with the same bounds and text-only rendering. No
external translation URL, HTML execution or arbitrary locale is accepted. Changing
or withdrawing either translation invalidates the in-memory Terms choice too.
The preparer still registers exactly two PRIMARY document rows at ledger 58;
Romanian versions/hashes are retained in the reviewed release artifact. Auth still
records only the primary English Terms version, never a fabricated Privacy or
sensitive-data acceptance. Any edit to either language requires paired release
version review and owner approval; do not reuse an approved primary version for
changed translation bytes. Legal pages offer English/Română without a general
application localization framework.

### Candidate 60: 20261111160403_sensitive_dating_consent.sql

Requires 59, exact historical ledger/source pins, empty Auth/application/object
baseline, private buckets and closed publication/beta/push. No backfill or legacy
consent inference. It adds:

- Append-only private preference_consent_events: user, revision, request UUID,
  notice version+digest, specific purpose, grant/withdraw, authoritative session
  and server timestamp. No preference values or credentials are copied to it.
- Self-only get/set RPCs. A confirmed available account, current owned nonexpired
  Auth session, exact current bilingual notice and explicit p_confirm:true are
  required. Grant also requires current Terms acceptance and active Privacy
  metadata. Same-request replay is an old acknowledgement, never a renewed grant.
- Consent-revision-fenced save RPC and a transaction-bound, immutable write receipt. Direct browser INSERT/UPDATE column grants are removed, with no new owner-ID write permission. A delayed request or old acknowledgement cannot restore preferences after withdrawal/regrant.
- Restrictive RLS and a write trigger on dating_preferences, added to existing
  ownership/deletion policies. Browser-facing SQL cannot read/save preferences
  without active consent. Client services also refuse before a table operation.
- In-place, source-hash-checked patches to matching_current_facts and the
  candidate 59 production_release_enabled helper. OIDs, owners, ACLs, search paths
  and all old predicates remain; absent consent cannot supply matching inputs.
  Each eligible participant selected by the existing exact-cohort release requires a current grant
  strictly before 19:55 Europe/Bucharest. No clock, fairness, pair, cutoff or
  publication contract is relaxed.
- Withdrawal immediately removes current preferences, revokes automatic
  disclosure through its existing RPC, captures eligibility changes and records
  a historical-data review request. Existing conversations are not ended. The
  existing disclosure revision/photo-consent checks prevent an old gallery
  approval from reviving on reenrollment. Own-profile/gallery eligibility remains
  separate; matching consent is not required merely to access an owner's gallery.

The React gate has no preselected choice and offers the same purpose in English
and Romanian. It reloads authoritative status after a write, hides/locks during
revalidation without silently destroying the preference draft, clears the form
on confirmed withdrawal, and handles lost acknowledgements through explicit
reload. Account keys and verified-member RPCs preserve session boundaries.
No blanket consent for sensitive profile/chat/report content is invented.

### Candidate 61: 20261111160404_bounded_privacy_retention.sql

Requires 60, pinned sources and the same empty/disabled installation baseline.
It creates a NOLOGIN privacy_retention_backend capability, not a credential.
No existing LOGIN membership is changed. Its only execution grants are a bounded
metadata planner and bounded cleanup function; no direct table grants. Owner
policy approval is separate from installation and does not follow legal-text
approval automatically. Wrong digest/confirmation, unsafe role or signed actor
fails closed. Maximum 50 objects per call, global lifecycle serialization, no
automatic retry. External calls must use statement_timeout 5s and lock_timeout 2s.

Candidate rules: unconfirmed 7d; closed history/snapshots 30d; reports without
sanctions 90d; completed sanctions/appeals 180d; delivered email review 30d. Provider
logs remain outside this SQL worker; proposed 7/30d is NOT enforced there.

Mutable report descriptions and completed appeal explanations can be redacted
only after approval and the deadline, with no active related investigation,
sanction, pending appeal or explicit hold. Original payload digests and outcome
receipts are retained; immutable audit/notice/receipt content is not rewritten.
Minimal sanctions, prior pair/fairness rows and all historical clocks survive.
Holds have specific scope/reason/evidence digest, a 30-day review date and an
append-only hold/clear history. Overdue review is not permission for blind deletion.

**Deliberate, visible limits:**

- Messages and matching snapshots are immutable under existing contracts. Due
  objects receive blocked_immutable_evidence, not a false deletion receipt.
- Unconfirmed Auth accounts receive blocked_external_auth. No SQL DELETE against
  managed Auth is substituted for the authorised Auth lifecycle. An external
  authorised deletion mechanism is still needed for a 7-day erasure promise.
- Migration 58 email attempt/payload fences remain byte-for-byte intact. An overdue
  delivered row is reviewed/held, not reset, erased or retried as a fresh email.
- No provider/local diagnostic log purger or retention guarantee is added.
- Photo-bearing account deletion, Storage erasure evidence, cleanup debts and
  late-write fences are unchanged. No photo bytes or Storage operations occur.

These limitations prevent claiming that all proposed periods are enforced. A
full history-erasure promise needs a separately reviewed representation/procedure
that preserves necessary immutable proof while eliminating unnecessary personal
payload; it is not solved by disabling triggers or generic administrative DELETE.
The current candidate records the unmet obligation for action, not indefinite
retention approval. Admission cannot rely on a promise the implementation lacks.

## Focused local verification

Use the existing isolated PostgreSQL 17/WASM dependency, PGlite 0.3.16. No Docker,
local Supabase startup, linked project, account, migration or fixture in a real
runtime is used. The fixture substitutes ONLY its database name and independently
calculated historical prefix representation; candidate source bytes and stored
function bodies are unchanged. It uses real relevant historical guards/functions
on reduced baseline tables, not a claim to emulate every Supabase service.

    RUN_PRIVACY_RELEASE_SQL=1 node --test tests/privacy-consent-retention-sql.test.mjs
    node --test tests/preference-consent.test.mjs tests/legal-bilingual-release.test.mjs tests/romanian-legal-review.test.mjs

Ordinary form harnesses explicitly model already-consented users; the dedicated
SQL/service/browser cases test refusal, grant, withdrawal, wrong sessions, stale
revisions, old receipts and lost acknowledgements. A single-process WASM test is
not proof of production multi-session locking; hosted concurrency remains an
acceptance gate. The existing global lifecycle lock is retained.

The installed Supabase CLI was absent from PATH. A local official 3.1.0 binary was
checksum-verified from the official release and used only for migration new in
an isolated workdir. It did not link, start, migrate or contact either database.
Candidate filenames were produced by that CLI; no existing migration was renamed.
An npm package-lock-only dependency attempt was rejected by the existing remote
package policy; no bypass or new package installation was performed. SQL checks
use the already available PGlite, consistent with the earlier opt-in SQL suites.

## Minimal deployment order — NOT authorised by this document

1. Owner confirms controller name, receiving contact and actual provider/legal
   bases/transfer facts, reviews BOTH languages, and resolves retention and
   sensitive-report processing conditions. Review and approve exact text/versions;
   retain approved:false until that happens. A policy approval does not waive
   photo erasure or authorize a Cloud operation.
2. Prepare the existing registration bundle from the final approved configuration
   into a NEW private directory. Separately authorize exactly two legal metadata
   rows at ledger 58. Fresh project/role/source/Auth/activity/lock checks; require
   REGISTRATION_LEGAL_REGISTERED and independent REGISTRATION_LEGAL_READONLY_VERIFIED.
   Keep the public release file disabled. Preserve ledger 58.
3. Separately authorize the existing inert 59 installer; require its approved
   preflight, RELEASE59_COMMITTED and RELEASE59_READONLY_VERIFIED/59 before 60.
4. Review and separately authorize guarded atomic installers for 60 then 61, each
   recording EXACT candidate source in one ledger statement in the same transaction.
   This task prepares REVIEW artifacts, not installable/approved installers. Never
   send the bare migration source and then append a ledger row in another request.
   Require independent consent/security verification at 60 before 61 and
   PRIVACY61_READONLY_VERIFIED/61 after 61. Verify all prior ledger rows unchanged,
   Include the supported PostgREST schema-cache reload notification in the separately
   reviewed atomic installer so new public RPCs can be resolved after commit;
   verify RPC availability during controlled acceptance, without retrying writes.
   Verify all four original LOGIN memberships unchanged, empty users/objects, two private
   buckets, clean-init/publication/push off and Auth signup/anonymous off.
5. Build/review a NEW disabled backend artifact accepting the exact 61 prefix;
   matching business invocation now requires 61 even if legacy release flags are
   set. Do not reuse old deployment manifests after source changes. Separately
   authorise backend/SMTP provisioning and deployment; no secrets go to Netlify.
6. Resolve outstanding erasure/retention limitations, verify actual email, then
   separately authorise controlled invited-account hosted acceptance. Test consent
   refusal/withdrawal, natural-time matching, chat/disclosure, photo gating,
   privacy/deletion and phones before any broad admission or activation.

No new standalone connectivity diagnostic session is required. Actual restricted
connection/security acceptance belongs to backend deployment. On any uncertain
hosted outcome STOP, inspect the committed prefix/read-only state, and do not
retry, repair the ledger, or roll back committed migrations automatically.

## Preservation and rollback

Migration installation alone creates no consent, users, permits, approvals,
cleanup run, schedule or provider request. Before any cleanup policy approval,
operators must review categories, holds, source pins and dry-run metadata. Stopping
an authorised worker/schedule prevents further work; it cannot restore redacted
text. Do not drop schemas, delete receipts, roll back 59–61 or revive cleared data
as an automatic recovery. Restoration from any approved backup must reapply
revocations/deletions. Every hosted mutation still requires explicit authorisation.

## Final verification evidence — local only

The focused 17-file offline run passed 258 checks, zero failed/skipped, including
isolated PostgreSQL 17 candidate execution, source/ACL/trigger checks, consent
refusal and withdrawal, stale save fencing, deadline/hold handling, legal hashes,
registration, onboarding and restricted adapters. The five mocked Chromium suites
passed 48 checks, zero failed/skipped: registration/legal EN+RO, disclosure,
profile/preferences, private-photo/chat lifecycle and account privacy/safety.
All remote application requests were mocked or blocked. These are not hosted,
Firefox, real-device, SMTP or production concurrency acceptance results.

TypeScript/Vite build and lint passed. Lint retains one pre-existing unused-variable
warning in tests/rpc-security-test.mjs. Vite retains the existing large-chunk
warning. No historical migration was modified. No Cloud queries/mutations,
Docker operations, protected-runtime access, staging, commits or pushes occurred.
