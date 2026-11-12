# Photo-erasure decision — owner review only

11 November 2026. approved:false; installable:false. Photo-evidence scope only.
No backend, migrations, packaging, routes, PWA, credentials or hosted state changed.
Agent2's shared integration files were inspected read-only and are not edited here.

## Decision

Recommend **provider-managed application deletion**, using existing Supabase Storage
and existing revocation/journaling. This is the shortest practical architecture,
without a new provider, subscription, key-management service or storage rewrite.
It is an explicit replacement of the present independent physical-absence evidence
requirement, NOT proof that the present requirement is met. It is not approved.

Under the current requirement: NO-GO for photo-bearing accounts. Public Supabase
interfaces do not provide a supported per-object backend/media-erasure attestation.
No documented Free feature was found that supplies one; a paid upgrade is not assumed
to supply it either. This is an observability gap, not evidence that deletion fails.
Even the local filesystem verifier establishes path absence, not forensic disk wiping.

## Actual primary evidence, checked11 November2026

| Source | Documented assurance | Limit |
| --- | --- | --- |
| [Storage deletion](https://supabase.com/docs/guides/storage/management/delete-objects) | API deletion is described as permanent and unrecoverable. SQL metadata deletion can orphan bytes. | Not a per-object media/replica certificate or physical cleanup deadline. |
| [Partial-upload cleanup](https://supabase.com/kb/troubleshooting/storage-clean-up-partial-files-from-failed-or-aborted-uploads) | Failed/aborted-upload partial files are cleaned automatically; customers cannot inspect that backend. | No per-upload completion API or maximum cleanup interval stated. Escalate unresolved discrepancies to support. |
| [Database backups](https://supabase.com/docs/guides/platform/backups) | DB backups exclude Storage object bytes; restoring a DB backup does not restore deleted objects. | Does not enumerate Storage's internal resilience/retention copies. Do not infer Free daily backups from generic DPA wording. |
| [DPA](https://supabase.com/legal/customer-resources/data-processing-addendum), version1 Aug1 2026 | Forms part of the relevant service agreement; provides earlier service-function deletion, processor assistance, documentation/audit provisions. | Applicable customer terms must be reviewed. Agreement-end30-day return window is NOT an object-delete SLA. Physical audits require agreement and customer expense, not a free per-object certificate. |
| [Smart CDN](https://supabase.com/docs/guides/storage/cdn/smart-cdn) | Pro+ Smart CDN documents invalidation propagation; browser copies differ. | Not a Free erasure guarantee. Beyuno must retain authenticated/no-store delivery and no public photo URLs. |

Relevant GDPR obligations include erasure without undue delay where applicable and
sufficient processor guarantees/accountability, not an invented blanket one-month
physical-media deadline: [GDPR Articles5,12,17,28](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng).
This assessment is a technical proposal, not certification of legal compliance.

## Smallest proposed evidence standard

Application-controlled photo deletion may be recorded only when ALL hold:

1. Access/session/peer permissions revoked through existing SQL contracts; new upload,
   processing and gallery writes fenced. Client tokens and mutable headers never
   authorise erasure. Existing mutual consent and revision checks are unchanged.
2. A durable unique inventory covers EVERY intended write key: current/retired
   processed assets, quarantine chunks, pending/failed/abandoned writes and known
   partial operations. Inventory must exist before external PUT dispatch. No arbitrary
   bucket traversal or object-key logging. Metadata absence alone is insufficient.
3. Exact-scope Storage API deletion is acknowledged, and subsequent privileged exact-key
   reads/info establish typed object absence. Confirm valid server authority/positive
   control so wrong credentials, RLS denial, rate limits, redirects, HTML/gateway404s
   or inaccessible buckets cannot masquerade as deletion. Preserve request/fence binds.
4. All known in-flight writes/processing are settled; revision/fence remains unchanged
   across checks; no known cleanup debt. Reservation expiry alone never settles a PUT.
   Lost acknowledgements/late writes require the existing bounded reconciliation path,
   not a blind retry or a new upload ID. If a late write can still arrive, stay pending.
5. Owner records diligence on applicable provider terms, automatic partial cleanup,
   internal-copy/retention uncertainty, exceptional retention and restore behaviour.
   The proposed standard relies on those provider assurances; it does NOT require
   a fictional independent inspection of hidden storage before every user deletion.
   Seek clarification for material gaps, but do not invent provider guarantees.
6. Keep minimal, access-controlled receipts and reconcile debt. A proposed24-hour
   operator escalation target is an operational response target, not physical-erasure
   proof or a provider SLA. No indefinite silently pending cleanup. Notify/request
   provider assistance when needed; preserve rights-request response obligations.

Record separately: access revoked; exact API request acknowledged; current namespace
absence verified; known writes settled; provider diligence reviewed; provider physical
absence NOT independently verified. Never map these into the existing physical proof
flag, existing `verified_at` evidence, or `erasure_complete:true` automatically.

Account deletion can have an honestly defined application/service completion state
under the proposed contract AFTER Auth, profile, history and other retention duties
also pass. Photo evidence alone does not complete the whole account request. Retained
provider copies/exceptions and necessary audit data must be explained and governed.
Another participant's screenshots/saved copies cannot be promised erased by Beyuno.

## Why cryptographic erasure is not the quick fix

Existing crypto.mjs gives quarantine AES-256-GCM with a per-upload random DEK wrapped
under a long-lived KEK. It protects temporary originals, not stored processed JPEGs.
Nulling wrapped_key in the live database or destroy() zeroing a process-local buffer
is not proof that all recoverable KEK/wrapped-DEK copies are gone. A DB backup could
retain a wrapped key; the surviving KEK could decrypt it. Original and processed
plaintext also exists briefly during image processing/delivery and can be copied by
an authorised recipient. Provider at-rest encryption is not per-asset customer key
revocation.

An actual crypto-erasure contract would require application encryption of ALL stored
photo variants, per-asset key lifecycle with independently erasable keys, treatment
of key backups/caches/restores and verified deletion of all recoverable key copies.
That is extra implementation and operational scope; existing global-KEK wrapping
cannot establish it. It still would not establish physical byte absence. Do not
rotate one global key to delete an account: it can destroy unrelated users' photos.
[NIST SP800-88r2](https://csrc.nist.gov/pubs/sp/800/88/r2/final) distinguishes media
sanitisation/cryptographic erase; no NIST compliance claim is made for current code.
Recommend no crypto/storage rewrite for this beta release.

## Exact owner decision requested

> I approve, for implementation and testing only, replacing Beyuno's photo deletion
> evidence requirement with provider-managed application deletion as specified in
> this proposal: authoritative revocation, complete fenced inventory, exact Storage
> API deletion plus typed authenticated absence, settled known writes and cleanup
> debt, and reviewed provider assurances. I accept that this does not independently
> prove physical erasure of provider-held copies. I require distinct truthful receipts,
> documented retention/exception handling and preserved authentication, consent and
> privacy safeguards. This approval does not authorise Cloud changes or photo activation.

If the owner does NOT accept that explicit contract change, request Supabase evidence
satisfying the original physical-absence requirement. Do not keep repeating API probes;
they cannot reveal inaccessible backend files. No currently verified code-only route
meets the original requirement on Free. A declaration that users consent to weak
security or waive erasure rights is NOT an alternative.

## Minimal implementation after policy approval — Agent2 dependency

Do not change existing physical verification semantics in place. Prepare one narrowly
scoped forward-only evidence/journal addition after the coordinated migration prefix
(Agent2 owns numbering/compatibility). Add provider-managed disposition separate from
physical proof, immutable per-object receipts, a privileged owner-approved policy
record/version, and a narrowly scoped completion function. Keep policy inactive by
default. Preserve old physical gate and all original RLS/capabilities. No broad env
flag can replace the authoritative policy decision.

Then adapt these shared files under Agent2 coordination, NOT in this task:
- scripts/account-privacy/cloud.mjs: current gate, softDelete scope, three-function SQL
  allowlist and completion assumptions block photo jobs. Do not call
  privacy_object_verified to turn API absence into old physical evidence. New SQL
  signatures/grants must be exact and separately reviewed, never widened arbitrarily.
- Installed privacy_job/finish contracts and ingress journal interactions: capture
  quarantine/retired/late-write evidence before deleting journals or soft-deleting
  credentials. Recover failures without prematurely removing the scope needed for
  cleanup. Completion must leave other justified retention duties visible.
- scripts/private-photo/storage-transport.mjs: current generic HTTP404 handling is
  insufficient as new evidence. Tighten typed authoritative absence/authority checks
  before using it in the proposed completion path; do not weaken existing strict gate.
- Receipt/legal presentation: use a distinct application-deletion result and explicit
  provider-retention limitations, never a renamed physical-proof claim. Agent2 owns
  packaging, function deployment, role/ledger integration; this task does not edit it.

Reuse existing exact-key transports, SQL fences and bounded cleanup. Add fake-provider
checks for duplicate requests, late writes, lost ack, wrong authority/generic404,
revoked session, partial deletion, retry/recovery, retired versions and unrelated
asset preservation. Then separately authorise one bounded hosted generated-photo
acceptance: upload/process/revoke/delete with failure recovery and preservation
checks. No real friend photos until that acceptance and activation authorisation.

## Safe local work delivered now

New scripts/photo-erasure-review/observations.mjs validates bounded, counts-only
observations for OWNER REVIEW. It has no API/DB/filesystem/credential access and is
not imported by the application. Even complete synthetic observations return
runtime_authority:false, physical_erasure_verified:false, erasure_complete:false.
It does not verify provenance of submitted booleans/counts or certify provider
behaviour; future integration must obtain exact bound receipts authoritatively.
New owner-policy-proposal.json remains approved:false, installable:false.

No existing runtime gate, migration, backend route, encryption contract, legal text,
shared deployment file or Agent2-owned file was changed. Twenty focused new tests
pass, including generic404/denial, unsettled writes, mismatched fences, incomplete
inventory, cleanup debt and unconditional refusal to authorise physical erasure.

Conclusion: provider-managed deletion is the shortest defensible recommendation,
subject to actual owner/provider diligence and the explicit replacement decision.
Policy approval alone does not enable photos. After reviewed implementation and
hosted acceptance, photo-enabled beta can proceed without new hosting. Under the
unchanged original physical-proof contract it remains NO-GO.
