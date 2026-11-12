# Minimal operator retention procedure — adoption pending

Prepared 11 November 2026 against the unchanged 59–63 candidates. This document is an executable manual operating procedure after authorized schema installation and separate policy approvals; **nothing here has been executed or approved**. It is not a scheduler or a new backend component. Existing project owner operates it through the approved Supabase side; no database secret goes to Netlify or a browser.

## Cadence and small record

During admitted beta operation the owner checks privacy/deletion requests, due retention work, operator-controlled diagnostics aged 7 days and security logs aged 30 days daily. Record UTC review time, reviewer, opaque case/object IDs, applicable category, approval reference, action/receipt or blocker, and next review date in a private operator log. Do not store message bodies, sensitive narratives, tokens or copies of images. A digest/reference is still potentially personal data, not anonymous evidence. Any legal emergency or rights deadline needs earlier action than the next routine run.

Every exception is item-specific, has a lawful purpose and minimum scope, and is reconsidered within 30 days (sooner when the need ends). Due database holds and blocked receipts must be checked explicitly, even if normal due selection suppresses an item. Monthly, reassess surviving audit/fairness/email evidence and operator-controlled logs; remove what can lawfully and technically be removed, or escalate a concrete unsupported-removal blocker. Do not merely reset review dates indefinitely. Diagnostic/security-log review targets 7/30 days concern operator-controlled records, not a claimed override of provider logs/backups.

## Preconditions and owner-only inspection

First install the already pinned59→60→61→62→63 sequence under its own authorization and verify it. Registration/legal approval does not approve cleanup policies. Review the installed policy JSON, its `private.worker_hash(policy)`, and current status using the genuine owner session (`postgres`, role `none`, no Auth user). Select only the following, never report/message payloads for routine planning:

```sql
begin;
set local statement_timeout = '5s';
set local lock_timeout = '2s';
select private.worker_hash(policy) as policy_digest, approved_at, approval_id, review_due_at
  from private.retention_policy where singleton;
select private.worker_hash(policy) as policy_digest, approved_at, approval_id
  from private.history_erasure_policy where singleton;
select category, object_id, due_at from private.retention_due(25);
select category, object_id, reason, review_due_at
  from private.retention_holds where cleared_at is null order by review_due_at limit 25;
select category, object_id, outcome, review_due_at
  from private.retention_receipts
  where review_due_at <= clock_timestamp() order by review_due_at limit 25;
rollback;
```

These are inspection templates, not an installed artifact or authorization. Candidate 61 accepts initial approval only via `private.approve_retention_policy(text,uuid,text)` with exact policy digest, an owner-recorded approval UUID and confirmation `owner-approved-retention-policy-v1`. Candidate 62 separately requires `private.approve_history_erasure(text,uuid,text,text)` with its exact policy digest, approval UUID, evidence SHA-256 and confirmation `owner-approved-closed-history-payload-minimisation-v1`. Prepare/review those actual values only after separate owner approval; never infer them from legal-text approval.

## Bounded authorized action

After checking holds/active cases and obtaining authority for the bounded run, use an owner transaction with the same 5s/2s timeouts and call `select private.run_history_erasure(25);`, then commit only a successful reviewed operation. Run `select private.run_bounded_retention(25);` in a separate bounded owner transaction. Limits are 1–50, default 25; choose a smaller batch when appropriate. These existing functions choose eligible rows at execution; the first inspection is **not an exact-row dry-run or a frozen selection**. Do not claim an unimplemented history preview. Record returned counts and actual durable receipts without copying payloads. On error/timeout, rollback; verify durable results before deciding on retry. Do not increase timeouts or bypass locks/guards to force progress.

Continue the queue through separately reviewed bounded batches as needed; log remaining backlog and its next action, rather than declaring all due work complete after one 25-item call. There is no 61/62 scheduler to start. Calls do not need a newly provisioned credential when the authorized owner uses the existing Supabase owner session. If any restricted worker is later used, the existing exact-role/credential controls still apply. The operator must check that the 61 review date is current before **both** calls:62 enforces it;61 checks initial approval but does not enforce expiry on every run. At three months stop routine runs and review beta continuation:61's immutable approval guard does not provide a renewal API. Do not silently rewrite the policy or pretend this is an indefinitely renewable automated service.

## Actual actions and exceptions

| Due category | Implemented action / required operator response |
| --- | --- |
| Unconfirmed account,7 days from creation |61 records `blocked_external_auth`; it does not delete Auth users. Verify exact identity/state and get separately authorized provider/lifecycle handling. The existing confirmed-user deletion coordinator is not a general unconfirmed-user purge. Do not raw-delete Auth rows or claim a supported automatic route. |
| Closed conversation / personal matching material,30 days under exact eligibility rules |62 removes eligible message bodies and superseded/completed matching payloads, retaining minimal provenance/fairness. Active conversations/rounds, leases and relevant holds protect data.61 alone records `blocked_immutable_evidence`; this is not a failure of62. Review 62 receipts as well as61 outcomes. |
| Resolved report without sanction,90 days; completed eligible sanction/appeal,180 days |61 minimises mutable descriptions and completed appeal explanations only when safety guards permit. Active cases, current bans, pending appeals or holds block it. The180-day clock uses the latest applicable expiry/review/resolution; it is not 180 days from report creation. Immutable audit/notice/decision evidence remains and needs item-specific necessity review. |
| Delivered operational email,30 days from provider acceptance, with no uncertainty |61 retains immutable delivery/deduplication evidence and records the blocker. It does not purge Resend, reset58 attempt fences or authorize a resend. Provider sent-email deletion before its window requires an owner support request with the email ID; uncertain delivery is reconciled through existing 58 handling. |
| Account/photo deletion request |Use the already prepared authorized privacy 63 workflow and its separate policy/credential/lease/fencing checks. Follow existing account stages and inventory reconciliation. Neither61 nor62 performs Storage/Auth deletion. Storage success/absence never proves independent physical or whole-account erasure. |

For a justified exception use existing owner-only `private.set_retention_hold(text,uuid,text,text,boolean)`: exact supported category/object, reason (`active_safety_case`, `legal_claim`, `immutable_provenance` or `unverified_photo_erasure`), private assessment's evidence digest, and `false` to set or `true` to clear. Only retain a hold while its conditions apply. Refreshing a justified hold logs an event and schedules another 30-day review; overdue holds do not clear automatically. A hold cannot legalize collection lacking an Article 9/10 condition.

## Limits that must stay visible

`partial_redaction` receipts suppress further normal 61 selection of that object; the monthly residual-evidence review must not rely solely on `retention_due`. Blocked receipts defer normal selection for 30 days, so the private action log must track earlier rights deadlines and unresolved action. No general production purge exists for immutable safety evidence, fairness identifiers or all account stages. Unsupported immediate erasure and unconfirmed-account/provider handling must remain explicit escalations, not success receipts. No rule here authorizes disabling RLS, immutable triggers, consent, fairness, write revocation, photo cleanup debt or the original physical-erasure predicate.

Owner decisions: adopt the daily/monthly commitment, verify existing operational access, and accept only the limited procedure actually supported. Resolve lawful unsupported-data handling described in `safety-legitimate-interest-assessment.md` before general admission. A review target is not a licence for indefinite storage; if a due case has no executable lawful disposition, record and resolve that concrete blocker before processing more affected data.
