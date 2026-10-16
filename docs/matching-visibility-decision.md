# Phase 4.0A — Daily match visibility decision

> **Decision recorded, 2026-10-16:** The owner approved the operational admission
> recommendation below. Its implementation and synthetic verification are in
> [matching-operational-publication.md](matching-operational-publication.md).
> Earlier investigation/status statements below describe the pre-approval state.

2026-10-16. **Investigation only; real-user publication remains disabled.**
The checkpoint and [Phase 4.0 review](matching-phase-4.0-cutoff-review.md) are
preserved. No application code, SQL migration, database record or infrastructure
configuration was changed.

## One recommendation

**Request approval for an operational admission deadline, then implement a single
atomic PostgreSQL publication transaction behind a separate default-deny
production contract.** Do not introduce an external authorization service or more
certificate transactions for this MVP.

The proposed product wording is:

> Target publication is 20:00 Europe/Bucharest. A fresh publication must pass its
> final admission checks under the database gate at or after 20:00 and strictly
> before 22:00. The complete round becomes available only when its publication
> transaction commits. Exceptional commit delays can make first availability
> occur at or after 22:00. Temporary expiration remains 20:00 on the following
> Bucharest calendar day. Retries may retrieve an existing committed result after
> 22:00, but may not start a fresh publication then.

**This change is not approved or implemented.** The currently approved strict
first-committed-availability deadline remains in force, so production release
must stay disabled unless the owner accepts this wording. No suitable strict
protocol was demonstrated in this bounded investigation. This is a conclusion
about the investigated designs, not a theorem that every architecture is impossible.

## Evidence and limits

Reviewed the local receipt/provenance constraints, admission and source-mutation
triggers, fixed expiration, lifecycle/RLS/grants, current enrollment-aware exports,
message/disclosure/photo authorization, Connection operations and earlier commit
experiments. Local source is authoritative; remote GitHub was not consulted.

PostgreSQL 17.11 records commit metadata before possible WAL/replication waits,
then ends process-array participation and later releases locks. An early native
commit timestamp therefore does not prove that authorization was usable early.
This ordering was rechecked against the
[version-pinned source](https://github.com/postgres/postgres/blob/REL_17_11/src/backend/access/transam/xact.c).
[Snapshot isolation](https://www.postgresql.org/docs/17/transaction-iso.html)
and [transaction-held locks](https://www.postgresql.org/docs/17/explicit-locking.html)
are distinct parts of the access boundary.

Fresh experiments are **memory-only symbolic schedules**, with oracle-known times
when committed state and required gates become usable. These times are supplied
by the model, not read from SQL timestamps. They exercise counterexamples and
causal assumptions; they do not simulate WAL, implement RLS or constitute actual
multi-session database tests. The prior real SyncRep admission counterexample in
`research/atomic-publication-lab/admission-246.mjs` remains historical evidence; it
was not rerun because its Docker/configuration changes are prohibited here.

Environment: Node v24.16.0, Windows x64. The model evaluates 80 finite causal
histories (20 per hypothesis); counts are not estimates of failure probabilities.

| Hypothesis | Late first availability | Rejected histories | Legitimate post-deadline continuation denied |
| --- | ---: | ---: | ---: |
| A: committed preparation plus target/expiry time predicate | 14 | 0 | 0 |
| A variant: also require every read before deadline | 0 | 14 | 6 |
| B: early witness, later durable certificate is the sole access gate | 6 | 8 | 0 |
| Proposed admission deadline | 6 | 8 | 0 |

The last row deliberately permits the late-commit risk. It is not a strict-cutoff
success. **28 tests passed, 0 failed, 0 skipped/cancelled/todo:** 18 new model
checks plus 10 existing clock/calendar/command guards. No new SQL, HTTP or physical
failure test was executed. Model checks for retries and vetoes are not evidence
that a future database implementation already handles those races.

## Protocol evaluation

**A — Precommitted preparation with time-based reads.** Removing the activation
write avoids one commit, but `target <= server_time < expiry` accepts preparation
that only commits after 22:00. A `server_time < 22:00` condition on every read also
cuts off conversations activated legitimately earlier. A pending safety writer
holding the gate until after 22:00 can likewise delay first usable access; a later
rollback must not retrospectively certify the old target. A future timestamp is
not evidence of timely committed readiness. Strict rule: **not established**.

**B — Post-commit witness.** A fresh primary snapshot at time W proves that the
observed batch is committed by W, subject to its snapshot and lock assumptions.
It does not prove when a new certificate enabling access becomes visible. Example:
batch committed 21:59:57; witness samples 21:59:59; certificate commits 22:00:02;
all member APIs previously denied access. First availability is late. An observer
of that certificate adds the same final-write gap. Missing witness denies safely,
but a late witness must not masquerade as an early activation. Strict rule:
**not established when the certificate is the sole access gate**.

**C — Separating pre-deadline access from continuation evidence.** It is logically
different to authorize an already committed batch before 22:00 independently of
a later witness, using the witness only to justify continuation afterward. An
early witness can then bound the earlier batch's visibility. This deserves a fair
distinction from B, but it is not a demonstrated drop-in solution here: current
member RPCs serialize through activation-writing authorization, and absence of a
durable witness cannot distinguish an unused early release from an unobserved late
one. Crashes, a pending gate crossing the boundary, temporary denial followed by
late certificate visibility, cancellation and fairness ownership require a new
protocol and independent database tests. We neither reject it as universally
impossible nor treat a model's oracle-known commit time as an available primitive.

A separate live/fenced coordinator or database-engine visibility capability would
also change the authority for every direct RPC and media read. Signing a sampled
time alone supplies no visibility or safety proof. Their recovery and cross-system
locking costs are disproportionate to the practical MVP recommendation. Earlier
internal stopping times are useful operating margins, not certified commit bounds.

## Failure and authorization comparison

The following is reasoning against the contracts, except where the model or
historical experiment is explicitly identified above. It is not a new DB test list.

| Situation | Strict A/B investigation | Recommended operational protocol, if approved |
| --- | --- | --- |
| Preparation commits after 22:00 | A can enable late access; B must not bless an early observation it could not have made. | Prepared proposals never authorize; fresh admission after the boundary is denied. |
| Activation/certificate commit crosses 22:00 | B can enable late first access despite an early sample. | Whole-round late visibility is explicitly accepted and recorded as an operational delay. |
| Crash before commit | No committed gate means no authorization; do not infer success. | Transaction rollback creates no assignments, outcomes or fairness changes. |
| Crash after commit / lost response | Durable receipt lookup is necessary; an observer's stamp is not historical visibility proof. | Read the original receipt; never regenerate conversations or repeat fairness writes. |
| Block/restriction before publication | Gate contention cannot be bypassed to preserve the clock claim. | Serialize and revalidate the whole graph; invalidate/recompute rather than dropping one pair. |
| Pause or enrollment withdrawal before publication | Precommitted time predicates need synchronized cancellation; a stale cache is insufficient. | Invalidate the generation; no new cutoff admission and no silent preference fallback. |
| Block/restriction after publication | Revocation remains immediate under existing server authorization. | Same; never restore access on Unblock. |
| Pause/withdrawal after publication | Existing lifecycle distinctions must remain. | Pause affects future matching; withdrawal denies future disclosure/photo grants, without inventing a chat closure. |
| Locks, replication wait, worker/primary restart | Timely historical availability remains unproved. | Safety takes priority; retries are fenced, late completion is possible, ambiguous outcomes are reconciled rather than assumed failed. |
| Multiple APIs or direct access | One unprotected read path defeats the protocol. | One private origin-aware authorizer; private tables remain denied, with no public Storage/Realtime/view bypass. |
| Already activated conversation after 22:00 | A blanket clock denial breaks continuity. | Read a committed release and normal lifecycle; 22:00 does not end an existing conversation. |
| DST / expiry | UTC instants plus IANA calendar conversion; no fixed offset or revived 24-hour promise. | Same; next-day 20:00 is unchanged, even when publication is delayed. |

Current paths requiring coordinated integration are the conversation summary and
own vote APIs, message reads/sends, reveal progress and disclosure, photo approval,
server peer-gallery/byte delivery and Connection navigation/closure. Own durable
receipt reads after closure are acknowledgments, not renewed content access. Own
profile/photo management is independent and must not be disabled at 22:00. Private
tables have RLS/revokes; only `public`/`graphql_public` are Data API schemas. The
browser must receive neither privileged release credentials nor raw peer Storage
paths. These source facts are not a fresh live privilege audit.

## Concrete future implementation boundary — only after approval

1. Add a distinct private production release origin/receipt and deny-by-default
   operator capability. Keep the existing `source='synthetic_fixture'` constraint,
   registered fixture provenance and original synthetic dispatch unchanged. The
   origin association must enforce exactly one valid origin, never neither/both.
   Fresh, registered synthetic test identities may exercise the new contract in
   an explicitly isolated test namespace without enabling its real-user mode.
2. Solve outside transactions. Claim and persist generation/fence/input/result
   digests with bounded resources. Before publishing, acquire the existing gate,
   then round/source/relationship locks in documented order. Resolve due old
   conversations and recheck the complete admissible graph, blocks, safety,
   participation, enrollment, consent, history and overlap. A mismatch discards
   the generation and requires a complete permitted recomputation.
3. Under those locks, sample the server clock for **admission**, requiring
   `20:00 <= t < 22:00`. In one transaction create the entire canonical batch,
   conversation associations, immutable receipt and final participant outcomes.
   Enforce per-round assignment uniqueness, pair identity and historical interval
   exclusions. No independent per-pair publishing. A valid zero-pair round still
   needs an authoritative completed outcome.
4. Make committed release authority sufficient for all member access paths; do
   not retain a second, first-reader activation transaction. Record `admitted_at`
   separately from a later `observed_committed_at` upper-bound observation. Neither
   timestamp is falsely labeled the exact physical commit/visibility time.
   Conservative reservations can start at admission, with the original fixed E;
   their lower bound is not a claim that content was already accessible then.
5. Use unique round/generation release identity and stable request hashes. On an
   uncertain response, look up the committed receipt before any fresh work. If
   the original transaction is unresolved, wait/reconcile within bounded attempt
   budgets; do not assume timeout meant rollback or that cancellation erased a
   committed record. New work after 22:00 is denied; existing receipt replay is
   allowed. Add sanitized delay/failure alerts and bounded retries. Timeouts and
   monitoring reduce risk; they do not guarantee that a commit cannot run late.

This retains one PostgreSQL transaction authority and the existing conversation
state machine. It needs carefully reviewed forward migrations, new negative
authorization tests and true multi-session fault tests. It does not require a new
public service, new ports or an unlimited solver. The 128-user guard and exact
objective order remain; invites are unrelated to solver capacity.

## Lifecycle, recovery and fairness

Anonymous chat and field projection remain unchanged. Disclosure still needs
enrollment and reciprocal thresholds; photos still need Level 4 and independent
bilateral approval. Release never grants either. Votes remain private and mutable
only before E; finalization waits for valid admitted votes and creates a Connection
only for mutual final Keep, preserving the conversation. Permanent Connections
remain eligible for later daily matching and can be ended without implying Block.

Future fairness authority should be the committed qualified whole-round receipt
plus final round/user outcomes, reconciled exactly once in a transaction or behind
a durable completion barrier before later rounds consume history. Eligible-unmatched
completion increments waiting; released assignment resets it; failed/cancelled/
withdrawn/ineligible outcomes freeze it. Recent assignments use original Bucharest
dates `[D-7,D)`, not notification times. Never count prepared rows or relabel unknown
history as zero. A rollback leaves no assignment/fairness effect. Worker restart
replays ledger identity rather than incrementing counters again.

Exceptional delays can also reduce or eliminate usable time before fixed E. Never
extend E or reopen an expired conversation to conceal that. Missing or contradictory
release evidence must quarantine reconciliation and stop later history consumption
pending review, rather than invent successful delivery or unmatched history. This
remains an implementation/recovery test requirement, not completed fairness code.

## Decision and stopping point

The operational protocol is the **one recommended architecture**: considerably
less complex than an additional authorization authority, with familiar atomicity,
locking, RLS and idempotency obligations. Its explicit trade-off is losing the
strict first-visible-before-22:00 guarantee under exceptional commit delay.

The next step is an owner decision on the quoted admission-deadline wording. If
accepted, implement the separately gated release contract and durable fairness in
Phase 4.0, with synthetic-only SQL/HTTP and concurrency verification before any
activation proposal. If rejected, leave publication disabled; none of this report
authorizes changing the strict contract. No Phase 4.0/4.1/4.2 implementation starts
automatically.

Reproduce the non-database investigation from the repository root:

```powershell
node --test research/matching-visibility-40a/decision-model.test.mjs tests/matching-daily-expiration.test.mjs research/atomic-publication-lab/readiness-244.test.mjs
```

This is research verification, not an owner acceptance proving production safety.
All fresh scenario state lived in memory and was discarded on process exit. No
synthetic Auth accounts or database fixtures were created, so no database cleanup
was needed. The six protected accounts and private backup were not accessed. No
Docker, Supabase, port, network, Cloud, deployment, commit or push operation ran.
