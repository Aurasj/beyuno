# Managed Storage erasure — evidence and owner decisions

Rechecked against official documentation 9 November 2026. On 17 November 2026 the owner approved the provider-managed deletion evidence contract recorded in production.
Approval UUID: `00000000-0000-4000-8000-000000000022`; policy digest: `1f7e3ddacc2c4137a0b75fe911933397af94d3c2b5990fb66ee6cbad4e334400`; evidence digest: `1d39be0af9e441d32004636a433274f38fa8d7ff662d57ae0535458a561d9b79`; review due: 17 December 2026.
The accepted evidence is limited to authenticated exact-key deletion acknowledgement and authenticated namespace absence. `physical_erasure_verified` and `account_erasure_complete` remain false. The approval did not enable photo dispatch, upload, processing or account deletion; no photo object was uploaded or deleted.
Photo-bearing account deletion remains blocked until the dedicated credential authority, two positive-control objects, hosted processing and deletion acceptance are installed and verified. Retention review is not full erasure.

## What supported evidence establishes

| Evidence | Establishes | Does not establish |
| --- | --- | --- |
| Exact-key Storage API remove acknowledgement | Provider accepted the specified deletion | Independent enumeration/absence of every hidden backend copy |
| Authenticated exact-key read/info absence | Current supported object namespace is inaccessible | Absence of partial uploads, internal remnants, all replicas or media sanitization |
| Storage metadata absence | No matching current catalog row | File absence; SQL-only deletes can leave orphan objects |
| Provider deletion documentation | Supabase describes API deletion as permanent and unrecoverable | A signed per-object backend-erasure receipt or bounded cleanup deadline |
| Database-backup documentation | Ordinary DB backups contain Storage metadata, not object bytes | An exhaustive account of internal object-store resilience, caches or operator copies |
| Usage metrics / orphan investigations | Operational discrepancy signal | Exact per-object deletion proof |

Supabase's [deletion guide](https://supabase.com/docs/guides/storage/management/delete-objects)
requires the Storage API. Its [schema guide](https://supabase.com/docs/guides/storage/schema/design)
explains why catalog changes alone can leave files behind. The
[partial-upload guidance](https://supabase.com/kb/troubleshooting/storage-clean-up-partial-files-from-failed-or-aborted-uploads)
says cleanup is automatic and the backend files cannot be inspected by customers.
It directs unresolved discrepancies to support, without giving a per-object completion API.

[Database backups](https://supabase.com/docs/guides/platform/backups) exclude Storage
object bytes; this does not justify inventing an object-retention deadline. The
[DPA](https://supabase.com/legal/customer-resources/data-processing-addendum) provides
contractual/audit mechanisms. Its agreement-termination retention clause is not an
object-delete SLA. The [CDN guide](https://supabase.com/docs/guides/storage/cdn/smart-cdn)
also distinguishes edge invalidation propagation from browser copies. Beyuno's private
delivery remains authenticated/no-store, with no public or signed gallery URLs.

No supported public per-object API was found that proves the current Beyuno physical
absence requirement across backend partial files/remnants. This is an evidence gap,
not proof that Supabase fails to delete. The local filesystem verifier proves a
different, directly inspectable path/mount condition; it is not a disk-overwrite audit.

## Decision recorded and alternatives considered

1. **Retain the present contract and request provider evidence.** Ask Supabase for
   supported deletion/audit evidence, coverage of original/versioned/partial objects,
   cleanup/retention bounds, and treatment of replicas/caches. Determine whether it
   can be bound to exact synthetic object versions and request IDs. Do not assume a
   support response will supply a per-object attestation. Keep deletion blocked until
   the reviewed verifier can consume evidence satisfying the approved requirement.
2. **Selected: provider-managed deletion/retention contract.** The owner approved
   the exact bounded evidence model on 17 November 2026. Accept exact-key authenticated
   Storage API deletion acknowledgement and authenticated namespace absence; preserve
   uncertain outcomes and cleanup debt; record provider-internal copies/replicas and
   retention as governed by reviewed provider arrangements, without inventing a
   physical-cleanup deadline. This does not prove physical erasure or whole-account
   erasure, and does not itself enable the photo pipeline.
3. **Approve a different storage/evidence architecture.** For example, encrypt every
   processed gallery object with separately managed per-asset keys and audit key
   destruction, or use storage with evidence meeting the original requirement.
   Quarantine encryption alone does not cover currently stored processed JPEGs.
   Cryptographic erasure is not physical absence and requires an explicit contract
   decision. No encryption/storage rewrite or VPS purchase is authorized by this note.

Until a decision is implemented and verified, hosted acceptance may test immediate
access revocation and staged retention behavior, but must not label photo-bearing
account deletion or full public-beta privacy readiness as passed. Do not create a
photo-bearing test account without separately approving its preservation/recovery
plan; cleanup cannot be promised while the evidence gate is unresolved.

Local operator tooling now supports `privacy:hosted -- --inspect-erasure <request>`.
This is an explicitly scoped read-only inspection, requiring separate execution
approval and future dedicated privacy credentials. It returns gallery counts,
quarantine debt, prior ledger-verification counts and missing evidence categories;
it never treats those historical flags as current managed-backend proof. It does
not contact Auth/Storage or write the journal. `privacy-event` reuses the same
blocked processing path and is inert without a separate owner flag/trigger secret.
Neither an operator report nor a local mock is a provider attestation.

## Approved provider-managed deletion policy — evidence boundary

Rechecked 10 November 2026. No public provider API establishing per-object backend
physical absence was identified. The two free WASM resource investigations do not
change this independent evidence gap. Neither the Free plan nor a paid plan is
assumed to provide a new erasure proof.

The selected **provider-managed deletion and retention** contract is approved by the owner. The immutable database review record binds the exact policy terms digest and a 30-day review deadline:

1. Revoke account sessions, relationship/photo access and gallery-version permissions
   immediately under the existing SQL lifecycle gates. Stop new reservations and
   reconcile all uncertain/late quarantine writes before claiming asset coverage.
2. Journal exact original/quarantine/processed object versions privately; delete through
   authenticated Storage APIs only. Verify exact-key current read/metadata absence and
   retain cleanup debt whenever any acknowledgement or absence check is uncertain.
3. Separately obtain provider-supported information covering partial uploads, backend
   cleanup, replicas/caches and exceptional retention. Record missing bounds as unknown;
   do not invent a ten-minute or other physical-cleanup deadline from reservation expiry.
4. Record distinct evidence states: access revoked, API deletion acknowledged,
   current namespace absence verified, provider retention evidence reviewed, physical
   erasure unverified. Exports/receipts must preserve these distinctions. The API must
   not report `erasure_complete:true` merely because the request or deletion succeeded.
5. Keep only justified, access-controlled audit/deletion evidence with an approved
   retention schedule. Do not publish object keys, hashes correlated to users, raw
   photos or identifiers in application logs or acceptance reports.

The policy approval is installed, but the operational implementation is not yet enabled. The separately restricted Storage credential must be registered by digest, together with reviewed access-scope evidence and two existing owner-controlled positive-control objects (one in each private bucket). Then the hosted deletion/processing path must pass its bounded acceptance. Legal wording, retention/history policy approval and provider-arrangement review remain separate. The approved policy does not claim independently verified physical absence; if that stronger requirement is reintroduced, the current provider evidence does not satisfy it.
