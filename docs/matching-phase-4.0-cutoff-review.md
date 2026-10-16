# Phase 4.0 — Strict activation cutoff review

> **Historical review:** On 2026-10-16 the owner superseded the strict visibility
> rule below with the operational admission-deadline contract. See
> [Phase 4.0 implementation](matching-operational-publication.md). The original
> counterexample remains valid; admission timestamps do not prove commit time.

Status: **blocked before implementation**, 2026-10-16. This is a source and
protocol review, not a completed production publication contract. No migration,
release capability, fairness write path, scheduler or authorization change is
introduced. Phase 4.1/4.2 must not resume as production-ready work on this evidence.

## Approved rule

The owner selected a strict, exclusive activation boundary: a round whose first
committed authorized availability would occur **at or after** 22:00
`Europe/Bucharest` must never become newly accessible. Starting, admitting or
stamping a transaction before that boundary is insufficient. Conversations already
activated legitimately continue through their normal lifecycle after 22:00.

Eligibility remains frozen at 19:55, target publication is 20:00, and new-policy
temporary expiration is 20:00 on the next Bucharest calendar day. These are IANA
calendar boundaries stored as UTC instants. Legacy elapsed deadlines must remain
unchanged. The old full-24-hour requirement is not reinstated.

## Current authoritative paths

- `20261013210000_matching_synthetic_publication.sql` defines
  `private.synthetic_publication_admit`. It takes the lifecycle gate and row
  locks, samples the clock, checks an already committed scheduling transaction,
  and writes the activated state, active conversations, published assignments and
  pair history in its own transaction. That transaction still has to commit.
- Its `state='activated'` branch returns before the stale-time check. This
  correctly preserves previously activated conversations, but also preserves an
  activation transaction that first becomes visible too late. The existing stale
  comparison is `t > stale_at`; the new exclusive boundary would additionally
  require rejection at equality. Changing it to `>=` alone cannot solve commit
  delay.
- `20261014010000_matching_daily_fixed_expiration.sql` retains synthetic-only
  provenance, common scheduled activation and next-calendar-day expiration. Its
  scheduling and deadline checks also do not establish a commit visibility time.
- `private.lifecycle_authorize` invokes admission for a managed synthetic round.
  `private.messaging_authorize` additionally requires an activated synthetic
  publication and registered members. Message reads/writes, progress/disclosure,
  photo approval and private peer delivery inherit this authorization. There is
  no existing production-only read authority that can independently certify the
  missing historical visibility fact.
- `20261015040000_informed_disclosure_enrollment.sql` contains the latest worker
  export replacements. They retain disclosure checks and the fixed-expiration
  policy, but still require fresh synthetic scopes and reject unsupported
  multi-round history. They are not a general production eligibility adapter.

The synthetic receipt CHECK, fixed-deadline provenance triggers and messaging
registry checks are intentional security boundaries. None has been changed.

## Concrete counterexample

Let S be today's 22:00 Bucharest instant. A complete scheduled pair batch is
already committed before S. All graph and safety checks are otherwise valid.

| Order | Observation |
| --- | --- |
| Before S | Admission acquires the gate and locks, observes the committed scheduled batch and samples `t < S`. |
| Before S | Admission writes the active state, assignments and pair history; these writes are uncommitted. |
| Across S | Commit processing waits. Another session still cannot observe the activated state through a fresh snapshot. |
| At or after S | Commit completes sufficiently for a fresh authorized transaction to see the activated state. |
| After S | The current activated branch accepts it without proving pre-S committed availability. |

The result violates the newly selected rule. The original scheduling commit being
early does not prove that the later activation commit was early.

This is not a newly executed experiment. The existing
`research/atomic-publication-lab/admission-246.mjs` implements the independent-session
counterexample with a real synchronous-replication commit wait and a short stale
surrogate. Its historical result is described in
[Phase 2.4.6](matching-rolling-expiry-eligibility.md#stale-admission-counterexample-retained).
It is explicitly an isolated protocol analogue, not a fault test of the current
application database. Rerunning it would start/configure/stop a Docker lab, which
is outside this phase's no-Docker-changes constraint, so it was not rerun.

PostgreSQL 17.11 source supports the mechanism: `RecordTransactionCommit` can
wait in `SyncRepWaitForLSN` while still present in the process array and holding
locks; `CommitTransaction` calls `ProcArrayEndTransaction` afterward, with lock
release later still. Thus the recorded native commit timestamp is not an upper
bound on authorized fresh-snapshot availability. Transaction timeout is disabled
before `RecordTransactionCommit`; a timeout is not a proved hard publication
deadline. See the [version-pinned commit implementation](https://github.com/postgres/postgres/blob/REL_17_11/src/backend/access/transam/xact.c)
and [PostgreSQL transaction/snapshot information](https://www.postgresql.org/docs/17/functions-info.html#FUNCTIONS-PG-SNAPSHOT).

## Why the straightforward fixes are insufficient

| Proposed change | Remaining problem |
| --- | --- |
| Final `clock_timestamp() < S` check, including a deferred trigger | The transaction can wait after the check. |
| Native commit timestamp or commit LSN | These are not a timestamped proof that both fresh-snapshot visibility and required authorization locks were ready before S. |
| Earlier internal deadline, statement/transaction timeout | Helpful operational limits, without a proved upper bound on remaining commit and lock cleanup they do not establish the strict guarantee. |
| A second transaction observes the first and sets the sole access-enabling marker | That final marker's commit can itself cross S. Adding more observer transactions repeats the gap. |
| Before S, try the gate; later accept the old marker once the gate is free | A pending transaction can roll back or release the gate after S; the later reader lacks the missing historical readiness evidence. |
| Reject every conversation read after S | This also rejects legitimately activated conversations, contrary to the approved contract. |
| Mark active, then let a later job cancel invalid late releases | A read can race cleanup. A late active row is not acceptable publication authority, and any published-history writes would need equally safe qualification. |
| Cache an early decision in Node or sign its timestamp | A sampled/signed decision alone proves neither database visibility nor continuous safety; process pause, crash, restart and competing authorities remain relevant. |

This review does **not** claim that every possible PostgreSQL-based architecture
is impossible. It establishes that the current durable-marker authorization
protocol does not supply the required fact, and the above local changes do not
prove it. No untested replacement is being promoted to a production guarantee.

## Alternatives requiring a separate decision/proof

1. **Retain the strict rule and keep release disabled (current safe state).**
   Approve a bounded protocol investigation before production-contract migrations.
   Its deliverable must be a concrete authority/visibility protocol and independent
   fault tests, not another early timestamp. This is the recommended next step.
2. **Investigate a different committed-release/observation protocol.** A
   pre-S observation of an already committed batch can upper-bound that batch's
   visibility. But this only helps if member authorization was already valid
   independently of a later certificate. If the certificate is the sole access
   gate, the same gap recurs. Such a design must explicitly settle pre-certificate
   access, pending safety writers, crashes without a witness, cancellation,
   no-access orphans and fairness ownership. It is a research alternative, not an
   approved or proven implementation, and is not silently substituted here.
3. **Use a separately specified visibility/clock authority.** A database-engine
   capability or fenced authorization coordinator would need to prove its own
   timestamped transition, recovery, clock and all-access-path synchronization.
   A new Node service by itself does not establish those properties. This would
   require broader architecture approval and infrastructure/test scope.
4. **Relax the product boundary to pre-S admission.** This is the smallest
   semantic change, but the owner expressly rejected it. It is not the selected
   recommendation and has not been implemented.

No fixed safety margin, deployment assumption or additional service is being
treated as implicit owner approval. First network delivery and when a person
opens the application remain distinct from committed authorized availability;
none of these proposals equates those times.

## Consequences for the other two blockers

A separate default-deny production release contract is authorized in principle,
but cannot truthfully be marked ready until its access-enabling transition meets
the selected deadline. Extending the synthetic receipt CHECK, passing real users
through fixture provenance, or adding a service-role bypass is not a solution.

Durable fairness must derive from qualified committed whole-round publication
evidence and final participant outcomes. Eligible-unmatched completion increments
waiting; actual released assignments reset it; failed/cancelled/withdrawn/ineligible
rounds freeze it. Assignment burden uses original local round dates `[D-7,D)`.
An idempotent round/user outcome ledger and reconciliation barrier must prevent
later rounds from consuming partial history. No unsafe activation row may become
an apparently valid fairness receipt. Existing zero-baseline fixture export and
pure fairness projections do not already implement that persistence.

No production tables, grants, fixture registry, fairness baseline or reconciliation
write path is introduced while the first blocker remains unresolved. The exact
solver, lexicographic objectives, 128-user guard and synthetic database limits
are unchanged. The invite boundary must remain separate from future capacity.

## Verification boundary

Only existing non-database unit/guard tests are appropriate to this stopped review.
They cover command refusal, deadline policy validation, IANA/DST calendar behavior
and model behavior; they do not prove a fixed production cutoff. Fresh database
race tests, production-contract SQL/HTTP tests, multi-day reconciliation and the
combined owner acceptance remain **blocked/unexecuted**, not passing.

Executed: `node --test tests/matching-daily-expiration.test.mjs research/atomic-publication-lab/readiness-244.test.mjs`:
**10 passed, 0 failed, 0 skipped/cancelled/todo**. The remote-target rejection
checks use a deliberately invalid override and reject it before any Docker or
network operation. Markdown relative-link/anchor, private-literal and whitespace
checks passed. TypeScript, lint and build were not rerun because executable code
and configuration are unchanged and implementation stopped at this review.

There is no owner acceptance command capable of proving all nine Phase 4.0 goals
yet. Supplying the old synthetic acceptance command would misrepresent its proof.
No database, protected account, Docker/network setting, private backup, deployment
or Git history/index operation was performed for this review. Existing 36 local
migration source files are retained; the live migration ledger and account
fingerprints were not queried or reverified.
