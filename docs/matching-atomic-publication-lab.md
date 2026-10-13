# Phase 2.4.3 — Isolated atomic publication laboratory (D2)

Research only, 2026-10-13. Production release remains disabled. No migration,
function, Auth setting, account, matching service or Supabase configuration was
changed in the existing project. All database mutations and faults target a
separate, freshly initialized PostgreSQL cluster.

## Result and recommendation

**Atomic whole-batch visibility is demonstrated; exact production D2 is not.**
The lab observes zero authorized pairs before a private batch commits and both
pairs afterward. Native commit tracking supplies a recoverable timestamp, but an
actual synchronous-replication COMMIT wait demonstrates that timestamp existing
while the batch remains invisible to fresh primary snapshots. The same hold can
cross a future activation or stale boundary. Additional confirmation and a
centralized gate repeat the timestamp/availability problem.

The most promising practical direction is **a durably complete private batch with
future activation through one primary authorization predicate**, with **proved
preactivation readiness and an explicit clock/availability model**. A positive
lab case verifies the complete committed batch before A and then observes shared
authorization without another activation write or a surviving worker. This is a
conditional construction, not a deployable late-commit rejection solution. The
lab's deliberately naive `commit_timestamp < A` check is experimentally defeated.
Do not promote it to production, add a fixed buffer and call the problem solved,
or start productive fairness from these model receipts.

The owner has now explicitly qualified the nominal 86,400-second interval by
immediate safety revocation. That resolves the earlier safety-versus-duration
ambiguity. Clock behavior, reliable readiness certification, recovery crossing A,
and serialized final graph vetoes remain open technical/deployment obligations.

## Scope, inspection and actual integration boundaries

Cross-checked the seven requested documents and actual migrations/worker paths,
including the four Phase 2.4.2 additions. Existing local baseline has six accounts,
16 migration entries and 59 private functions. Its PostgreSQL is 17.11, commit
tracking off, primary, UTC, fsync/synchronous commit on. Source tree HEAD remains
`7bc67683849f81254a7f6ffaba039259a3b67402`; uncommitted Phase 2.4.1/2.4.2 files are
part of the inspected source, not presumed to exist in GitHub.

Relevant actual invariants:

- Admission uses exclusive transaction gate `(2101,1)` before source/row locks,
  READ COMMITTED and strict pre-cutoff admitted versions. Immutable snapshots
  preserve withdrawal and consent. Precomputed calculation adoption obtains fresh
  operation ownership; a cached fence is not authorization.
- Worker leases are 30 seconds with increasing fences and bounded attempts.
  Store/revalidation exports whole current evidence and invalidates generations.
- Lifecycle member operations check publication, membership, both account safety
  records, Auth restrictions, bidirectional Blocks and server deadlines. Votes
  sample the clock after the necessary locks. Finalization serializes committed
  votes. Closed relationships never reopen through ordinary APIs.
- Current release receipts accept **only `synthetic_fixture`**. There is no actual
  publisher. Expiry is a UTC-generated 86,400-second difference from stored
  publication; that arithmetic is not a certificate of actual visibility P.
- Historic member intervals have a real GiST exclusion constraint, not an
  `active=true` unique shortcut. New snapshots explicitly permit prior 20:00
  expiry provisionally and exclude 20:03 expiry for the entire next round.
- Real waiting counters and completed outcomes remain unavailable. No prepared
  proposal counts as a delivered assignment or resets waiting.

## Laboratory isolation and inventory

Files are under `research/atomic-publication-lab/`: `compose.yaml`, `entrypoint.sh`,
`io.mjs`, `schema.sql`, `run.mjs`, `guards.test.mjs`, `README.md`, `environment.empty`,
`verify-preservation.mjs`, `environment.json`, `preservation.json` and `results.json`.
This document is the only architecture addition. Runtime files,
old applied migrations and existing development database paths are unchanged.

The lab uses the **cached same binary image**,
`public.ecr.aws/supabase/postgres:17.11.0.003`, image ID
`sha256:7374d196da7e301512cc5329e18040e0f7bb856287b323777cdadecccbc6c7e4`.
The entrypoint is replaced, runs fresh initdb with a separate lab owner/password,
and does not run Supabase initialization or mount/copy Supabase records.

| Resource | Development (read-only) | Laboratory |
| --- | --- | --- |
| Container | `supabase_db_dating-app`, ID prefix `3cd5ac74e8f0` | `d2_atomic_lab_243_db`, Compose project `d2-atomic-lab-243` |
| Volume | `supabase_db_dating-app` | `d2_atomic_lab_243_data`, separate named volume |
| Network | `supabase_network_dating-app` | `d2_atomic_lab_243_network`, internal only |
| Host database port | 54322 | None; psql through guarded Docker exec/Unix socket |
| DB owner | Existing Supabase postgres | Fresh `d2_lab_owner` |
| SQL cluster/system identity | Captured read-only | `cluster_name=d2-atomic-lab-243`, distinct system identifier |
| Commit tracking | Off, unchanged | On, lab startup only |

Container/volume/network ownership labels must be `research.owner=dating-app-d2-243`.
An exact SHA-256 allowlist of the reviewed static Compose manifest is checked
before creation/cleanup; changing targets, mounts, bounds or flags requires a new
explicit review. The lab's environment file must contain comments/blank lines only;
the root project's environment/credentials are not loaded. Guards reject remote
Docker overrides, unrelated collisions, a shared development
volume, unexpected bind mounts, host ports and any development container identity.
The local socket is pinned. There is no caller-supplied database URL/container name.
Existing containers, image IDs, mounts, ports, network names, server settings,
migration versions and aggregate fingerprints are recorded before creation and
after stopping. Actual lab database identity is checked separately.

Limits: one CPU, 512 MiB container memory, 96 PIDs, 16 database connections,
32 MiB shared buffers, 1 MiB work memory, 64 MiB shared-memory allocation,
bounded 2 MiB/two-file Docker logs, bounded WAL size settings and helper/SQL timeouts.
WAL settings are soft limits, not disk quotas. Inputs and experiment loops are
finite; no recurring scheduler, public port, external provider or deployment exists.
The lab is stopped after each run, with its volume/evidence retained.

## Intentionally simplified executable model

The lab has only synthetic `lab.rounds`, `lab.pairs`, `lab.safety`, `lab.intervals`
and `lab.identity`. Integer subjects and random round UUIDs are fixture identifiers,
not copied Auth identities. Two pairs make observation of a partial batch clear.
`lab.stage` and `lab.mark` model a complete batch, generation/fence/lease checks,
one receipt and primary gate `(243,1)`. `lab.confirm` models an extra confirmation
transaction. `lab.authorized_count` is trusted measurement instrumentation, not a
member API. Its explicit clock argument is lab-owner-only for deterministic models;
there is no runtime/client time override. All tables have RLS and no browser grants;
helpers/default PUBLIC EXECUTE are revoked. Browser negative tests exercise denial.

`lab.veto` cancels unpublished model generations, revokes affected pairs and never
reopens them when the fixture restriction is cleared. An active safety-qualified
round can retain one unaffected conversation; this is post-publication revocation,
not initial partial publication. Clearing a lab fixture restriction does not
resurrect terminally revoked pairs. Future write-admission/commit crossing A still
needs production proof; the toy timestamp classification is not that proof.

The model does not implement Supabase JWT verification, adult/signup/legal logic,
real snapshots, compatibility optimization, pair history, votes/Keep, Connections,
messaging, Storage, productive fairness or production release. Existing lifecycle
code remains the required source for those invariants. Reusing integer subjects
between independent laboratory cases is not a Second Chance feature.

## Event definitions and what was measured

`Q` private proposal; `W` native commit-record timestamp; `D` durable WAL evidence;
`M` fresh primary snapshot visibility; `A` predeclared activation time; `P` common
server authorization boundary; `R` recovery/confirmation receipt; `O(u)` individual
client observation; `E=P+86400` common scheduled expiration.

Independent psql sessions, explicit advisory barriers and actual database wait-state
queries establish concurrency. A held transaction cannot proceed until the
controller releases its separate lab lock. Competing publishers and overlap
inserts are observed waiting in `pg_stat_activity`, rather than inferred from
sequential calls. The COMMIT-stage tests set lab synchronous standby names to a
nonexistent lab standby and use `synchronous_commit=remote_apply` for the writer.
They wait until the backend actually reports `SyncRep` before inspecting or killing.

This is **after local WAL flush**, not a local fsync stall. PostgreSQL's 17.11
commit path records the timestamp, flushes WAL and later waits for replication
while retaining procarray/lock state; MVCC/gate availability follows afterward.
This source ordering supports interpretation of the observed counterexample.
[PostgreSQL 17.11 commit source](https://github.com/postgres/postgres/blob/REL_17_11/src/backend/access/transam/xact.c),
[synchronous replication source](https://github.com/postgres/postgres/blob/REL_17_11/src/backend/replication/syncrep.c).

Observer gap measurements include Docker transport, query scheduling and postcommit
observation. They are **not exact measurements of M or P**. The controlled barrier
and `SyncRep` state prove that visibility was withheld; observed duration is an
upper-bound observation gap. No claim equates an acknowledgment or notification
with publication. The normal SQL examples do not wait 24 physical hours; they
verify deterministic expiration arithmetic/boundaries and DST examples.

## Protocol comparison and safety reasoning

| Candidate | Durable states/authority | Linearization and clock | Result |
| --- | --- | --- | --- |
| A: one committed batch/receipt | private → committed; generation/fence, unique round receipt; primary transaction | Atomic MVCC M exists, but sampled W/P precedes visibility and gate availability | Atomicity demonstrated; exact timer shortcut fails |
| B: durably staged future activation | private → future-ready → logical activation at A, or cancelled; immutable A/receipt/generation | No later write is needed **if all readiness and safety conditions are already established before A** | Positive conditional scenario; naive W<A fails under real COMMIT hold |
| C: centralized authorization/confirmation | private → committed → confirmed; primary-only API/gate | Reads/writes serialize, but confirmation sample still precedes its commit; gate can delay access | Essential authorization boundary, not an independent certified P |
| D: external sequencer/clock | staged DB generation → externally certified activation epoch; fencing and durable external authority | Requires a timestamped authority event consistent with every DB authorization | Design only; more complexity; cannot fix D2 by another ordinary logged timestamp |

### A — atomic batch, unproved timed visibility

Invariant A1: all prepared pairs and one receipt become committed together; no
per-pair activation API exists. Supported state changes hold the gate and reject
stale generation/fence/lease and incomplete pair count. Two publishers serialize;
one succeeds, an identical retry returns the stored receipt, another request fails.
ROLLBACK exposes nothing. Recovery replays one locally durable outcome after a
lost acknowledgment. These are state-machine and observed transactional properties.

Timer claim A2 is false: if the last timestamp sample is s and COMMIT/lock cleanup
delays authorization by d>0, expiry s+86400 leaves only 86400−d after P=s+d.
Local crash recovery after the commit record does not produce an exact historical
visibility timestamp. It can restore a marker that nobody could authorize before
the crash. A precommit stale check likewise does not prove P≤22:00.

### B — conditional theorem and its missing enforcement

Let the durable whole batch B, immutable A and complete authorization code be
visible on the authoritative primary before A. Let the following preconditions hold:

1. **Readiness:** all required last commits/locks are complete before A. A recovered
   copy cannot introduce a previously unavailable, late-armed batch as though it
   had been active since A. Failed readiness leaves the whole generation private.
2. **Clock:** one specified UTC authority advances continuously through A/E, without
   backward/forward steps that skip the boundary or resurrect expiry; acceptable
   error/slew semantics are separately approved. Timestamp arithmetic alone does
   not certify physical elapsed time.
3. **Authorization availability:** the primary/trusted authorization boundary is
   available at A, with no unresolved admission/publication lock delaying the
   first possible authorization to a later P. Outages after already established
   activation are distinct from first readiness/activation delayed by an outage.
4. **Graph:** final cutoff roster/source/consent/relationship generation is unchanged
   or a committed pre-A veto cancels the **whole** generation. A pending writer
   admitted before A must have a specified serialized outcome; it cannot silently
   race a clock-only read that bypasses the existing admission gate.
5. **Intervals:** previous due chats are actually finalized, Connections/pair history
   rechecked, and all new `[A,A+86400)` reservations exist without overlaps. A prior
   20:03 expiry remains ineligible for that round even at late A=20:04.
6. **Access:** every read/write uses a fresh primary predicate on the same activation
   identity, with current membership/safety. No replica, cache, Storage URL or
   Realtime bypass supplies independent permission. A≤the round's stale boundary.

Then, for otherwise authorized participants, the shared predicate is false for
t<A, true on `[A,A+86400)`, and false at/after E; no last activation write is needed.
All pairs use the same committed B/A, so initial visibility is all-or-none.
This proves **P=A only under those preconditions**, independently of O(u). It is
not a proof that this PostgreSQL deployment can enforce those preconditions.

The positive experiment observes the entire arming row through a fresh snapshot
with server clock still before A. That proves readiness for **that executed case**
under the stable-clock assumption. It does not make an unobserved/late run safe.
The naive executable predicate also checks native W<A. A real `SyncRep` wait
demonstrates W<A while M>A; subsequent reads incorrectly allow the batch with a
backdated nominal A. Therefore it is deliberately unsafe outside the positive
preconditions and remains lab-only.

A production completion certificate cannot be "observe early, write verified=true"
without accounting for the final verification COMMIT. A reliable externally
established completion bound δ could make W+δ<A sufficient, but only if δ includes
WAL/storage, replication, visibility, lock release and relevant scheduling delays
and is enforced across recovery. A percentile or finite configured sleep buffer
does not establish such a bound. Statement/lock timeouts do not turn a locally
committed cancellation of synchronous wait into a proven pre-A visibility event.

**Recommendation:** retain B as the least-complex research direction, require a
concrete readiness/late-commit/epoch mechanism and owner-approved deployment model
before any production schema/API. Until then fail closed and keep release disabled.

### C — fresh authoritative API, not a timestamp oracle

C should enforce membership, current safety, deadlines, generation and irreversible
closure using the actual private lifecycle model. Its serialization can define
which committed mutation wins. It cannot recover an exact common P from a time
sample taken before the marker/confirmation transaction becomes accessible.
Sampling after acquiring locks protects vote deadlines; it does not solve the
last publication commit gap. A first-request-per-user timer violates a common P;
a globally persisted first-request timer has the same persistence gap.

### D — external durable authority

An external coordinator helps only if it supplies a certified timestamped state
transition, one activation epoch, durable recovery and fencing, and all DB/API
access consults that authority consistently. A SQL row written after an external
acknowledgment repeats the last-commit problem. A signed certificate may carry
preactivation facts, but must also prevent late materialization/backdating and
stale use after primary failover or veto. Signatures alone do not prove timely
database availability.

Network partitions must deny access when authority/generation cannot be checked;
split-brain requires an exclusive epoch/lease authority and a defined clock model.
Primary failover must preserve both data and the activation certificate, not just
an old leader's promise. A custom timestamped storage/authorization primitive or
external sequencer is not universally impossible, but neither is supplied by this
project. Added ops, monitoring, hosting and availability cost are disproportionate
for a two-pair app without a proven need. No external coordinator was prototyped.

## Recovery and publication failure matrix

| Situation | Persistent state / observed result | Safe future production treatment |
| --- | --- | --- |
| Before staging COMMIT / rollback | No release marker | Retry fresh fenced generation; no fairness |
| Native commit stamp available during SyncRep | Timestamp/local durable WAL may exist, rows still invisible | Do not equate W/D with P or accept W<A as readiness |
| COMMIT held past A | Late marker can appear with earlier W/A | Keep hidden unless a proven late-arming exclusion mechanism exists; recompute/reschedule within stale policy |
| Separate confirmation delayed | Confirmation stamp precedes access | Same unresolved proof, not another solution |
| Lab SIGKILL during SyncRep | Locally durable marker recovers without acknowledgment | Inspect unique receipt/idempotency; local durability is not replica/failover certification or a P label |
| Restart finishes before verified A | Committed batch survives; time predicate activates without worker | Positive conditional readiness case only |
| Restart/recovery crosses first activation | Not tested as a successful D2 protocol | Fail closed for uncertified activation epoch; no backdated first availability |
| Two publishers | One receipt, loser rejects or exact retry replays | Gate/fence/generation/manifest constraints, whole round |
| Veto wins before arming | Cancelled generation, no authorization | Full graph recomputation; no individual pair deletion |
| Safety revocation after activation | Affected pair inaccessible; nominal E unchanged | Preserve approved safety qualification and terminal closure |
| Stale threshold crossed during COMMIT | Early stale check can pass while visibility occurs too late | Prove actual P≤22:00; otherwise cancel, no blind publication |
| Future activation A>stale | Arming rejected | Original round cannot transfer silently to tomorrow |
| Old 20:00 interval | Adjacent range accepted, provisional eligibility | Actually expire/finalize before release; Keep excludes prior pair |
| Old 20:03 interval | Frozen cutoff exclusion even after 20:04 | Skip that round; no overlapping temporary access |
| Missing/GC'd commit metadata | Missing commit evidence | Never silently use zero/now/transaction time; durable application authority required |

## Integration implications — future approval only

Keep Phase 2.4.2's private daytime calculation → immutable cutoff → fresh fenced
adoption → whole-graph revalidation pipeline. A future publisher must consume only
the current proposal generation/manifest, resolve actually due previous votes,
revalidate Blocks/safety/Pause/consent/preferences/Connections/history/intervals,
and atomically reserve the entire validated round. Any relevant graph change
invalidates and recomputes the whole matching; never drop a selected pair and
claim the old global optimum remains.

A proven activation receipt would bind round/date, current generation/fence,
complete manifest/digests, all member reservations, certified common P/E, policy
and activation epoch. It must outlive native XID metadata and be recoverable after
uncertain acknowledgments. Existing synthetic-only receipt CHECKs cannot be
changed until D2 proof and explicit implementation approval. The same conversation
identity must later carry mutual Keep into one permanent Connection; the lab does
not copy or implement chat/votes/Connections.

Only confirmed delivered assignments may update the immutable assignment ledger,
pair history, participant outcomes and exactly-once fairness projection. Waiting
reset/increment/freeze and `[D-7,D)` local calendar burden need coherent receipt-based
reconciliation; later rounds cannot consume partial preceding outcomes. Lab receipts
are not real fairness authority. Failed/stale/private rounds do not count as
successfully completed eligible-unmatched rounds.

Member APIs require primary-side fresh authorization at each operation. Direct
table grants/publication, a replica-routed Data API, long-lived Realtime permissions,
cached permission decisions or independent signed Storage URLs can bypass current
state and safety. Hidden UI components are not authorization. No photo gateway or
Realtime/chat mechanism is supplied here; those future systems must inherit the
proved boundary. Previously learned client content cannot be made unknown, but
future access must cease immediately at approved closure/revocation.

## Authoritative sources and their limits

- [PostgreSQL 17 commit tracking setting](https://www.postgresql.org/docs/17/runtime-config-replication.html): startup-only enabling and synchronous standby configuration.
- [PostgreSQL 17 WAL settings](https://www.postgresql.org/docs/17/runtime-config-wal.html): local durability and synchronous commit modes. Lab cancellation does not certify remote durability.
- [PostgreSQL 17 synchronous replication](https://www.postgresql.org/docs/17/warm-standby.html#SYNCHRONOUS-REPLICATION): primary/standby semantics; no actual standby was provisioned here.
- [PostgreSQL 17 system functions](https://www.postgresql.org/docs/17/functions-info.html): commit timestamp API; old commit metadata can be removed and is not a permanent application receipt.
- [PostgreSQL 17 transaction isolation](https://www.postgresql.org/docs/17/transaction-iso.html): fresh READ COMMITTED snapshots and serialization boundaries.
- [PostgreSQL 17 transaction identifiers](https://www.postgresql.org/docs/17/transaction-id.html): native XID lifetimes/wraparound differ from durable application UUID identities.
- [PostgreSQL 17 monitoring](https://www.postgresql.org/docs/17/monitoring-stats.html): wait-state and load evidence.
- [Supabase read replicas](https://supabase.com/docs/guides/platform/read-replicas): replica routing is a separate consistency concern. Cloud settings/failover were not inspected or changed.

Source-backed implementation ordering, conditional mathematical reasoning, actual
lab observations and unproved deployment assumptions are deliberately separate.
No experiment claims nanosecond equality of a sampled timestamp and true P.

## Remaining decisions and smallest safe next step

| Decision / proof obligation | Recommendation | Blocks production? |
| --- | --- | --- |
| Readiness under late final COMMIT | Demonstrate an enforceable M/lock-completion-before-A certificate or a certified bound with fail-closed epoch handling; do not use W<A alone | Yes |
| Clock and availability model | Approve UTC accuracy/slew/steps, primary availability at activation, reboot/failover epoch and recovery crossing A; no silent backdating | Yes |
| Last pre-A graph mutation | Prove ordering/cancellation with the actual admission gate, including admitted writes that commit across A | Yes |
| Local WAL-flush instrumentation | Separate approval for a custom/instrumented PostgreSQL build or supported isolated fault injector; not approximated by pg_sleep/SyncRep | Further lab work only |
| Replica/failover rehearsal | Separate approved isolated topology and no real Cloud access; local restart is not failover | Yes for deployments using them |
| External authority | Defer unless B's proof shows a concrete need; an extra timestamped SQL write is insufficient | Depends on chosen design |

The smallest safe next step is owner reproduction/review of this lab and approval
of a precise readiness/clock model or a narrowly specified next isolated proof
experiment. No product duration rule is changed. No Phase 2.4.4, production schema,
publisher, scheduler, productive fairness or Cloud work is started.

## Exact results and manual acceptance

Final isolated run: **30 investigations: 25 passed assertions, 0 failed,
5 blocked**. A passed counterexample means the asserted defect was observed;
blocked entries are not passed protocols. The exact result for every named case
is in [results.json](../research/atomic-publication-lab/results.json).

| Evidence category | Actual outcome |
| --- | --- |
| Atomic batch / rollback / competing publishers | 0→2 authorization, one durable receipt, rollback stays private; independent publishers observed waiting |
| SQL sampled timestamp | Observation gap 2,634.352 ms after controlled pre-COMMIT hold |
| Separate confirmation | Observation gap 2,114.518 ms; same last-commit problem |
| Gate-dependent access | Observation gap 1,626.433 ms; central gate does not timestamp its availability |
| Native commit tracking / actual commit stage | `SyncRep` confirmed; commit timestamp exists with 0 authorized pairs; W-to-observation gap 3,884.331 ms |
| Future activation positive case | Complete batch independently observed before A, actual server observation reports 0 before A, 2 after; common UTC arithmetic 86,400 seconds |
| Late pre-COMMIT arming | Transaction really committed, native W≥A; authorization remains 0 |
| Future activation counterexample | Actual COMMIT-stage wait crosses A with W<A; 0 through A then 2 after release, late observation 2,435.343 ms |
| Veto before A and at publisher race | Pre-A committed cancellation verified; competing publisher waits and is rejected; no authorization |
| Post-activation safety | Affected pair revoked, other pair remains; E unchanged; clearing fixture restriction does not reopen old pair |
| Graceful lab restart before A | Actually restarted, recovered in 4,121.461 ms and observed ready before A; activates without worker |
| SIGKILL at actual COMMIT stage | Actually killed/restarted, locally durable unacknowledged marker recovered; retry returns same receipt; recovery 5,365.784 ms |
| Stale generation/fence/lease, idempotence | Rejected stale ownership; discarded acknowledgment retry stable; no duplicate marker |
| Stale time | Early stale/A checks reject; a real COMMIT hold past stale defeats a precommit-only stale check |
| Temporary intervals | Genuine concurrent overlap rejected with 23P01; adjacency allowed; 20:03 cutoff exclusion remains frozen |
| UTC/DST/local scheduling | Summer/winter, spring/autumn give 86,400 UTC seconds; local cutoff/target/stale remain 19:55/20:00/22:00 |
| Clock movement | Explicit SQL model shows a backward-step resurrection hazard; host clock was not modified |
| Browser privileges | Direct access denied; actual Supabase Realtime/Storage/failover remains design-only |

The five blocked investigations are actual local XLogFlush/pre-durability fault
injection, physical standby/failover, real host clock movement, an external
timestamped coordinator prototype, and exact production P/productive fairness.
No supported local-flush hook was established or exercised; SyncRep is explicitly
after local flush. A custom/instrumented build requires separate approval under
the owner's section 7. No hosted/Cloud experiment was run.

### Timing/load measurements and limits

Three separate two-pair call samples each, including Docker safety checks,
process transport, SQL and acknowledgment: staging median **574.350 ms**, arming
median **680.253 ms**, authorization median **537.991 ms**. A separate PostgreSQL
EXPLAIN ANALYZE authorization query took **2.872 ms**. These are different
measurement boundaries; none is an exact WAL-flush or P latency measurement.
The competing publisher case took 4,757.011 ms including fixture/barrier/observer
work; it is not a throughput test. Database size was 8,476,339 bytes. Statistics
recorded after the last recovery reported 108 commits, five rollbacks and 29
inserted rows; these are cumulative counters at that point, not totals for the
entire run. The instantaneous Docker sample was 0.04% CPU and 13.68 MiB / 512 MiB,
not measured peak resource usage or production-scale capacity.

The short lab stale interval is relative (one minute) and activation observations
use six-second frames; restart-before-activation uses a 45-second observation
lead. None is a proposed product delay threshold, a certified production buffer
or proof against arbitrary stalls. Graceful stop is bounded at 30 seconds;
startup/readiness is bounded at 45 seconds. Held test transactions explicitly
override lock wait to 12 seconds and must commit successfully. Ordinary SQL
remains bounded. If a positive restart cannot meet its pre-A condition, the runner
labels that case blocked rather than pretending P=A.

Initial harness attempts found and fixed missing-resource error variants,
restart directory permissions, observation signals placed after a delay,
transport-sensitive separate before-A reads, and a four-second lock timeout that
rolled back a deliberately held veto. A short shutdown interrupted a checkpoint
and caused lengthy real recovery; graceful/readiness bounds were adjusted without
disabling fsync. Docker Compose configuration inspection timed out, so startup
now requires the exact independently reviewed static manifest before invoking
Compose, then verifies actual resource identities. No failed attempt changed the
existing development database, and no failed assertion is counted as a final pass.

### Existing development protection

[preservation.json](../research/atomic-publication-lab/preservation.json) records
the read-only original/final audit. All configuration/container/mount/port/ledger
and protected aggregate fingerprints match. This codec hashes sorted canonical
JSONB rows; hashes need not equal earlier phases' differently serialized row hashes.

| Protected data | Count | Before = after aggregate MD5 |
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

Lab system identifier `7696209154485989395` differs from development identifier
`7694413761370791974`; the lab container ID prefix is `224e14e491b8` and its
separate named volume/network remain labeled/retained. Development commit tracking
is still off; lab tracking is on. The final lab container is **stopped**. No volume
removal, reset, production service, actual assignment/fairness write, Cloud change,
commit, push or Notion action occurred.

### Repository checks

The available non-destructive repository suite and final guard suite were run with
both local database flags set to 0: **236 total, 222 passed, 0 failed,
14 skipped, 0 cancelled**, 42.527 seconds, including all three new guard tests.
These Node test counts are separate from the 25 lab experiment assertions;
counterexamples do not convert blocked production tests into passes.
Ten existing database fixture suites are deliberately
skipped because they insert/update even when rollback-safe, which this phase does
not authorize on the development instance. Four existing D2/automatic-finalizer
tests remain deferred. Matching solver/oracle/scenario, frontend/auth/onboarding/
preferences and worker validation units run without modifying development data.
TypeScript passed. Production build passed with the existing 591.16 kB chunk and
plugin-timing warnings. Final lint passed with only the existing unused
`privateClient` warning at `tests/rpc-security-test.mjs:43`; the temporary new unused
variable warning was fixed. The three CLI/manifest security guard tests pass.

Exactly one owner acceptance command, in PowerShell at the project root:

```powershell
node research/atomic-publication-lab/run.mjs --isolated-d2-lab run
```

Expect separate observations for atomicity, timestamp gaps, conditional activation,
safety, restart/crash/retry, and blocked Cloud/failover/local-flush/production-P work.
Final flags must be `existing_environment_unchanged:true`,
`production_release_enabled:false`, `lab_status:"stopped_volume_retained"`.
The [lab README](../research/atomic-publication-lab/README.md) contains the separate
verified lab-only cleanup command. Full removal is deferred so useful synthetic
evidence remains; all lab workloads stop automatically on normal completion/error.
