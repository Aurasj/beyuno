# Beta operator retention checklist — manual, not activated

Scope: existing 61/62/63 only, preserving their exact source hashes and safety/evidence guards. Owner adoption is pending. The full function signatures and bounded SQL inspection template are in `legal-drafts/operator-retention-review.md`; this is the smallest daily execution checklist, not new automation.

## Before the first real participant

1. Owner accepts responsibility for a daily check and review of every exception within 30 days; record a private minimal action log (UTC time, opaque item ID, purpose/basis, action/receipt/blocker, next review). No narrative, message/image copies or credentials in the log. Arrange absence coverage using only separately authorized operator access.
2. After authorized 59→63 installation, separately approve the exact61 policy and62 history policy using existing owner-only approval functions/digests and documented approval IDs. Legal metadata approval does not do this.63 managed-photo policy/authority/credential approvals remain separate and disabled until authorized and qualified.
3. Verify genuine Supabase-side operator access. Use the existing owner session and 5s statement/2s lock timeouts; no new database login or Netlify secret is required for manual review. Adopt the unresolved-case escalation in the closeout legal questions; neither restriction nor a review date legalizes unsupported collection.

## Daily — inspect, decide, bounded action, reconcile

Add the following to the existing owner-only read-only inspection transaction (same timeouts; finish with rollback). These select status/minimal IDs, not receipt hashes, object keys, credentials, report descriptions or messages:

```sql
select id, requested_at, state, operational_erasure_at
  from private.account_deletions order by requested_at, id limit 25;
select request_id, recovery_required, pending_code,
       application_deleted_at, managed_operational_erasure_at,
       physical_erasure_verified, account_erasure_complete
  from private.managed_photo_jobs order by request_id limit 25;
```

Review both queued and retention-review requests; the latter can still have residual evidence or unfinished stages. If there are more than 25, inspect further explicitly scoped pages and preserve follow-up in the private log; the first page is not the whole queue. These post 63 queries must not be run at the current Cloud 58.

1. Inspect due privacy requests and retention work with the existing read-only template. Also inspect active holds, due/overdue blocked receipts and the private action log:61's `retention_due(25)` alone is not the complete review queue. Check operator-controlled diagnostic/security records against 7/30-day targets; provider logs/backups follow the actual provider arrangements.
2. Decide each item: supported minimisation; justified item-specific hold; documented retention of the **minimum** still needed; or concrete blocked action requiring owner/provider/legal handling. Assign a next action/date and responsible operator. Do not close a case by automatically extending a hold. Lawful claims/active safety/appeals remain protected.
3. Only under the separate bounded-run authorization, call existing `private.run_history_erasure(25)` and `private.run_bounded_retention(25)` in separate bounded owner transactions, inspecting durable receipts/counts afterward. Their selections occur at execution; no exact-row dry-run is implemented. Review further batches separately until the backlog is handled or every remaining item has a concrete escalation/date. On timeout/unknown result inspect durable state first; never bypass guards or retry uncertain external sends.
4. Reconcile privacy/photo jobs through the existing 63 workflow, including inventory/debt, write revocation, sessions, leases/fencing and uncertain writes. Claim only the recorded application-level stage; do not mark independent physical or whole-account erasure from Storage success/absence. A lost status receipt requires proportionate owner-assisted verification, not refusal of rights. Track the one-month rights-response deadline independently of cleanup batches; explain any permitted extension in time.

## What each blocker means

| Outcome / retained material | Required handling |
| --- | --- |
| `blocked_external_auth` at 7 days |No automatic unconfirmed Auth purge. Verify exact unconfirmed state, linked records and supported provider/lifecycle route; obtain separately authorized provider action. Never raw-delete Auth rows, use fixture cleanup, or assume the confirmed-user deletion coordinator accepts arbitrary unconfirmed identities. If no safe route is established, keep an explicit unresolved task, not a deletion-success receipt. |
|61 `blocked_immutable_evidence` for closed history |Use62 eligibility and receipts;61 does not erase messages/snapshots.62 ordinarily starts at 30 days but safety guards can retain more broadly: an active report involving either person, relevant90/180-day safety windows, pending appeals, holds and permanent/indefinite sanctions may protect even other history involving that person. Record that scope. Do not claim every closed conversation disappears after 30 days. Any unjustified breadth needs a specifically reviewed forward change, never an edit to62 or a trigger bypass. |
| `blocked_active_case` / `blocked_hold` |Identify the actual case/appeal/hold and necessity, minimum scope and next review. Use existing `private.set_retention_hold` only for supported category/object/reason and an assessment evidence digest. It records hold/clear events and a 30-day review when set/refreshed; holds never auto-clear. Clear only after the real need ends and under authority. |
|61 `partial_redaction` |Report descriptions/eligible completed appeal explanations are minimised, not every case record. These receipts suppress normal later61 selection. Include residual audit/notice/sanction/receipt evidence in the separate monthly inventory review; do not treat suppression as completion of erasure. |
| Immutable audit notes, notices, request/delivery receipts and fairness records |Record a specific current necessity and restricted access; a digest is not necessarily anonymous.61/62 do not offer arbitrary deletion of these records. If no lawful necessity remains or an earlier erasure duty applies, escalate the exact record/control gap before continuing affected processing; never simply retain forever under “immutable”. No authority to disable immutable guards or weaken appeal/fairness evidence is implied. |
| Delivered/uncertain email |Keep58 deduplication, provider-attempt and uncertainty fences.61 does not purge provider email or reset a delivered job. Owner-requested early deletion of a sent Resend email uses its support route with email ID; no individual-email deletion API is documented. Reconcile uncertain delivery through the existing workflow, not a resend or a fresh job. |
| Provider/photo erasure pending |Use63's authorized coordinator and owner reconciliation for known object inventory, ongoing processors and cleanup debt. Provider-internal copies remain governed by applicable contractual/retention arrangements. Preserve original physical-erasure evidence semantics and do not falsely finalize the account. |

Monthly, check surviving evidence and exception necessity even when no rows are due. Before three months, review beta continuation:61's approval guard allows initial approval only;62 enforces61's review date, while61 itself does not enforce expiry on every run. The manual procedure must stop routine runs at that boundary pending an authorized continuation solution; it cannot claim a renewal API or delete accounts automatically. No current approval, routine action, schedule or hosted mutation has been executed by preparation of this checklist.
