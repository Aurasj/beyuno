# Phase 2.4.4 — Publication readiness, clock authority and D2 proof

Research only, 2026-10-13. **D2 is not proven for the declared failure model.**
Production publication remains disabled. There are no development migrations,
production functions, service deployments, fairness writes or new product rules.
The additions run only in the retained, separately owned Phase 2.4.3 laboratory.

## Finding and smallest next step

A complete private batch, independently visible before a future A, can share the
predicate `[A,A+86400)` without an activation write. This is a conditional theorem,
not an enforceable publication protocol in the current backend. We have not found
a durable native PostgreSQL predicate that proves both initial authorization at A
and availability of every required gate at A through the requested failure model.

The new evidence strengthens the negative result: an independent observation
persisted as a certificate can itself wait at COMMIT across A. Requiring
`certificate_commit_timestamp < A` still permits late initial access. A nonblocking
gate safely denies access during an outstanding veto, but an eventual rollback can
make the same old A usable only afterward. A server-start identity rejects old
epochs after a real restart crossing A, but cancellation is not a proof of prior
activation or a recoverable timer. It must not cancel already published chats as
though infrastructure failure were an approved safety revocation.

Recommend an owner decision on authority and clock/failure semantics before more
publisher code. Under the unchanged exact D2 rule, the next technical prerequisite
is a specified, timestamped authorization primitive with enforceable readiness,
exclusive recovery epochs and safety ordering. No managed-platform bound or such
primitive has been established. Keep shadow preparation usable and publication
disabled. A custom binary or real host clock experiment is not needed to act on
the counterexamples already obtained and is not authorized automatically.

## Approved contract and event vocabulary

P is actual authoritative whole-round backend authorization activation, not the
worker's timestamp, transaction start, client acknowledgment or first phone view.
All pairs share P and scheduled E = P + 86,400 elapsed seconds. Safety revocation
may end a particular relationship early; notifications and ordinary outages do
not redefine P or justify initial backdating. The initial batch is atomic.

Bucharest round date, strict 19:55 admission cutoff, 20:00 target and 22:00 stale
boundary remain distinct. No new publication after 22:00; no late entrant, partial
batch, shortened timer, arbitrary candidate partition or greedy repair is allowed.
Zero-pair completed rounds require an authoritative whole-round outcome as well.

Symbols: Q private proposal; W native commit timestamp; D local WAL durability;
M fresh-primary snapshot availability; A proposed future activation; C independent
observation; K persisted certificate; P activation; E expiration; O client view.
Observed wall-clock query times bound observations; they do not identify exact M.

## Inspected implementation and historical conflicts

Reviewed the architecture, foundations, eligibility, lifecycle, worker,
precomputation research, bounded precomputation and Phase 2.4.3 lab documents;
lab SQL/runner/guards/evidence; local migration definitions and the latest
precomputation worker and authorization functions. The accepted baseline is six
development accounts, 16 migrations and 59 private functions. No cloud state was
queried or inferred. Older section proposals are not completion claims.

The actual current contracts are:

- `private.matching_release_receipts.source` allows only `synthetic_fixture`.
  No production release coordinator or productive fairness projection exists.
- Phase 2.4.2 adopts cached **calculation**, using a fresh authoritative cutoff
  snapshot, lease/generation/fence, solver fingerprint and final whole-graph
  revalidation. Cache success never authorizes a conversation.
- The actual gate is exclusive `(2101,1)`, enforced before covered source writes
  and held through commit. READ COMMITTED and admitted input versions apply. The
  older architecture's shared-gate description is a proposal, not current code.
- `get_conversation_summary`, own-vote operations and finalization use the gate;
  `lifecycle_authorize` locks conversation then match, samples the real clock and
  checks membership, release, state, both safety rows, blocks and deadline.
- New `provisional-target-v1` snapshots provisionally permit a prior interval
  ending by target 20:00; 20:03 excludes for that round, even at late release.
  The older Phase 2.3 cutoff description is superseded, not a new choice.
- The immutable assignment times/intervals and synthetic ledger are populated
  when a synthetic released assignment is inserted. Prepared rows do not count.
  There is no safe automatic rewrite/rescheduling API for published history.

Two integration conflicts prevent simply adding `A` to current code. First, the
authorization gate can remain held across A by an already admitted transaction.
Second, due old chats cannot be finalized early: a last admitted vote can still
commit after 20:00 and create a Connection. Prearming a graph before that outcome
is known cannot certify its final exclusions. Resolving at 20:00 and revalidating
may lead to a later legitimate publication; exact 20:00 availability is a target,
not permission to invent old outcomes. A precommit flag or five-second buffer
does not resolve these conflicts. No applied migration was edited.

## Proposed authority and failure model

For a future PostgreSQL-first design, one narrow authenticated primary-side
authorization boundary would own every relationship read, vote, message, reveal
and media decision. The worker only proposes. Each authorization must consult
fresh primary membership, terminal lifecycle state, current safety and the
exclusive release identity. Unknown state, stale epoch, missing row, inaccessible
primary or uncertain authority must deny access with a neutral unavailable result.

No client-readable proposal table, direct private grant, replica read, Realtime
event, cached authorization boolean or bearer photograph URL may independently
authorize content. An opaque conversation ID does not confer permission. A future
coordinator would have to replace this ownership explicitly, not run beside it
with competing release authorities. Browser clients never receive worker keys.

| Failure | Required treatment and current proof boundary |
| --- | --- |
| Worker death | Private batch/receipt survives, or transaction rolls back; worker liveness cannot be required at activation. Local test observations cover this separation. |
| Uncertain acknowledgment | Inspect the same fenced receipt; never mint another release on a retry. Receipt uniqueness does not recover P. |
| WAL or COMMIT delay | No authorization from precommit W, status or a last certificate stamp; absence of readiness denies the whole batch. Actual SyncRep is tested; local fsync injection is not. |
| Delayed visibility | A late-visible K cannot certify initial P=A. A new P is legitimate only for a never-exposed whole round, with fresh validation and proof, before stale. |
| Restart crossing A | Reject an uncertified old boot/epoch. Durable data alone cannot prove whether initial activation happened. Already published intervals cannot automatically restart, extend or disappear. |
| Primary failover | Need exclusive leader fencing, complete durable batch and safety history plus certified clock continuity; local restart is not failover evidence. |
| Network partition | Deny if authoritative data/epoch cannot be consulted. A notification partition is independent of authorization. No stale cache fallback. |
| Safety mutation near A | Serialize its admission with release and every authorization. A preactivation veto cancels the whole generation; postactivation safety revokes affected relationships only. |
| Process stall across A | Treat as missing readiness/authority availability if it prevents initial access; “service alive” or wall timestamp alone is insufficient. |
| Clock step | Refuse unproved elapsed-time conclusions; do not resurrect expiry or silently consume physical conversation time. |

Conditional normal operation assumes a complete committed graph, available
authority, no unresolved conflicting gate at A, continuous approved clock, current
safety, correct intervals and no bypass. Under those assumptions the time
predicate gives P=A. This phase does not certify those assumptions under faults.
An outage after known activation is not a promise of uninterrupted uptime; an
outage preventing first activation invalidates an unproved P=A claim.

## Clock authority

`clock_timestamp()` is the current database wall time, unlike transaction-start
`now()` or statement-start time. It supplies no durable monotonic elapsed clock.
[PostgreSQL time functions](https://www.postgresql.org/docs/17/functions-datetime.html).

| Clock candidate | UTC, monotonicity and recovery | Consequence |
| --- | --- | --- |
| PostgreSQL/OS wall clock | UTC reference; can step or slew; persistence of a timestamp is not persistence of a monotonic counter | Current scheduling clock; insufficient by itself to promise physical 86400 seconds under arbitrary adjustments. |
| Monotonic elapsed clock | Boot-relative; needs an explicit suspend policy, drift bounds and UTC anchor | Useful within one authority epoch; cannot reconstruct an elapsed origin after a different host boot from an old counter alone. |
| Boot-inclusive elapsed clock | Counts suspend; still needs host/boot identity and failover mapping | Better physical-duration candidate for a dedicated service, not a native PostgreSQL SQL primitive here. |
| External trusted time | Can provide UTC/error intervals, but network outage and leader recovery need fencing | No external authority exists or was installed; a signed timestamp alone does not certify DB readiness. |
| Hybrid logical clock / sequence | Orders events; not a physical-duration reference | Helps versioning, never substitutes for 86400 elapsed seconds or real 22:00 cutoff. |

Linux distinguishes real, monotonic, boot-inclusive and raw clocks; monotonic
stops during suspend, boot-inclusive does not, and raw ignores frequency correction.
These references do not make a cross-host durable clock automatically available.
[Kernel timekeeping](https://docs.kernel.org/core-api/timekeeping.html).

For a proposed dedicated authority, define elapsed time against a named clock,
UTC mapping/uncertainty, leap/smear policy, allowable frequency error, suspend
behavior, primary promotion and expiration recovery. If frequency has relative
error epsilon, measuring 86400 ticks gives physical duration within
`[86400/(1+epsilon),86400/(1-epsilon)]`; exact physical seconds cannot be inferred
from unspecified oscillator behavior. No numerical error tolerance is approved.
The local test's worker/host clock only schedules a lab downtime hold; PG verifies
actual ordering. It is never an authorization or vote time source.

The deterministic model shows wall time advancing to E at physical t=100 can
shorten the period, and a backward step after E can reopen a naive predicate.
A monotonic model with terminal expiration latch never reopens within its epoch.
Latching cannot fix early expiry after a forward step, and a volatile latch is
not restart-safe. The model rejects another boot; that denial is deliberately
not a production solution to already published conversations. No host clock was
changed, and tests do not wait a physical 24 hours.

UTC arithmetic is separately proven: the generated deadline adds 24 hours to a
UTC timestamp and converts back, even with the session timezone set to Bucharest.
Spring yields next local 21:03, autumn next local 19:03 for prior-day 20:03;
normal winter/summer yield 20:03. All have timestamp difference 86400 seconds.
Those local-date effects also explain skipping the next round after late release.

## Five readiness protocols and the simpler alternatives

All candidate protocols keep the whole proposed graph private, serialize relevant
mutations and reject outdated generation/fence. Their differences are the release
authority and proof of its timestamp. None below is a production implementation.

### A. Native PostgreSQL evidence

State: private → staged transaction → committed batch → authorized → expired,
with rollback before commit. Database owns durable pairs/receipt. Gate then round,
ordered members and relationship/subordinate rows protects changes. Atomic fresh
snapshot availability M is the state linearization; W is not its timestamp.
Desired P=M, E=M+86400 requires a recoverable timestamp of authorization readiness
including lock cleanup, not supplied by current SQL evidence.

Independent primary rows and snapshot XID visibility certify facts **now**, not
that every condition was true before an unobserved A. Read/write barriers establish
order; advisory locks serialize only cooperating operations. A transaction-scoped
lock lasts through commit; a session lock is volatile and can disappear on crash.
[PostgreSQL locks](https://www.postgresql.org/docs/17/explicit-locking.html),
[READ COMMITTED snapshots](https://www.postgresql.org/docs/17/transaction-iso.html).

The actual SyncRep test reads W<A and transaction status while the writer is still
absent from a fresh snapshot. XID status is not readiness. A generic flush LSN does
not identify that round's commit/visibility moment; even its precise commit LSN
would provide ordering/durability, not timestamped lock-free access. Native commit
metadata can be removed; 32-bit XIDs need epoch handling and are not durable
application identifiers. [Transaction information](https://www.postgresql.org/docs/17/functions-info.html),
[WAL functions](https://www.postgresql.org/docs/17/functions-admin.html).

Source ordering in PG17.11 records/flushed commit data before SyncRep, with procarray
membership and locks still held; procarray termination precedes later lock release.
This explains the observed status-versus-snapshot difference, not merely network lag.
[PG17.11 commit implementation](https://github.com/postgres/postgres/blob/REL_17_11/src/backend/access/transam/xact.c).
Synchronous commit improves durability/replica acknowledgment, not a wall-time
upper bound on visibility. [WAL configuration](https://www.postgresql.org/docs/17/runtime-config-wal.html).

Crash recovery yields the same receipt or rollback, never an exact P from W.
Current safety checks remain necessary; using a replica requires more than a WAL
position and can lose timely veto visibility. Continuous clock/primary/readiness
are untested prerequisites. Result: atomicity useful, exact timer unproved.

### B. Precommitted A and an admission barrier

State: private → armed(A) → ready-in-epoch → active-by-clock → expired, or cancelled.
Durable batch includes A, epoch, generation, canonical intervals and receipt.
The existing gate protects arming and graph mutations; safety is never locked
out for minutes to maintain the schedule. Conditional linearization is A, with
P=A and E=A+86400 only if every required state and gate is ready before A.

An immutable precommitted A removes the activation write but not pre-A writers.
If safety commits before A, invalidate the whole generation. If it acquires the
gate before A and commits after, bypassing the gate reveals stale pairs; waiting
serializes safely but delays authorization. Try-lock can deny while pending, yet
a rollback after A makes the old timestamp usable late. Merely checking no gate
holder on the first later request cannot recover the missing boundary fact.

Epoch fencing must suppress late recovery without reopening already exposed
relationships. The lab's `boot_at=pg_postmaster_start_time()` comparison does reject
an old locally recovered epoch, but is a diagnostic rejection mechanism only.
It is not a globally unique leader lease, failover fence or durable activation
certificate; a process pause without restart can evade it. It cannot certify P.
Prerequisites: stable clock, timely whole-batch readiness, nonblocking correct
safety ordering, old outcomes resolved and interval reservations. Positive normal
observations are conditional; rollback and restart counterexamples defeat a
general native implementation.

### C. Independent preactivation observer

State: staged-committed → observer-seen(C) → certificate(K) → clock-active(A), or
deny if uncertified. Trusted observer owns the observation; DB stores a certificate
bound to generation, batch digest, leader epoch and A. It takes the same gate then
locks the round, samples time after locks, sees the complete committed batch and
validates it before A. Intended linearization remains A; P/E depend on K itself
being ready in time and on safety continuity.

A read proves C for that particular snapshot. When the observer exits there is
no authoritative durable observation unless someone stores it. Storing K has a
final COMMIT gap. The actual SyncRep test holds this last certificate across A:
the certificate's observation time and W are early, but its first usable state is
late. `W(K)<A` backdates. Another observer confirming K repeats the same problem.

An external certificate or live session-owned capability can avoid an additional
SQL write only by becoming part of the authorization authority. It must be
exclusive, available and fenced through recovery, unavailable to browser forgery,
and synchronously respect every graph/safety mutation. A signature proves issuer
identity, not current primary readiness. The lab has no such recoverable authority.
Observation after A rejects late arming safely, but cannot bless old A. Clock,
failover and certificate retention prerequisites remain unproven.

### D. Trusted authorization coordinator

Design only: private DB manifest → loaded/validated authority generation → one
timestamped activation epoch → expired/revoked, or abort. Coordinator would own
the sole authorization state; DB would retain immutable manifest, reservations,
event identity and eventual receipt/projections. Its serialized timestamped
transition defines P; its elapsed clock defines E=P+86400. Members cannot access
the DB/media through a competing predicate. Whole-round atomicity comes from a
single immutable generation pointer, not emitting per-pair permissions.

The crucial missing primitive is a demonstrated timestamped, recoverable authority
transition with a safe UTC/elapsed mapping. Sampling a clock and then logging or
flipping state can still be interrupted between instructions; a log's proposal
timestamp is not automatically its applied/visible time. A central service alone
does not solve this. No protocol was prototyped or external infrastructure added.

For safety, all matching-relevant writes must enter that authority before exposing
DB changes, or use a proved joint admission protocol. The current browser profile
and preferences writes enter DB statement triggers, so an independent coordinator
cannot blindly cache them. Calling a network service from those triggers while
holding locks risks partitions/deadlocks; an asynchronous outbox permits stale
matching and is insufficient for immediate veto. Existing `(2101,1)` plus a
coordinator mutex introduces lock ordering/cross-system atomicity obligations.

Recovery needs a single fenced leader, committed epochs and veto log, preserved
deadlines and fail-closed partitions. A lease needs a trusted clock and explicit
clock skew/expiry model. Do not accept a follower or recovered cached manifest
until all dependencies are authoritative. Cancellation cannot turn an already
published round into a fresh attempt. This architecture might fit after approved
additive changes, but shifts far more ownership than a simple Node solver worker.

### E. Enforceable bounded-delay future activation

State: private → prepared with certificate of bound → scheduled-ready(A) → active
→ expired; cancel when any precondition fails. A measured bound delta must cover
the last commit, WAL/local disk, replication, procarray visibility, lock cleanup,
authorization scheduling and any recovery required before A. With a genuine
enforced bound, immutable inputs and continuous clock/authority, choosing A beyond
that bound supports P=A and E=A+86400. Durable state/fencing and safety ordering are
the same as B; an overrun must be prevented from authorizing, not detected only
after it has shortened access.

No such bound is documented or enforced for this managed Supabase design. Average,
p99, statement/lock timeout, CPU limit and arbitrary lead time are not a hard
upper bound; timeouts can interrupt a wait after local commit rather than undo it.
Unbounded restart/partition/scheduler delay violates the assumption. Local testing
provides counterexamples and finite samples only. Do not install this protocol.

### Simpler logical admission designs

Two-stage committed state with separate SQL activation reduces operational
uncertainty but still has the last activation COMMIT gap. A first member request
starting a durable shared epoch has the same issue; per-member timers violate a
common P. A recoverable timestamped lease authority is candidate D and requires
the missing clock/transition primitive, not simply another UUID and deadline.

An owner-approved logical scheduled window could define P by the committed
scheduled epoch even when initial backend availability is delayed. That changes
approved D2 and can visibly reduce usable initial time. “At least 24 hours after
confirmed readiness” could tolerate extension and reconciliation, but changes
exact E and next-round eligibility. A bounded tolerance requires approved error
and deployment assumptions. None is silently implemented. First phone observation
remains irrelevant for all options.

## State and visibility diagrams

```mermaid
stateDiagram-v2
    [*] --> Private
    Private --> Armed: complete batch committed
    Armed --> Observed: independent fresh primary read before A
    Observed --> CertificatePending: persist observation
    CertificatePending --> ConditionallyReady: K visible and gates ready before A
    CertificatePending --> Blocked: K delayed past A
    ConditionallyReady --> Active: A under approved clock and authority
    ConditionallyReady --> Blocked: veto or missing activation readiness
    Active --> Expired: E = P + 86400
    Active --> SafetyRevoked: approved safety decision
    Blocked --> Private: new generation and validation before stale
```

`ConditionallyReady` is a proof precondition, not a proven persistent production
state. The executable naive certificate deliberately permits the invalid late K
counterexample. No diagram edge is a production endpoint.

```mermaid
sequenceDiagram
    participant W as Lab writer
    participant DB as Primary
    participant R as Independent reader
    W->>DB: Observe complete armed batch and sample C before A
    W->>DB: COMMIT certificate; native W recorded
    Note over W,DB: Actual SyncRep wait; procarray and locks retained
    R->>DB: Fresh snapshot before and after A
    DB-->>R: No usable certificate
    Note over DB: A passes
    W->>DB: Cancel lab replication wait
    R->>DB: Fresh snapshot after commit cleanup
    DB-->>R: Naive W less than A predicate authorizes late
    Note over R,DB: Atomic batch, but initial P greater than A
```

## Experiment inventory, evidence and limits

New files in `research/atomic-publication-lab/`: `readiness-244.sql`,
`readiness-244.mjs`, `readiness-244.test.mjs`, `clock-model-244.mjs`, the interrupted
attempt record and exclusively created `results-244-<timestamp>-<UUID>.json` files.
The README is extended. The exact reviewed Compose manifest, entrypoint,
Phase 2.4.3 helpers/schema/runner and accepted evidence are unchanged.

The retained lab is the same PG17.11 image, separate container/volume/internal
network, no host port and no development credential/volume. One CPU, 512 MiB,
16 connections and bounded client/statement/lock waits apply. Native commit
tracking and test standby names affect the lab only. Invoker helpers use empty
search paths; all lab244 tables have RLS, all browser/schema/function grants are
revoked. Trusted integer subjects are model inputs, not Auth identities or copied
private profile data. No worker solver, messages, photos or real votes run here.

Genuine independent sessions and explicit barriers establish event order. SyncRep
is inspected in `pg_stat_activity`; it is **after local WAL flush**, not a disk
flush fault. A held writer is explicitly released and successful exit checked.
Raw session outcomes are collected to avoid unhandled lock-timeout promises.
Browser denial uses the lab's NOLOGIN role, not a Supabase HTTP integration.
The postmaster is stopped across A and restarted only in the guarded lab. This
is a primary restart, not physical standby promotion. Clock jumps are deterministic
models only. Generation receipt tests cover a small model, not productive fairness.

The first attempt failed on an inherited four-second reader lock timeout during
the deliberate longer hold. An uncollected rejection terminated Node before
`finally`; its interrupted evidence is retained rather than relabeled passing.
The fix uses bounded 15-second waits/raw outcomes and explicit successful result
checks. A new full run rechecks the accepted baseline and stops the retained lab.
SQL/client timeouts are experimental bounds, never production readiness proofs.

A second retained attempt reached nine successful investigations and failed an
assertion expecting 22023 after a preparation race. The actual 40001 correctly
rejected the generation invalidated by the veto. The assertion is corrected to
40001. That attempt's aggregate preservation flag incorrectly depended on overall
experiment success; its before/after fingerprints are identical. The flag now
reports the independent preservation check, not whether protocol assertions pass.
Neither failed attempt is included as a successful final lab run.

Final evidence: [results-244-2026-10-13T20-01-58.902Z-00000000-0000-4000-8000-000000000001.json](../research/atomic-publication-lab/results-244-2026-10-13T20-01-58.902Z-00000000-0000-4000-8000-000000000001.json).
The completed run reported **19 passed assertions, zero failed, four blocked,
four untested**. Those 27 investigations are separate from Node test totals.
The assertions took 196.48 seconds in aggregate; measurements include Docker
guards/transport and scheduling, not a production capacity estimate.

| Investigation | Actual observation in the completed run |
| --- | --- |
| Independent observation | Two armed pairs visible in a fresh primary snapshot before A; observer exits; absent certificate remains inaccessible after A. |
| Positive conditional certificate | Complete certificate independently visible before A; zero pairs before, two afterward; no activation-time write. P=A remains conditional on authority/clock/gate assumptions. |
| Late precommit arming | Writer commits only after A; late independent certification rejects 22023; zero authorized pairs. |
| Actual arming SyncRep | W<A; XID status was **in progress**, snapshot visibility false and armed rows invisible. Fresh status correctly rejects the pending transaction; after cleanup, current status/LSN still cannot establish historical readiness before A. Late certification rejects. |
| Actual certificate SyncRep | W(K)<A but zero authorized pairs after A while COMMIT waits; two after release. Later query time was 2291.247 ms past A, an observation gap, not an exact measurement of M/P. |
| Three pre-A veto kinds | Block, Pause and restriction each visibly cancel whole generation before A; zero pairs afterward. |
| Pending veto and gated reader | Independent member backend observed waiting; ungated read returned two stale pairs after A, try-gate zero, serialized reader zero after veto commit. |
| Preparation race | Veto owns gate; independent publisher waits, then receives stale-generation 40001 and no authorization. |
| Rollback crossing A | Try-gate zero at/after A while writer held, then two using old A after writer rollback. Privacy-safe denial does not establish a full-duration P=A. |
| Postactivation behavior | Pause leaves two active pairs; Block reduces to one without changing nominal E. |
| Session crash | Lab-only backend termination rolls back uncommitted veto; no invented committed restriction. Controller lock is explicitly released. |
| Actual restart across A | Same cluster system identity, changed postmaster start; old certified marker survives but boot check returns zero. No failover or actual recovered publication is claimed. |
| New recovery fixture/retry | New synthetic round has distinct receipt; identical arm retry leaves one receipt. Old epoch is not reactivated. |
| Stale boundary | A beyond supplied stale instant rejected by CHECK 23514; local 19:55/20:00/22:00 conversion separately verified. |
| UTC/DST | 86400 timestamp seconds in spring, autumn, summer and winter, with Bucharest session timezone. |
| Clock models | Backward wall step resurrection and forward physical shortening demonstrated deterministically; monotonic terminal latch rejects resurrection and another boot. No host adjustment. |
| Browser denial | Four direct table/helper attempts denied 42501; no actual Supabase HTTP/media integration enabled. |

Blocked: exact production D2, actual local WAL-flush fault instrumentation, real
host clock changes and physical failover/split-brain continuity. Untested: external
timestamped coordinator, certified managed-runtime delay bound, real Supabase
Realtime/Storage/cache integration and productive fairness. Neither category is
reported as passing.

## Repository verification and preservation

Relevant guard/model run: **7 passed, zero failed/skipped/cancelled** (three
existing guards and four new mode/remote/clock tests). These seven are also included
in the final non-destructive repository run, so do not add them twice.

Final repository command used both local DB mutation flags set to `0`:
`node --test tests/*.test.mjs research/atomic-publication-lab/guards.test.mjs research/atomic-publication-lab/readiness-244.test.mjs`.
Result: **240 total, 226 passed, zero failed/cancelled, 14 skipped**, 31.245 seconds.
Ten development-database fixture/race suites deliberately remain unexecuted;
four existing D2/fairness/automatic-finalizer placeholders remain skipped. Even
rollback fixtures would mutate the development database temporarily and are not
authorized here. Solver, objective ordering and 128-user guard are unchanged;
their non-database regression tests passed. No large benchmark was performed.

Standalone TypeScript check (`npx tsc -b`), final lint and production build passed.
Lint retains the pre-existing `privateClient` unused-variable warning at
`tests/rpc-security-test.mjs:43`. Vite retains the 591.16 kB JS chunk warning and
plugin timing advisory. No new lint warning or dependency was introduced. Build
completed in 24.49 seconds. `git diff --check` passed with existing CRLF conversion
notices. [Verification inventory](../research/atomic-publication-lab/verification-244.json)
records the completed checks separately from protocol proof.

Before/after read-only fingerprints and all development container identities,
mounts, ports, networks, image IDs/settings match both this run and the accepted
Phase 2.4.3 baseline. The full evidence holds the aggregate inventory, never raw
account rows. Important unchanged hashes:

| Data | Rows | Before = after MD5 of canonical sorted-row evidence |
| --- | ---: | --- |
| Auth users | 6 | `b67bc52e7e6dfb96b9b6b4a0016b3534` |
| Profiles | 6 | `948474e75f8c4e1d77c5c64d7782d139` |
| Preferences | 2 | `92e2ea0ab0aea9b099946a94155b4848` |
| Legal documents | 2 | `1cee3bde647bf9fd3f9955fd4a99ff54` |
| Legal acceptances | 6 | `b5f3d677e9a3d683afe1161433c4761f` |
| Safety | 1 | `b3e0e6f79a5fdc727680e03e8b1b88b4` |
| Participation | 0 | `d41d8cd98f00b204e9800998ecf8427e` |
| Migration ledger | 16 | `2b0fc885e6e74406033d84e9634d2631` |
| Private functions | 59 | `2a239f0a6e0e843a8b585491760328df` |

Development commit tracking remains off, fsync/synchronous commit on, timezone UTC
and WAL level logical. Five accepted Phase 2.4.3 artifacts' SHA-256 values are
unchanged. The lab container is verified stopped, volume retained; an independently
permitted process inspection found **zero active readiness Node runners**. The
initial sandbox CIM query was denied, so its apparent zero was not used as proof;
the subsequent permitted read-only process query supplied the actual count.
No continuous service, deployment, reset, Cloud access, commit or push occurred.

## Safety races and finalization compatibility

| Race | Actual model observation / integration requirement |
| --- | --- |
| Block, Pause or restriction committed before A | Each cancels the complete model generation. Future worker must recompute the whole admitted graph. |
| Veto admitted before A, commit after A | Ungated read sees stale two-pair batch; try-gate denies; gate-wait reader sees committed cancellation. No precommit admission time may be ignored. |
| Veto racing preparation | Independent publisher waits at gate, then rejects canceled preparation. |
| Pending veto rolls back after A | Try-gate denied at A but allows old A afterward. Denying while pending is safe for privacy and insufficient for duration proof. |
| Block after active | Affected pair terminally revoked, unaffected pair remains. This is approved postactivation safety, not initial partial publication. |
| Pause after active | Existing chat remains; only later matching participation changes. Do not misclassify Pause as Block. |
| Session killed before veto commit | Model veto rolls back. A click/request is not a durably accepted safety decision. Real worker death after a committed veto must not undo it. |
| Old vote admitted before its E, commit after E | Existing finalizer must wait, read committed vote and create/close exactly once before certifying new graph. Not reimplemented/tested in lab244. |
| Graph change after cutoff | Revalidate every source/consent/relationship version; invalidate entire proposal generation. No dropping only the affected selected pair. |

No protocol may hold safety operations hostage until a scheduled A. The current
global gate already serializes writes for small pools; long-held publication locks
would make that behavior worse. Any new authority must retain immediate revocation
and current missing-safety fail-closed checks. Unblock/clearance never reopen a
terminal conversation or media consent. New permanent Connections do not consume
temporary capacity but invalidate that pair's future matching edge.

## Bypass and deployment requirements

| Boundary | Required future enforcement; nothing enabled here |
| --- | --- |
| Proposal tables and RPCs | Private/RLS/no direct browser grants; no browser solve/release function, no caller generation/time override. Member summaries only after certified release and safety checks. |
| PostgREST | Expose only narrow authenticated member functions. A database view returning hidden proposals bypasses a coordinator; service role never enters React. |
| Read replicas | Do not authorize on stale safety/release state. Route authorization to primary; replica query success is not an authority certificate. [Supabase replica routing](https://supabase.com/docs/guides/platform/read-replicas). |
| Realtime | Do not publish private proposals/votes or hidden identities. Notify only neutral changed status; fetch through authoritative API. Channel admission is not per-request lifecycle authorization. [Realtime authorization](https://supabase.com/docs/guides/realtime/authorization). |
| Storage/signed URLs | Private bucket and validated consent. A bearer URL with a future TTL cannot automatically satisfy immediate Block/closure revocation; use an authoritative gateway or proved revocable capability. Already downloaded content cannot be retracted. [Storage downloads](https://supabase.com/docs/guides/storage/serving/downloads). |
| Caches and long requests | Never cache permission through a veto or expiration. Recheck before protected action/content release; define in-flight response semantics. Existing data already disclosed cannot be undisclosed. |
| Recovery | Fenced leader epoch; complete durable manifest and receipt; no late bootstrap using old A. Distinguish never-released cancellation from previously activated outage. |

No Cloud capability or production network configuration was checked. The source
references inform requirements, not claims that hosted settings are configured.

## Failure/recovery matrix

| Operation/fault | Persistent state | Safe next action |
| --- | --- | --- |
| Stage/arm rollback or crash before commit | No new committed marker | Retry same fenced operation privately; no assignment/fairness. |
| Arm COMMIT held past A | Late durable batch, no timely certificate | Reject independent late certification; keep hidden; new generation/P requires full validation and proof before stale. |
| Certificate COMMIT held past A | Early C/W but late K | Existing naive model fails; cannot certify from timestamp. Production path stays disabled. |
| Observer exits | Batch persists; read observation not automatically recorded | No access from unpersisted observation; external authority would require its own fencing/recovery. |
| Pre-A veto held | Uncommitted cancellation; gate outstanding | Deny/serialize access. Do not access stale graph. On rollback, exact old-A activation still unproved. |
| Restart across A | Old marker survives, new postmaster identity | Lab denies old epoch; production needs proof of never-exposed status or prior activation continuity, not unconditional reset. |
| Receipt response lost | One committed receipt | Return original identity; no duplicate release. Exact P remains separate. |
| Recovery/new A exceeds 22:00 | Cannot legitimately release that round | Cancel/fail per approved round policy; freeze waiting, no fabricated assignment. |
| Failure after a proven release | Durable authoritative P/E and outcome | Recover same epoch/interval, reconcile exactly once; no new timer or replacement. This authority is not implemented. |

## Future additive integration, only after approval

1. Specify and prove the single authorization authority, timestamped activation and
   clock/recovery model. Existing synthetic receipts must not be relabeled real.
2. Preserve immutable cutoff inputs and precompute adoption; validate final current
   graph under consistent gate/lock order. Resolve due older conversations using
   the existing vote/finalization protocol, then invalidate/recompute on changes.
3. Stage complete round reservations and an immutable activation identity with
   generation/fence/manifest. Keep all pairs inaccessible until proven release.
   Historic GiST half-open ranges must remain; no overlapping late old chat.
4. Define a future production receipt tied to actual P, common E, exact members,
   graph and epoch. Existing immutable synthetic times/ledger triggers need a
   reviewed forward-only transition contract; do not update past evidence.
5. Authorize every member/media action through that same primary/authority and
   current safety. Integrate direct source writers without inverse locks or
   asynchronous veto lag. Rehearse restart, split-brain and clock anomalies.
6. Only after actual release authority exists, reconcile assignments, pair history
   and participant outcomes with exactly-once receipt keys. Released resets wait;
   successfully completed eligible-unmatched increments; failed/canceled/withdrawn/
   ineligible freezes. Prior seven Bucharest dates `[D-7,D)` remain unchanged.
   Block later rounds from partially reconciled history. No prepared fairness.

No migration, phase promotion, capacity change, Second Chance integration,
retention deadline, erasure cascade or new service is included in this phase.

## Decisions requiring owner approval

| Situation | Options and trade-offs | Recommendation / implementation gate |
| --- | --- | --- |
| No certified native activation primitive under current failures | Retain exact D2 and pursue a dedicated timestamped/fenced authority; or approve logical scheduled availability/tolerance/minimum-duration semantics. Dedicated authority costs complexity; contract changes can affect usable chat time and skipped rounds. | Keep exact D2 unchanged and publisher disabled. Explicitly select authority/failure model before more implementation. |
| Clock continuity unspecified | Approve a disciplined UTC wall-clock operational model with stated limits; or boot-inclusive monotonic authority with persistent UTC/failover mapping. Steps/slew, suspend and leap treatment differ. | Specify measurable error/step/suspend/recovery rules, without inventing a tolerance. Blocks production timing proof. |
| Readiness lost around first activation | Cancel only provably never-exposed epochs and reprepare before stale; or require a durable activation authority surviving failures. Cancellation alone cannot identify exposed status. | Require a proved never-exposed/activated distinction. Infrastructure failure is not an early safety-closure permission. Blocks release/recovery integration. |
| Custom binary, physical standby or host clock test needed later | Separate disposable instrumentation with scoped approval; or defer until protocol warrants it. Custom binaries/host clock changes have extra risk and operational cost. | Do not proceed automatically. Request exact scope only if a selected protocol needs that evidence; not a current blocker to reporting negative findings. |

These do not reopen confirmed 24-hour duration, atomic batch, stale boundary,
private voting, opt-in participation, cutoff, safety or matching priorities.

## Exactly one owner acceptance test

From PowerShell, run this single self-contained command:

```powershell
& { Set-Location -LiteralPath 'C:\Users\theli\Desktop\dating-app'; node research/atomic-publication-lab/readiness-244.mjs --isolated-d2-readiness run }
```

Docker Desktop and the existing local Supabase baseline must already exist; the
cached lab image is used without pulls or environment credentials. The runner
validates fixed lab labels/volume/network/manifest and distinct SQL identity,
compares accepted development hashes read-only, tests readiness, actual SyncRep,
safety ordering and restart across A, records a unique new evidence file, restores
lab synchronous standby configuration and stops the lab retaining its volume.
It does not run the older overwriting evidence command. Keep one lab runner active.

Expected final concepts: `existing_environment_unchanged:true`,
`production_release_enabled:false`, `lab_status:"stopped_volume_retained"`,
`d2_proven:false`; `passed:19`, `failed:0`, `blocked:4`, `untested:4` and clock
assumptions. A passing counterexample is evidence against that protocol.
Unexpected timing or assertions fail the run and retain a versioned result;
do not bypass guards or call a failed run D2 proof. Forced terminal/process exit
can defeat JavaScript cleanup; inspect only the fixed lab resources in that case.

Stop after Phase 2.4.4. No production publisher work is authorized by this report.
