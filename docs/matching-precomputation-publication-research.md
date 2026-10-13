# Phase 2.4.1 — Precomputation and atomic publication research

Research completed locally, 2026-10-13. This document records a research prototype,
controlled observations and unresolved proofs. **No production publisher, continuous
service, scheduler or productive fairness write is enabled.** No migration, server
setting or permanent function change was applied.

## 1. Executive summary

**Precomputation: yes, conditionally.** Maintain private full-solve artifacts at
bounded checkpoints, coalesce matching-relevant invalidations, and reuse only when
the complete effective input and solver/policy versions match the authoritative
cutoff input. A reused calculation must still pass fresh database generation,
fencing, safety, relationship and interval checks. This reduces work when inputs
stabilize; it cannot eliminate a full solve after a relevant last-second change.

Measured local full worker latency was 1.63–1.84 seconds, versus 0.38–0.51 seconds
for validated replay. Solver calls alone took 1.65–6.65 ms for the measured graphs.
Much of the observed saving comes from avoiding the child process and TypeScript
loading, not from a costly 26-person Blossom computation. These are development
measurements, not verified production capacity.

**D2: not proven with the inspected primitives.** PostgreSQL transaction atomicity
provides a common visibility transition, but neither an early SQL timestamp nor
the available commit timestamp establishes the same recoverable instant as actual
authorization availability. Source review shows the PostgreSQL commit timestamp
is recorded before synchronous WAL flush and transaction visibility cleanup.
Future activation and additional confirmation transactions require further proof;
fixed timing buffers do not withstand unbounded stalls. Release stays disabled.

Recommend a small shadow-only precomputation follow-up, separately from a publication
proof laboratory. Keep the approved duration and schedule. Any contract change,
restart-required experiment or persistent schema/function change needs explicit
owner approval before implementation.

## 2. Actual repository and database inventory

Local HEAD verified as `7bc67683849f81254a7f6ffaba039259a3b67402`, the stated checkpoint.
Reviewed the five mandatory architecture/implementation documents, Phase 2.1–2.4
migrations, shadow CLI/fixtures, source admission/history, lifecycle authorization,
overlap constraints, solver/compatibility/reference/oracle and session harnesses.
Local database ledger has **12 migrations**, ending with
`20261012234000_matching_worker_interval_validation.sql`.

Verified server: local `supabase_db_dating-app`, PostgreSQL **17.11**, primary
(`pg_is_in_recovery=false`), UTC session timezone, `fsync=on`,
`synchronous_commit=on`, `wal_level=logical`, no synchronous standby names, and
`track_commit_timestamp=off` with a restart-required `postmaster` context.
No Cloud endpoint was contacted or inferred from these settings.

| Existing component | Actual implementation and limits |
| --- | --- |
| Source admission | Exclusive transaction advisory gate `(2101,1)` before protected statement row locks; READ COMMITTED; immutable per-user versions; strict pre-cutoff admission, not request arrival |
| Cutoff snapshot | `matching_prepare_shadow` reconstructs pre-cutoff versions, applies consent/withdrawal, materializes once, and refuses pre-cutoff preparation. It is not a daytime projection API. |
| Worker scope | Owner-registered fresh synthetic identities; 26-person development ceiling; fixture business clock; no real-user roster or production fairness baseline |
| Claim and proposal | 30-second real lease, per-operation increasing fence, at most three attempts; complete payload/evidence digests; proposal receipts and generation checks |
| Revalidation | Whole generation invalidation, never deleting only an invalid selected pair. Explicit next `run` recomputes all surviving cutoff candidates. No automatic work loop. |
| Solver | Unchanged exact BigInt Blossom, lexicographic objectives and 128 hard guard; independent tiny oracle, larger-output feasibility checks |
| Lifecycle | Private two-user conversation; UTC-generated 86,400-second expiration from stored publication; private votes/receipts; transactional Keep/closure; safety revocation |
| Overlap | Historic half-open `tstzrange` participant intervals with GiST exclusion; worker checks the entire hypothetical future interval |
| Release | Only `synthetic_fixture` receipt type exists; prepared matches cannot be activated by the worker. Shadow success explicitly returns release blocked. |
| Fairness | Real snapshot waiting/recent remain NULL and outcomes pending; worker uses a controlled synthetic baseline, not an existing-user zero fallback |

Disagreements and historical wording:

- The original architecture proposed shared gates for some mutations. The actual
  implementation uses the exclusive gate everywhere covered; that is the protocol
  examined here. Introducing shared gates needs another complete lock-order review.
- Phase 2.3 used strict active-at-cutoff exclusion. Phase 2.4 and this task approve
  provisional participation for old intervals ending by 20:00. The Phase 2.4 adapter
  interprets `active_temporary` accordingly; the older frozen snapshot function
  itself still records the stricter exclusion. Do not mistake that adapter for a
  changed historical snapshot.
- Older documents say leases/Connections/history sources do not exist; those are
  phase-specific historical reports, superseded by the later implementation inventory.
- The architecture's five-second release proposal is unimplemented/unapproved.
- Stored `published_at` and generated expiry prove arithmetic, not full access from
  actual release. This distinction remains despite passing lifecycle DST tests.
- The supplied smoke estimate of about 12 ms differs from earlier recorded runs
  around 1–2 ms. This research uses new measurements and separates pipeline and
  solver timing rather than treating either earlier number as a capacity certificate.

## 3. Continuous precomputation options

| Option | Correctness/security | Complexity/resources/freshness | Recovery and final-window effect |
| --- | --- | --- | --- |
| A. Full solve only after cutoff | Simplest authoritative input path; private worker remains unchanged | Lowest new machinery; every round pays export/child/solve cost at cutoff | Existing leases/retries; no daytime benefit, final safety checks still required |
| B. Periodic complete private shadow refresh | Safe only with provisional labels and exact final comparison | Simple batches but unnecessary recomputation when quiet; freshness depends on cadence, which is not selected here | Losing a cache entry costs a full solve, not safety; a digest hit can avoid the final child call |
| C. Event-driven dirty state with coalesced full recomputation | Safe if events are hints and authoritative versions/manifests decide reuse | Moderate coordinator complexity; burst changes collapse into bounded checkpoints; no solve per keystroke | Durable dirty generation/lease needed eventually; missed notification is caught by final manifest check; best fit to existing source history |
| D. Incremental compatibility-edge preparation plus final global solve | Safe if all relevant edge dependencies are invalidated and the final graph is complete | Highest complexity: adjacency, degrees, age/intent/consent/history/relationship changes; overhead may dominate current tiny fixtures | Rebuild on uncertainty; still requires final exact global solve, so gains only graph-construction time |

**Recommendation: C with complete solves, not incremental matching repair.** Start
with explicit shadow checkpoints using the existing input-head and consent/version
facts. Coalesce dirty revisions and keep a bounded cache of complete artifacts.
Do not install a production cadence now; pick rate/latency budgets only after
measuring actual activity. A bounded periodic integrity check can recover missed
dirty notifications, but notifications never establish validity.

Option A remains the fallback whenever no complete reusable artifact exists.
Option B is a reasonable first coordinator simplification, but frequent unconditional
child launches waste most of the measured cost. D is deferred until edge preparation
is a measured bottleneck. For the 26-person graph, rebuilding edges took about
1.62 ms; optimizing it now adds substantial correctness surface for little saving.

## 4. What may be cached, and what remains authoritative

### Before cutoff

Read a consistent **provisional** projection for the intended local round date:
approved adult/completion, active participation, derived age on that date, permanent
preferences, explicit round consent, blocks, prior pairs/Connections, known fairness
history, and old intervals. Prepare the full graph, degrees/scarcity and exact solve
outside the database transaction. Never show provisional pair identities.

The current cutoff table cannot be reused as a mutable daytime table. A later
implementation needs a separately labeled provisional projection/export contract;
the research prototype is an owner-only fixture reader, not that new API.

### At cutoff and release

At 19:55, reconstruct the authoritative strict-pre-cutoff admission set and effective
consents under the existing gate. A pre-cutoff admitted transaction may commit later;
snapshot preparation waits and includes it. New admission at/after cutoff belongs
to a later round. Compare the complete effective DTO against the cached artifact.
If it differs, recompute the entire graph and exact solution, including new degrees.

Immediately before any future release, independently revalidate both-sided safety,
blocks, participation, withdrawals, source versions, prior pairs/Connections, due
old-match resolution, full interval reservations, policy, generation and fence.
This step is mandatory even when the calculation is cached. A cache hit is not a
publication permission, durable receipt or allocation.

### Sufficient reuse condition

Let `I` be the complete effective candidate/edge/weight input, `V` the exact solver,
schema, policy and cache-codec versions, and `F` fresh authoritative admission/safety
evidence. A reusable artifact requires equality of `(I,V)` and valid current `F`.
The exact solver is a deterministic function of these matching inputs: equal inputs
give the same lexicographic optimum. Cryptographic digests identify canonically
serialized inputs; they are not proofs of completeness or permission by themselves.
Counts, version-chain checks, DTO validation, and fresh database checks are retained.

The research key includes local round date/ID, effective ages/categories/ranges/
intent flexibility, exclusion IDs, waiting/recent weights, complete graph and a
source/dependency fingerprint. Generation/fence are **not borrowed** from the cache;
they bind a new authoritative adoption. Preferred-gender/exclusion arrays are
normalized as sets, while pair/vertex order is canonical. Unmatched vertices,
including degree-zero users, remain in the input.

| Change | Required treatment |
| --- | --- |
| New enrollment/Resume before cutoff | Dirty projection and complete admission/graph comparison; possibly new solve |
| Enrollment/Resume after cutoff | Never add to the frozen pool; next round |
| Pause/Block/safety/deletion | Immediate mandatory veto/evidence change; invalidate pending generation; no stale artifact adoption |
| Gender, age-relevant input, preferences or one-round consent | Dirty projection; post-cutoff D5 edits/withdrawals remove the relevant participants rather than expanding today's graph |
| Bio or city wording while completion remains valid | No matching fact change; no new matching version or forced solve |
| Removing a required profile field | Eligibility change, not an irrelevant display edit |
| Prior-round reconciliation, new Connection, pair history | Refresh evidence/weights/exclusions; a new authoritative generation may reuse the calculation only if the complete effective input still matches |
| Private Keep/Let go updates | Do not expose or subscribe to peer choices as a matching signal; due finalization affects graph evidence through the resulting relationship state |
| Day/policy/solver changes | New key; no cross-round or cross-version reuse without explicit input equivalence |

A change at 19:54:59 is handled by its admitted version and the final snapshot, not
by trusting whichever morning proposal finished last. Our fixture's compatibility
edit changed maximum cardinality from two to one; refreshing the full graph and
using that last pre-cutoff artifact matched the cutoff result exactly.

Old expiry at 20:00 permits provisional inclusion, but release must wait for actual
expiry/finalization and check resulting Connections and intervals. Old expiry at
20:03 excludes the user for that round even if release slips to 20:04; no new cutoff
entrant appears. Permanent Connections do not exclude a person globally. Adjacent
half-open intervals are valid; any overlap in the full next 86,400 seconds is not.

For burst activity, record dirty generations, allow bounded concurrent computations,
and discard/fence obsolete adoption attempts. The prototype coalesces 50 dirty
notifications into one checkpoint, but it is an in-memory research mechanism.
Production dirty state must be durable; a process-local cache never replaces the
existing database leases, fencing or authoritative gate.

## 5. D2 semantics and formal problem

Distinguish these instants/events:

| Symbol | Meaning |
| --- | --- |
| `Q` | Private proposal creation; no access or duration starts |
| `W` | Commit record/timestamp creation during PostgreSQL commit processing |
| `D` | Durable commit evidence according to storage/replication guarantees |
| `M` | Committed row versions become eligible for fresh primary snapshots |
| `P` | Common whole-round backend authorization becomes effective |
| `R` | Worker/observer learns the committed outcome or writes a confirmation |
| `O(u)` | A particular user's device first observes the release |
| `N(u)` | Notification delivery; independent and optional |
| `E` | Scheduled conversation expiration, required to be `P + 86,400 seconds` |

The approved contract needs one recoverable `P`, shared by every assignment in the
round, with the scheduled interval `[P,E)` and `E-P=86,400`. Client observations and
notifications may be delayed; they are not separate per-user timer starts. A phone
that first opens at 20:30 cannot be required to observe a 20:00 transition at 20:00.
That observation limitation is distinct from the backend's common authorization
boundary, and does not justify backdating backend access.

Round date/cutoff/target/stale remain Bucharest calendar concepts; `P` and `E` are
UTC instants. Expiry uses an elapsed-hour calculation, not adding one local calendar
day. A Saturday 20:03 release spanning the spring clock change expires Sunday
21:03 local; across the autumn change it expires Sunday 19:03 local. Both are
exactly 86,400 timestamp seconds. On ordinary days the hour remains 20:03. These
consequences follow the approved elapsed contract rather than replacing it with
a local-20:00 rule. Spring overlap can exclude the next round; the interval wins.

The existing admission gate also matters: a committed marker becoming visible does
not itself prove member operations can already pass a still-held gate. A proposed
protocol must specify the authorization boundary, including lock release/admission,
instead of assuming `W=D=M=P=R`.

**Counterexample model:** sample a timestamp `s` in transaction T; choose expiry
`s+86,400`; let T stall until actual authorization `P=s+d`, with `d>0`. The interval
remaining at authorization is `86,400-d`. A second confirmation transaction just
introduces another last write/commit gap. A future `A=s+buffer` also fails if the
last required durable gate becomes available at `P>A`.

This disproves those shortcuts under arbitrary positive/unbounded stalls. It is
not a theorem that every possible storage/authorization system is incapable of a
timestamped atomic event. It does mean the inspected SQL-marker model does not
supply the required primitive, and linearizability alone does not prove the timed
availability contract.

Two additional assumptions must be explicit:

1. Existing safety rules intentionally revoke access after Block/suspension/End.
   If “exactly 86,400 seconds” literally demands uninterrupted access despite those
   events, it conflicts with the already approved immediate safety revocation rule.
   The research preserves safety and the nominal deadline; owner clarification is
   needed before claiming uninterrupted-access semantics.
2. UTC arithmetic gives an exact timestamp difference, not an unconditional physical
   stopwatch guarantee under server clock steps, outages or failover. No deployment
   clock/availability model is currently certified. These are proof assumptions,
   not permission to silently change the product contract.

## 6. Authoritative PostgreSQL/Supabase research

Sources were checked on 2026-10-13; PostgreSQL source is pinned to **REL_17_11**, the
installed major/minor. Platform documentation is current documentation, not evidence
that this project's Cloud settings have been examined.

- READ COMMITTED reads a statement snapshot of committed state; successive statements
  can observe a new commit. This supports atomic transaction visibility but supplies
  no timestamp automatically equal to authorization availability.
  [PostgreSQL 17 isolation](https://www.postgresql.org/docs/17/transaction-iso.html).
- Transaction/statement/current-clock timestamps refer to different sampling
  moments. `clock_timestamp()` remains a sample while the transaction runs, not a
  promise about its eventual commit.
  [PostgreSQL 17 date/time functions](https://www.postgresql.org/docs/17/functions-datetime.html).
- Commit timestamp tracking defaults off and requires server-start configuration.
  The lookup applies only to tracked transactions, and metadata is removed over time
  by vacuum; it is not a permanent application ledger.
  [Replication settings](https://www.postgresql.org/docs/17/runtime-config-replication.html),
  [commit information functions](https://www.postgresql.org/docs/17/functions-info.html).
- Source inspection: `RecordTransactionCommit` obtains/logs the stop timestamp and
  records commit timestamp data before `XLogFlush` in the synchronous path.
  `CommitTransaction` subsequently calls `ProcArrayEndTransaction` before releasing
  locks. **Inference:** this recorded timestamp is not an atomic wall-clock
  measurement of first fresh-snapshot visibility or gate availability.
  [PostgreSQL 17.11 xact.c](https://github.com/postgres/postgres/blob/REL_17_11/src/backend/access/transam/xact.c).
- XIDs identify transactions; ordinary xid is 32-bit with wraparound, while xid8
  includes the epoch. Transaction IDs are not publication times or a replacement
  for unique round/receipt identities.
  [Transaction identifiers](https://www.postgresql.org/docs/17/transaction-id.html).
- Logical replication commit messages carry commit/end LSNs and a commit timestamp.
  That is useful event/ordering evidence; consuming it later does not create an
  independent timestamp for earlier member authorization.
  [Logical protocol](https://www.postgresql.org/docs/17/protocol-logicalrep-message-formats.html).
- Logical decoding can replay changes after recovery, so consumers need deduplication
  and durable acknowledgment/retention handling. No replication slot, publication or
  CDC service was created for this research.
  [Logical decoding concepts](https://www.postgresql.org/docs/17/logicaldecoding-explanation.html).
- Synchronous commit waits for WAL durability before success; asynchronous commit
  may lose recently acknowledged work after a crash. Disabling it to reduce the gap
  would not prove recoverable release authority.
  [Asynchronous commit](https://www.postgresql.org/docs/17/wal-async-commit.html).
- Supabase currently lists `track_commit_timestamp` as a CLI-configurable parameter
  requiring restart. Its documented configurability must not be confused with a
  correct timestamp/visibility protocol or a verified configuration for this project.
  No Cloud/config CLI operation was executed.
  [Supabase Postgres configuration](https://supabase.com/docs/guides/database/custom-postgres-config).
- Supabase read replicas are asynchronous; GET load-balancing can return lagging
  state. Future authorization and immediate Block enforcement need fresh primary
  access or a separately proven consistency boundary, not merely WAL receipt.
  [Supabase read replicas](https://supabase.com/docs/guides/platform/read-replicas).
- Timestamp storage has microsecond resolution. The PostgreSQL 17.11 clock source
  uses operating-system wall time; precision is not monotonicity or accuracy.
  [Date/time types](https://www.postgresql.org/docs/17/datatype-datetime.html),
  [timestamp.c](https://github.com/postgres/postgres/blob/REL_17_11/src/backend/utils/adt/timestamp.c).

WAL/LSN progress can help establish durable ordering and recovery position. A generic
current WAL position is not necessarily a particular round's commit record, and an
LSN is not an elapsed-time measurement. A transactional outbox can make notification
intent durable with assignments; it neither changes `P` nor requires notification
delivery for fairness. Replica replay/first observation timestamps vary by reader.

## 7. Candidate D2 protocols and state machines

### A. Commit-aware publication

Conceptual states: `prepared → transaction_staged → committed_evidence → authorized
→ expired`, with `aborted` if staging fails. All pairs and the receipt would belong
to one transaction, guarded by round/generation/fence, pair uniqueness and interval
constraints. A retry would inspect that same receipt.

Proposed linearization: the atomic transition to committed/authorized state. The
missing part is a recoverable clock label equal to its actual authorization boundary.
Using `pg_xact_commit_timestamp`, WAL commit time or a post-commit copy is insufficient
without addressing the earlier source-level sampling and later gate/visibility gap.
Copying transaction metadata into a durable application row also must not introduce
a new confirmation gate that delays access past the selected timestamp.

Strengths: whole-row atomicity, durable uniqueness and transaction recovery are good
foundations. Weaknesses: current setting off; metadata retention; primary/replica and
restart semantics; exact timestamp boundary not proved. Result: **retain privately;
do not enable this protocol**. Enabling tracking alone is not the next solution.

### B. Confirmed staging and future activation

States: `prepared → staged_committed → confirmed_private → armed(A) → active → expired`,
or `cancelled/recompute` on a veto or failed preactivation proof. Proposed linearization
is future instant `A`, provided complete durable authorization was already established
before `A` and all mandatory preactivation changes were serialized correctly.

If the arming/confirmation commit finishes after `A`, revealing then backdates access.
If access waits for another confirmation, that last transaction repeats the gap.
If checks are not repeated, a Block/Pause/preference change can invalidate the whole
proposal between arming and activation. Holding a gate across a long future interval
would block user safety mutations, not prove their required timely effect. A fixed
buffer cannot guarantee the commit completes before `A` under unbounded stalls.

A valid variant needs a durable, independently verifiable “armed before A” condition
and safe activation-time veto/ordering, plus cancellation of the entire unreleased
reservation set when it fails. This condition is not supplied by the current worker.
Result: **not proved; no scheduled activation prototype is left running**.

### C. Serialized database authorization state machine

States: `private_ready → activation_transaction → active(P,E) → expired/revoked`.
All requests would use one primary-side predicate with a common marker, safety checks
and `[P,E)`. Proposed linearization is the state transition that makes that predicate
effective for all participants.

If `P` is sampled inside the activation transaction, other participants cannot use
the new state until it commits and the gate permits admission. If `P` is sampled by
the first request and persisted, it introduces the same storage boundary for peers
and recovery. If the first request alone gets early permission, that is not a proven
whole-round boundary. Reads that separately establish each user's clock also violate
the common-round requirement. Serialization is necessary for safety but does not
magically combine a clock read with durable publication.

A specialized primitive with a proven atomic timestamped authorization event might
support a stronger design, but it is not present or experimentally certified here.
Result: **use centralized authorization, but do not claim it solves D2**.

### D. Contract alternatives — document only

Possible owner-approved changes could define publication at durable logical admission
despite delayed usability, accept a bounded shortening with a certified bound, promise
at least 24 hours after confirmed readiness, or replace a precise physical interval
with a server-clock interval under stated operational assumptions. Each changes an
assumption; none is implemented or recommended as an implicit workaround. Notifications
and phone observations remain outside the timer regardless.

Recommendation for the approved contract: keep release disabled and assess the exact
database/authorization event needed, including clocks, safety and failure boundaries.
A disposable commit-stage fault-injection lab would test the negative result without
restarting the existing development database. Creating/configuring that lab requires
separate approval. We did not enable commit tracking or alter commit settings here.

## 8. Comparative crash/retry/Block matrix

This is design analysis for A/B/C, not twenty passing publisher experiments. All
current research rows remain private; no real pair becomes visible, no real interval
starts and no fairness write occurs. `M` denotes committed primary visibility,
`A` a proposed future activation, and `P` the required common authorization point.
Every design still needs proof that its durable timestamp denotes `P`.

| Failure/event | A: commit-aware | B: future activation | C: serialized state | Recovery / visibility / fairness |
| --- | --- | --- | --- | --- |
| 1. Worker dies before publication | No release transaction | Private staged data only | No activation transition | Lease expires; retry current generation; hidden, no fairness |
| 2. Worker dies during publication | Transaction aborts or outcome uncertain | Arming may abort or be uncertain | Activation may abort or be uncertain | Inspect durable receipt after reconnect; never infer success from process exit |
| 3. Rollback | No committed batch | No new armed state | No new active state | Whole transaction absent; release-pending reservations need safe whole-set retry/cancellation |
| 4. Commit/ack lost | Receipt may be committed at M | Armed record may exist | Active marker may exist | Unique receipt lookup handles duplicates; clock/authorization proof still required before claiming `[P,P+86400)` |
| 5. Commit held two minutes | Earlier stamp can precede M/P | Commit can miss A | Sampled P can precede peer admission | Counterexample: shortened availability; hide rather than backdate |
| 6. Commit crosses 22:00 | A precommit stale check is insufficient | A must not activate stale work | Late effective transition must be rejected | A late-visible release needs a proven pre-boundary authorization event or cancellation; no assumed fairness |
| 7. Two publishers | Gate + unique round receipt + current fence | Same controls on arming | Same controls on activation | One whole batch/outcome; actual publishers are unimplemented; private stager retry is tested |
| 8. Expired worker lease | Reject stale fence before accepting output | Same | Same | No new state from old worker; new owner must revalidate |
| 9. Block commits immediately before P | Re-read under release gate; invalidate | Dirty armed set; revalidate before A | Safety predicate vetoes activation | Whole graph recomputation, never simply remove its selected pair |
| 10. Block races release transaction | Gate orders transactions | Must define order relative to A, not only earlier staging | Gate orders state transitions | If Block wins, no release; if proven release wins, Block immediately revokes access, no replacement |
| 11. Restriction/deletion during release | Same gate/current safety | Cancel armed set on veto | Revocation state takes priority | Missing safety fails closed; retained relationship FKs still constrain physical erasure |
| 12. Preference edit after cutoff | Invalidate generation | Cancel/recompute armed proposal | Reject obsolete activation input | D5 withdrawal; no late expanded admission; next solve uses entire surviving graph |
| 13. Old chat active at 20:00 | Interval conflict prevents assignment | Must not arm overlapping intervals | Access predicate alone cannot reserve capacity | Late 20:03 conversation excludes that user for the round; no blind future finalization |
| 14. Old chat expires exactly 20:00 | Finalize at actual deadline, then validate | Same before activation | Same before transition | Provisional at cutoff; adjacent intervals allowed; no clock prediction |
| 15. Old mutual Keep creates Connection | Fresh graph/exclusion evidence | Invalidate affected armed generation | Same state/evidence check | Person remains eligible, that pair excluded; full revalidation required |
| 16. Database restarts during confirmation | WAL may recover batch, not a certified P label | Need durable arming/proof and safe missed-A handling | Need recoverable shared state/timestamp | Existing DB was not restarted; failover/recovery timing remains untested |
| 17. Request during partial preparation | Must require whole-round confirmation | Remains private until proved armed/active | Predicate must refuse private states | No individual pair leaks; private proposal manifest atomicity is observed locally |
| 18. Replica lag | Different M on replica | Replica can miss A or stale veto | Stale safety/read state unsafe | Primary authorization required; cannot extend/backdate per-replica windows |
| 19. Release committed, worker never returns | Backend reads must not need worker resume | Autonomous A only if arming proof valid | Shared state must survive worker death | Receipt-based recovery necessary; unresolved clock boundary cannot be fixed by an absent worker |
| 20. Duplicate retry | Same round/receipt/assignments | Same arming identity | Same active identity | No duplicate assignment or second fairness application; proposal retry is proved, release reconciliation is deferred |

For any serious future protocol, all pairs must be released by the same predicate
and transaction/activation event. Its expiry arithmetic must use one `P`. Per-phone
receipt, per-pair worker loops, retry timestamps and notification timing are not
valid substitutes. A protocol that cannot name its recoverable `P` cannot safely
authorize productive fairness reconciliation.

## 9. Controlled experimental methodology and results

New files are isolated research code; production CLI and migrations are untouched:

- `scripts/research/matching-precomputation.mjs`: complete input key, finite in-memory
  research cache, dirty coalescing and revalidation; no database writes or timer loop.
- `scripts/research/matching-publication-experiments.mjs`: explicit local fixture
  runner, separate psql sessions, assertions and optional bounded measurements.
- Two research test files under `tests/`.
- `docs/matching-precomputation-research-results.json`: sanitized observed evidence.

The runner uses the existing pinned local Docker transport and fixture registry.
It verifies preservation before/after, creates only random new synthetic identities,
and removes exact registered fixtures in `finally`. The unfrozen fixture follows
the existing signup/legal/safety/opt-in/version path, then invokes the existing
cutoff preparation once at the controlled cutoff. Temporary clock definitions are
restored within their transaction; no permanent helper is installed. Existing
fixture snapshot cleanup takes its table lock and restores the frozen trigger
before commit. No setting, slot, storage object or real release is created.

| Experiment | Observed outcome | Scope of proof |
| --- | --- | --- |
| Unchanged matching manifest | Cached result reused; exact result preserved | Calculation reuse, not release permission |
| Bio/city-only update | Matching head versions unchanged; no new solve | Required completion remained valid |
| 19:54:59 preference edit | Old two-pair artifact replaced by exact one-pair solve; matched cutoff DTO and was accepted by existing private proposal store | Actual cutoff reconstruction and oracle on four fixtures |
| New user/weight/consent/exclusion/calendar/solver change | Old reuse rejected in research tests | Complete-key behavior; no late database admission API added |
| Fifty invalidation notices | Coalesced explicit checkpoint; stale in-flight artifact refused | Research in-memory model, not durable daemon |
| Delayed staging transaction | Observer saw zero pairs before commit, two afterward; stored time preceded observation by 2,204.209 ms | Independent sessions; staging atomicity, not actual release |
| Backend killed before commit | Proposal absent after exact research backend termination | Transaction rollback; no Docker restart |
| Backend killed after commit / ack discarded | One proposal; identical retry receipt | Committed proposal recovery, not hardware/failover durability |
| Two private stagers | One proposal committed | Duplicate staging retries, not two production publishers |
| Block before waiting store | Store rejected 40001; generation required recompute | Independent sessions; stale proposal cannot be adopted |
| Additional confirmation marker | Marker preceded postcommit observation by 2,220.771 ms | Repeats last-write/commit gap; no confirmation endpoint created |
| Future marker 0.5 seconds ahead | Transaction visibility missed it by 1,682.454 ms | Fixed buffer counterexample; not an activation implementation |

Hypothetical remaining durations from those marker observations were 86,397.796,
86,397.779 and 86,398.318 seconds respectively, rather than 86,400. Observation
includes query scheduling/transport, so these values are **not exact measurements
of M or P**. The before-commit hold proves a lower-bound gap; source review supplies
the separate commit-stage ordering argument. A two-minute stall is the same
arithmetic counterexample with `d=120`, not a two-minute IO experiment we ran.

Important limitations: `pg_sleep(2)` held transactions before COMMIT; it did not
inject a stall inside `XLogFlush`. We terminated only captured research backend
PIDs, not the PostgreSQL server. Lost acknowledgment was deliberately discarded at
the application boundary, not implemented with a network proxy. Native commit-time
tracking, actual database restart/failover, replica lag and real publication were
not executed. They are explicitly blocked/deferred, not passing simulations.

## 10. Performance and capacity evidence

Measured using the unchanged bounded child (10-second limit; 128 MiB V8 old-space;
64 KiB output), with complete synthetic dense graphs. Full pipeline excludes fixture
creation/cleanup but includes claim/export, child load/solve/oracle, store, diagnostics
and revalidation. Replay is the actual existing worker's proposal-exists/revalidation
path, which still performs database checks. Reuse/graph figures are medians of three
warm calls; full runs are one sample per size. Solver/RSS figures are a separate
research calculation on the same input, not an aggregate capacity benchmark.

| Candidates/edges/pairs | Full pipeline ms | Validated replay ms | Graph rebuild ms | Cached artifact ms | Solver ms | RSS bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 4 / 6 / 2 | 1,634.21 | 375.05 | 0.133 | 0.261 | 1.653 | 103,501,824 |
| 10 / 45 / 5 | 1,841.67 | 513.12 | 0.459 | 0.309 | 2.345 | 103,518,208 |
| 26 / 325 / 13 | 1,737.76 | 466.28 | 1.623 | 1.003 | 6.653 | 105,517,056 |

Replay reduced observed pipeline latency approximately 72–77%. This demonstrates
potential reuse benefit, not an implemented continuously precomputed production
worker. Graph and artifact times exclude export, source validation and transaction
work. Fifty dirty notices on unchanged input added about 0.13–0.23 ms at the research
checkpoint, with no additional solve; this does not model high-write production IO.

Small 4/10 graphs passed the independent oracle. The 26 graph did not run that tiny
oracle; existing audit/solver tests and feasibility checks remain separate evidence.
No population beyond 26 was benchmarked, no guard was raised, no candidate prefix
was taken, and no pool was split. Dense graphs alone are not representative of all
scarce/heterogeneous/high-churn workloads. Larger capacity validation is separate
approved work. V8 old-space does not cap total RSS/CPU at the OS level; process
isolation and hosted runtime/resource behavior remain deployment prerequisites.

## 11. Security, data preservation and test evidence

No research module is imported into React or existing production worker entry
points. Pair identities/preferences are present only in private fixtures and
process memory; output/artifact logs contain counts, timings, outcomes and aggregate
hashes. No names, birthdays, emails, votes, keys or pairing lists are recorded.
The existing private schema, RLS, grants, member access gates and release-disabled
checks remain installed. No Realtime/Storage/notification route was added.

Baseline and full research run fingerprints matched:

| Protected data | Count | Before = after sorted-row MD5 |
| --- | ---: | --- |
| Auth users | 6 | `47ca18c7f3a2486fc3c0b49543019e4a` |
| Profiles | 6 | `cecba200c3f6ff475a985c6c87e7cb9f` |
| Preferences | 2 | `22306a2875eb1a6d41ecf0e9d5b7e8eb` |
| Legal documents | 2 | `7e46d39046c547bf5a9353c59495b13f` |
| Legal acceptances | 6 | `cb4aa9bb4fa2d5484602eabda30964db` |
| Safety state | 1 | `71cc1399e0f3c435cd8563248ada9e15` |
| Participation | 0 | `d41d8cd98f00b204e9800998ecf8427e` |

Ledger stayed at 12 migrations with hash `3d9bfd1d8a866aebd5c51411690ce568`;
47 private function definitions retained hash `5ebf6b3560c5ba41a9ce66ca0fa4ca2e`.
Research fixtures returned to zero; frozen-snapshot trigger remained enabled.
Full-row Auth hash can change from independent background refresh; the runner also
checks an aggregate identity hash excluding only updated/sign-in timestamps and
reports full-hash equality separately rather than overwriting session fields.
After the full regression suite and the exact manual command, rounds, scopes,
worker inputs/proposals, operations/events, daily matches and release receipts were
all confirmed zero; six original history versions remained. Commit tracking stayed
off, synchronous commit/fsync stayed on, and the manual command again reported all
preservation hashes equal. No matching/publishing process was left running.

Final regression: **264 tests total: 260 passed, 0 failed, 4 skipped, 0 cancelled**,
about 172 seconds. This includes the four new research-cache tests and one database
research wrapper whose eight experiment assertions are not counted as eight separate
Node tests. The existing four skipped publisher/reconciliation/automatic-finalizer
tests remain explicit blockers; research observations do not convert them into
production passes. Existing Phase 2.1–2.4 source/lifecycle/session/solver and frontend
regressions passed with both local DB flags enabled.

`npx tsc -b --pretty false` passed. Lint exited 0 with the existing unused
`privateClient` warning in `tests/rpc-security-test.mjs:43`, with no new warnings.
Production build passed and emitted the existing 591.16 kB bundle warning plus
plugin-timing information. Research files are outside the React entry graph.
No dependencies were added. The research clock-cast error encountered during the
first run was corrected; that failed transaction and its generated fixture were
cleaned up, and subsequent full experiments/tests passed.

Developer regression command:

```powershell
$env:RUN_LOCAL_MATCHING_DB_TESTS='1'
$env:RUN_LOCAL_PREFERENCES_DB_TESTS='1'
node --test --test-concurrency=1 tests/*.test.mjs
```

## 12. Fairness and later integration

Provisional artifacts never reset waiting, add pair history, count an assignment or
complete an eligible-unmatched round. A failed/cancelled round freezes waiting;
notifications cannot turn preparation into successful delivery. The existing
synthetic zero baseline is not extended to legacy users with unavailable history.

Once a release authority is proved, the dependency order is:

1. Persist the whole-round receipt with the certified common boundary and complete
   final generation/manifest, including zero-pair valid outcomes.
2. Bind immutable delivered assignment/member intervals and original Bucharest
   round date to that receipt; preserve one-user/round and overlap constraints.
3. Update minimum pair history only from those delivered assignments, not artifacts.
4. Finalize participant outcomes distinctly as published, eligible-unmatched,
   ineligible, withdrawn or failed/cancelled.
5. Reconcile waiting reset/increment/freeze and prior `[D-7,D)` burden exactly once
   using unique receipt/user/round application keys in one coherent transaction.
6. Prevent later-round projection from consuming incomplete earlier history; retries
   must replay receipt-based reconciliation rather than reapply counters.

Those are future implementation obligations, not writes performed here. Keep/Let go
outcomes do not retroactively remove an assignment. Late publication retains its
original round date. Second Chance remains excluded from this phase.

## 13. Recommended next small step and owner decisions

Recommend **Phase 2.4.2: bounded shadow precomputation/adoption**: introduce an
explicit private provisional export and durable dirty/version contract, initially
operator-driven, with complete-input caching and authoritative cutoff adoption.
Reuse existing fences and final revalidation; keep all publication entry points
disabled. Test missed notifications, source churn, cache corruption, stale code/
policy and cutoff concurrency. That phase requires approval for its additive schema/
RPC changes; no such migration is supplied or applied here.

Treat D2 as a separate proof prerequisite. Before an isolated commit-stage lab,
request approval for its disposable PostgreSQL instance/configuration and precise
fault-injection plan; do not restart or reconfigure this account-bearing instance.
Hosted settings, failover, primary routing and resource availability require separate
verification without Cloud modifications. The current source evidence means commit
tracking alone should not be promoted as the proposed publisher implementation.

| Owner decision | Recommendation / implementation impact |
| --- | --- |
| Approve bounded shadow precomputation follow-up? | Yes, as a separate phase; no schedule or live publication implied |
| Is exact duration a scheduled window subject to approved safety revocation? | Clarify explicitly; preserve immediate Block/safety closure meanwhile. Literal uninterrupted access conflicts with existing rules. |
| What clock/availability assumptions define “elapsed” in production? | Specify accuracy, backward/forward steps, outage/failover and durability boundary; do not pretend UTC storage certifies physical uptime. |
| Approve a disposable commit-stage/configuration lab? | Separate approval needed; this research did not change settings or start another service |
| Relax D2? | No silent change. Only owner-approved alternatives may alter duration/publication semantics. |

No owner decision is needed to preserve the already approved matching objectives,
cutoff, stale boundary, explicit enrollment, privacy or Second Chance exclusion.

## 14. Exactly one manual owner acceptance test

With local Docker/Supabase already running, open PowerShell in this repository and
run this **single** command:

```powershell
node scripts/research/matching-publication-experiments.mjs --synthetic-research --quick
```

Expect eight aggregate experiment outcomes, `release_enabled:false`, matching
preservation hashes, zero fixture residue, and an explicit list of blocked runtime
experiments. The timeline shows initial two pairs, final one pair, irrelevant-edit
reuse and exact cutoff reuse. The runner also exercises staging atomicity, research
backend termination before/after commit, duplicate staging, Block, confirmation
and missed future-marker timing. It cleans every registered fixture in `finally`.
These outcomes are research acceptance, not permission to publish.
This exact command was executed successfully after the full test suite and reported
all eight expected observations, release disabled and equal preservation hashes.

If the entire terminal is forcibly closed, first inspect the registered synthetic
scope locally as owner and use the existing exact-round fixture cleanup command;
never delete by email/domain or choose an existing account. Run one research process
at a time; the runner refuses an already occupied shadow scope so preservation
checks and intentional backend termination do not intersect another experiment.

Stop after Phase 2.4.1. No production publisher, Cloud change, commit/push, Notion
update or Phase 2.5 work is authorized or performed.
