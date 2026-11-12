# Candidate62 — bounded closed-history payload erasure

LOCAL ONLY; approved:false; installable:false. Supabase Free + Netlify Starter.
No Cloud/protected-runtime operation, credential, schedule or activation performed.

Migration:20261111180235_bounded_history_erasure.sql, CLI3.1.0 generated filename,
after61. Sources59–61 and all historical files remain unchanged. A NEW owner approval
is needed to install62 and a separate policy approval is needed to perform redaction.

Implementation: maximum50 rows per transaction, lifecycle advisory lock, READ COMMITTED,
5s statement/2s lock limits in installers. Candidate removes message body, superseded
matching-input facts, participant personal fields, preference-consent age/flexibility,
operational candidate and operational graph payload when due. Keeps immutable minimal
receipts with exact before/after digests, transaction, target and approval identity;
no raw erased content is copied into receipts. IDs/digests remain restricted personal
data, not claimed anonymous or physically absent from provider backups.

Three source-pinned guard patches preserve ordinary INSERT/UPDATE/DELETE restrictions,
OIDs, owners and ACLs. The only exception is the exact planned payload replacement,
bound to a private owner-written receipt in the SAME transaction. No GUC flag, browser
role, service_role or generic worker EXECUTE permission authorises raw mutation.
Old per-user version counts/order and current heads remain intact. Audit/safety,
prior-pair, block, sanction, release/outcome and fairness records are not rewritten.
No new LOGIN/grants to existing technical LOGINs or public RPCs are created.

Due: closed messages30 days after closure; completed/failed/cancelled real production
round payloads30 days after completion (or stale deadline). Must be terminal and unleased,
with no unresolved daily match. Superseded facts require30 days after next version
and all referencing rounds due. Current inputs, live conversations and unfinished
rounds are protected. Synthetic/test scopes and registered users are excluded.
Active cases, sanctions, pending appeals, recent resolved case evidence and explicit
holds defer erasure. Snapshot holds protect referenced older facts too. Old resolved
reports do not cause an automatic perpetual hold. Holds require documented review.

The61 policy stays unchanged (review_only). The new owner-only62 approval separately
permits the specified payload minimisation. Both policies must be approved,61 review
must be current, no cleanup auto-starts. No photo proof/permissions change. No change
to accepted deletion receipts: account_erasure_complete:false and physical_erasure_proven:false.
This removes covered current-database payloads, not every identity, every diagnostic
or all provider copies. Auth cleanup and provider retention remain separate controls.

Install: approved legal metadata at58 →59/verify59 →60/verify60 →61/verify61 →62/verify62.
The backend now requires exact62 for matching dispatch, preserving old prefixes for
inert/read-only compatibility. Fresh schema/role/Auth/activity/bucket/preservation
checks remain mandatory. No registration or matching permit follows installation.

Builder: scripts/privacy-release/history-installation.mjs creates a NEW private bundle
containing59–61 plus62. Source and artifact hashes are pinned;62 source is recorded as
one exact ledger statement in the same transaction. Checkpoint HISTORY62_COMMITTED,
then independent HISTORY62_READONLY_VERIFIED/62. On uncertainty STOP, read-only
reconcile; no automatic retry, ledger repair or rollback of committed migrations.

Tests use isolated PostgreSQL17/WASM on reduced tables with real relevant guards.
They verify ordinary mutation refusal, holds, deadlines, current-input/fixture
preservation, bounded/idempotent work, exact ledger source, rollback atomicity and
ACL drift. They do not prove hosted multi-session locking or provider erasure.

Remaining owner approval: retention periods, justified minimum evidence and lawful
handling of sensitive/safety data; exact legal texts and provider facts. Remaining
photo action: obtain provider-supported evidence meeting the existing contract, or
explicitly approve a different evidence contract before implementation/activation.
Do not equate API absence, encryption or contact attestation with physical erasure.

Next deployment: one authorised metadata/schema session, then disabled backend plus
restricted secrets/SMTP provisioning under separate specific approval; one coordinated
security and actual inbox acceptance; only then invited admission/matching approval.
Photos cannot be enabled while its processing/evidence gates are unresolved.
