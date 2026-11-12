# Provider-managed photo deletion — Agent 2 integration handoff

11 November 2026. The owner approved LOCAL implementation of the proposal pinned by
`091e6fa461912ed29ff4c49978238bb925ee2cb4662089e531fe5af206e8be4e`.
The original proposal and review manifest remain immutable historical review records.
`local-approval.json` records the subsequent limited approval; it is not a runtime flag.
Deployment, new SQL installation, secrets, legal publication and photo activation are
not authorised by it. No hosted or protected-runtime operation was performed.

## File ownership and integration status

Agent 2 was not present in this session's collaboration roster. Only new isolated
files under `scripts/photo-erasure-implementation/`, its dedicated test file, this
handoff and two separately named legal amendments were written. Existing privacy
workers, SQL sources, canonical legal documents/review hashes, packaging, routes and
PWA files were left unchanged. Agent 2 must integrate these ports and amendments in
its owned files. This component is locally tested, NOT a deployable account-deletion
backend until the durable SQL port and the following acceptance checks exist.

## Implemented component

`coordinator.mjs` is an injected-port worker, disabled by default, bounded to at most
25 exact keys and 20 seconds per invocation. It validates immutable scoped snapshots,
rechecks live request/fence/inventory identity before deletion and evidence recording,
and refuses completion with incomplete receipts or any cleanup debt. Recovery is a
separate bounded operator/reconciliation invocation, never an automatic retry here.

`storage.mjs` is a pinned-project server-only exact-key transport. It checks both
bucket identities/private status and requires an independent authority check AND a
positive authenticated read control. It accepts only an acknowledged exact DELETE
and typed subsequent object absence, rejecting denied/bucket/generic errors, malformed
or oversized JSON, redirects and inconsistent error fields. Missing read authority
can resemble absence: a successful bucket metadata GET alone is NOT the authority
check. Never wire the callback to `return true` or a browser-controlled claim.

The mandatory callback must verify the actual deployed credential has reviewed full
object access in these buckets, and perform an authenticated positive read of an
existing controlled object through the same transport/credential. Do not log its
bytes, key, credential or URL. For an empty account inventory, use an already existing
controlled health object if available; absent a valid positive control, stay pending.
Creation of such a controlled object requires separate hosted authorisation. This
check must not rely on another user's gallery or return photo bytes to the worker.
Bind the authority evidence to this invocation/credential; do not reuse a stale
process-global success after rotation, expiry or denial.

Storage error shapes supported: HTTP404 plus `code:NoSuchKey`; legacy embedded404
with `error:not_found` (HTTP400/404); matching `code`/`error` variants. Conflicting
fields fail. Actual hosted response compatibility must be checked during the approved
acceptance test; local fixtures are not proof of the hosted provider version.

Output states: `disabled`, `pending`, `application_photos_deleted`. All outputs retain
`physical_erasure_verified:false` and `account_erasure_complete:false`. The component
never calls Auth deletion, `privacy_object_verified`, or the old physical verifier.
Counts and fixed codes only; no user IDs/object keys/credentials in public receipts.

## Required additive durable SQL contract (Agent 2 owns migration numbering)

Do NOT modify installed migrations or map this evidence onto historical
`account_deletion_objects.verified_at` / `privacy_object_verified` semantics.
Prepare a separate forward-only candidate following Agent 2's current approved prefix:

1. A versioned, owner-authorised managed-policy record, disabled by default. Include
   the reviewed applicable provider arrangements, partial-upload/internal-copy
   limitations and exceptional retention/restore handling. Provider diligence must
   be current for completion; absence of that record fails closed.
2. A durable unique inventory keyed by deletion request + bucket + exact object key,
   containing current/retired assets, quarantine chunks and ALL intended external
   writes. Preserve pre-PUT inventory and snapshots before any source journal pruning.
   Compare journal and Storage metadata coverage under the write barrier. Do not
   enumerate arbitrary buckets or infer completeness from the current gallery alone.
3. A durable claim UUID, increasing fence, bounded server-time lease, frozen inventory
   digest and stable total. One live claimant per request. No client-supplied user or
   arbitrary key is accepted. Stale claims cannot record, clear debt or complete.
   Active/uncertain writers must settle through existing ingress recovery; expiry
   alone is not evidence that a request cannot arrive. Include late-write fences.
4. Separate per-key API acknowledgment/namespace-absence timestamps, claim/fence,
   authority/control evidence binding and policy version. NEVER set physical proof
   flags. `record` locks the request and exact inventory row and checks scope, policy,
   lease and fences atomically; duplicate evidence is idempotent only for that same
   generation. Source journals survive until durable evidence and all debt are settled.
5. Completion atomically rechecks the ENTIRE inventory, required receipts, absence of
   matching `storage.objects` metadata, no active/uncertain writers, stable fence,
   no recovery flags and no processing/quarantine/cleanup debt. SQL must enforce
   lease/deadline itself even if a client ignores AbortSignal. Keep jobs pending if
   delayed responses or operations have an uncertain outcome. Record minimal evidence
   sufficient for rights-request handling and apply reviewed retention/legal holds.
6. Managed application-photo completion is a NEW state/field. Whole-account completion
   also needs existing Auth/session, profile/history, safety-retention and audit duties.
   Existing `erasure_complete`/physical evidence semantics stay unchanged. If the
   application needs a whole-account service-completion field, define it separately
   and label it truthfully. Do not delete protected evidence to make counts pass.
7. No public/authenticated direct table access; RLS plus postgres-owned
   SECURITY DEFINER functions with empty search_path, exact arguments and dedicated
   restricted capability EXECUTE only. No direct grants on private/Auth/Storage tables
   to worker LOGINs. Update the privacy adapter's exact RPC allowlist and identity
   checks to the newly reviewed functions; no administrator connection shortcut.

The JavaScript `journal` port is this exact interface (methods receive AbortSignal):
- `claim(request,{limit:25,signal})`: atomic lease claim; returns the snapshot below.
- `current(job,{signal})`: authoritative same-generation fresh snapshot.
- `record(job,object,evidence,{signal})`: atomic exact-scope durable evidence;
  returns `{recorded:true}` only after confirmed COMMIT.
- `finish(job,{signal})`: atomic independently checked completion, returning
  `{state,policy_id,total,receipted,physical_erasure_verified:false,account_erasure_complete:false}`.
- `markPending(job,{code},{signal})`: fenced durable uncertainty; no lease removal,
  blind retry, state laundering or loss of the prior inventory.

Snapshot exact fields: request,user,policy,policyEnabled,providerReviewCurrent,claim,
fence,leaseUntil (server epoch milliseconds),inventoryDigest,total,receipted,objects,
inventoryComplete,inventoryUnique,accessRevoked,newWritesBlocked,lateWritesSettled,
activeProcessing,uncertainWrites,cleanupDebt,recoveryRequired. Objects have only
bucket,key,kind; kinds processed/retired/quarantine. Counts at most10,000, batch25.
Clock synchronisation cannot replace SQL's authoritative lease validation.

### Existing integration traps to resolve forward-only

- The source `request_account_deletion` in migration52 rejects ALL
  `private.operational_baselines` rows, while production baseline creation also uses
  that table. Check the complete current function prefix before patching: real beta
  users must have a deletion route, while protected synthetic scopes remain barred.
- `privacy_finish_operational` requires historical physical `verified_at`; migration56
  also fences retention_review on quarantine debt. Keep those old guarantees and
  implement a distinct reviewed managed completion path, with equivalent debt checks.
- `cloud.mjs` currently allows only zero-photo jobs and exactly three RPC signatures.
  Keep that gate until the new SQL/worker is validated. Do not merely remove it.
- Existing generic404/loose absence transports are not evidence for this path. Use
  the new typed transport with verified authority/control and independent SQL checks.
- Recovery claims and pending results must survive function termination. No timed-out
  external write is considered cancelled just because the local deadline elapsed.

## Privacy text

`docs/legal-drafts/photo-deletion-amendment-en.txt` and `...-ro.txt` contain equivalent
user-facing policy additions. Owner approved the technical evidence policy, NOT the
final legal documents. Agent 2/legal owner must merge these into the canonical EN/RO
Privacy Policies, remove superseded contradictory claims, regenerate document hashes
and obtain explicit final-text approval before installing legal metadata. No new
promise of physical erasure, provider deadline or crypto-erasure is introduced.

## Exact hosted acceptance gate — separate approval required

After local SQL validation and review of the additive candidate and restricted ports:
1. Fresh project/prefix/role/disabled-service preflight; install ONLY the reviewed
   additive SQL with independent security/preservation verification. Keep photo ingress
   and admission off. No historical evidence is rewritten.
2. Deploy the integrated privacy worker disabled; configure only explicitly approved
   credentials and review Supabase project-wide Edge secret exposure. Preserve strict
   TLS/least-privilege SQL. Broad Storage authority must remain isolated server-side.
3. Owner authorises a bounded disposable-account/generated-photo test, including the
   positive control. Cover current/retired/quarantine keys and abandoned writes.
4. Verify immediate access/session revocation, peer delivery denial, exact inventory,
   no post-fence PUT, exact API acknowledgments and typed authenticated absence.
   Verify no Storage metadata remains and all journals/debt are settled. Exercise
   one failure/uncertain result: it must stay pending and retain inventory for recovery.
   Confirm unrelated objects/accounts, protected fixtures and safety evidence survive.
5. Require `PMD_APPLICATION_PHOTOS_DELETED` with physical proof FALSE; independently
   verify Auth/profile/history/account-stage results before reporting account completion.
   Record sanitized counts/codes only. Reconcile on uncertainty; no automatic retry.
6. Only then authorise separately legal publication, photo activation and invited beta.

Rollback/stop: on any discrepancy disable NEW managed dispatch/admission, preserve
revocation and debt/evidence, and reconcile read-only. Do not resurrect deleted data,
roll back a committed migration blindly, clear locks or label pending as complete.
The old physical-proof path remains available under its original semantics.

## Provider evidence and limits

[Storage deletion](https://supabase.com/docs/guides/storage/management/delete-objects)
is an application/provider service assurance, not independent media evidence.
[Error codes](https://supabase.com/docs/guides/storage/debugging/error-codes)
explicitly allow missing-permission ambiguity; hence authority AND positive control.
[Partial-upload cleanup](https://supabase.com/kb/troubleshooting/storage-clean-up-partial-files-from-failed-or-aborted-uploads)
is provider-operated and not independently observable per upload. No cleanup deadline
is invented. Applicable provider terms/retention assessment remains an operator duty.
Quarantine encryption is preserved; destroying a live wrapped key is not asserted to
prove all key backup copies gone, nor does it cover unencrypted processed images.
