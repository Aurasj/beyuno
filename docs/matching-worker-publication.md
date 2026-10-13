# Phase 2.4 — Controlled shadow worker; production release blocked

Local implementation, 2026-10-12. **This is not live matching or a production-ready
publisher.** It connects synthetic, versioned database snapshots to the unchanged
Blossom solver, stores private fenced proposals, and revalidates whole generations.
No release endpoint, scheduled task, real-user enrollment/publication, message
system, Cloud deployment, or productive fairness reconciliation is enabled.

## Inventory and compatibility with preceding phases

Reviewed the architecture, foundation, eligibility and lifecycle documents; local
migrations and their privileges/triggers/RLS; solver compatibility, graph, Blossom,
reference and oracle boundaries; existing SQL fixtures and real-session harnesses.
The pre-change local ledger contained versions through `20261012220000`.

Added additive local migrations, each recorded transactionally in the local ledger:

1. `20261012230000_matching_shadow_worker.sql`: private scopes, immutable-generation
   input records, proposals, leases, export, store, inspect and revalidation functions.
2. `20261012231000_matching_worker_local_role.sql`: explicit permission for local
   `postgres` to assume the NOLOGIN worker role. Supabase's postgres is not a superuser.
3. `20261012232000_matching_worker_diagnostics.sql`: fenced aggregate attempt diagnostics.
4. `20261012233000_matching_worker_canonical_pairs.sql`: explicit SQL canonical endpoint check.
5. `20261012234000_matching_worker_interval_validation.sql`: full hypothetical 24-hour overlap check.

Worker files:

- `scripts/matching-worker.mjs`: explicit one-round CLI and orchestration.
- `scripts/matching-worker-local-db.mjs`: local Docker transport and SQL literal encoding.
- `scripts/matching-worker-core.mjs`: complete manifest/result validation and bounded child execution.
- `scripts/matching-worker-solver.mjs`: unchanged solver/compatibility adapter and tiny independent oracle.
- `scripts/matching-worker-fixtures.mjs`: owner-only new synthetic account setup and exact-scope cleanup.
- `tests/matching-worker.test.mjs`, `tests/matching-worker-db.test.mjs`,
  `tests/fixtures/matching-worker-slow-child.mjs`: validation, fault injection and genuine session races.

No existing solver, frontend, environment file, signup, onboarding or preference
implementation is edited. Original migrations remain intact; follow-up corrections
are additive migrations. The main architecture receives only a status clarification.

**Timing policy change:** the latest Phase 2.4 instruction supersedes Phase 2.3's
strict active-at-cutoff exclusion. The worker interprets an otherwise eligible
`active_temporary` snapshot exclusion as provisional only when that interval ends
by the intended 20:00 publication. It never revives another exclusion, withdrawal,
late enrollment or changed input. Old Phase 2.3 snapshot rows remain immutable;
the versioned `phase-2.4-shadow` adapter supplies this interpretation. A previous
20:03 expiry excludes the user for that round even if this round later slips.

## Private database boundary

| Entity | Keys, contents, invariants and access |
| --- | --- |
| `matching_shadow_scopes` | Round PK/FK RESTRICT; explicit generated fixture UUID roster; fixture creation boundary; simulated clock; synthetic zero-history baseline; capacity 1..26. Owner-created only. Existing accounts predate the fixture boundary and are rejected. No worker write grant. |
| `matching_shadow_inputs` | PK `(round_id,generation)`; FK to scope RESTRICT; exact JSON payload; SHA-256 manifest and authoritative evidence digest; creation time. Once inserted, supported worker operations never update it. No direct worker/client access. |
| `matching_shadow_proposals` | PK `(round_id,generation)`; input FK and operation FK RESTRICT; fence, request UUID, canonical result digest, solver version, feasibility status, creation/invalidation times. UNIQUE `(operation_id,request_id)`. Only store RPC inserts; revalidation can mark obsolete. Never a user-visible match. |

All three tables have RLS enabled, no browser policies, and no direct grants to
PUBLIC, anon, authenticated, service_role or the worker. Writes take the existing
BEFORE STATEMENT gate. FKs introduce no account-erasure cascade or retention window.
Owner-only fixture cleanup is distinct from any future real-account erasure policy.

Existing `matching_operations` supplies unique `(round,stage,generation)`, owner,
lease deadline, fencing token, attempts and states. `matching_events` supplies
allowlisted stages/categories, aggregate counts and durations. The user-facing
`operation_receipts` schema is intentionally not repurposed: it is Auth-user-scoped
and constrained to participation actions. Proposal uniqueness, request UUID and
request/result digest form the worker's durable result receipt.

Role `matching_shadow_worker` is NOLOGIN/NOINHERIT, has private-schema USAGE and
EXECUTE only on `worker_claim`, `worker_store`, `worker_revalidate`, `worker_inspect`
and `worker_record_attempt`. It has no Auth/profile/preference/table privileges,
no safety-management authority, and no lifecycle finalization or release grant.
The local database owner can explicitly SET ROLE; browser and service roles cannot.
Private helpers are not directly executable by those roles. Security-definer
functions use empty search paths and qualified application objects. Authorization
uses the actual SQL role, not a caller's JWT claim or arbitrary user ID.

The CLI rejects Docker endpoint/context environment overrides and rejects TCP/SSH
contexts. It verifies a local Unix/named-pipe endpoint and the container's Supabase
project label, then **pins that endpoint** for subsequent commands. Database and
container names are fixed; there is no connection URL/Cloud argument. Local owner
bootstrap is not a production credential model. No privileged key is loaded from
an environment file or imported into React.

## Execution protocol

The operator selects one explicitly registered synthetic round; there is no due
round scan, cron or unattended loop.

1. **Fixture/snapshot:** owner creates random new adult accounts through existing
   signup/legal/safety triggers, completes only those fixtures and explicitly starts
   their participation. It prepares the existing Phase 2.2 cutoff snapshot. That
   preparation may capture existing population rows privately, but export is limited
   to the explicit synthetic roster and existing accounts are never enrolled/edited.
2. **Claim:** worker guard, READ COMMITTED/global gate, round lock, exact input
   validation, operation row lock. Exactly one unexpired lease owner wins. Lease is
   30 real wall-clock seconds, fixed server-side; each successful reclaim increments
   the fence. At most three attempts per generation. No client-selected lease length.
3. **Export:** build one complete JSON document, sorted by canonical UUID, with
   roster count, eligible count, capacity, schema/policy, original local round date,
   approved candidate fields and canonical graph edges. Hash the exact PostgreSQL
   JSON text. Return its text and digest in the claim receipt; do not paginate through
   PostgREST or rely on an API row limit. Limit decoded input to 1 MB.
4. **Compute:** commit claim, release all database locks, then launch the bounded
   child. There is no transaction or advisory gate held while solving.
5. **Validate:** parent verifies output completeness, edges, canonical/disjoint pairs
   and objective totals. Child cross-checks SQL's compatibility edges against the
   unchanged TypeScript compatibility builder. Tiny graphs use the independent oracle.
6. **Store:** short gated transaction checks current generation, active lease owner,
   fence and real lease deadline; rebuilds current payload/evidence; validates pairs
   and objective sums independently in SQL; inserts proposal and succeeds operation.
7. **Revalidate:** recompute the entire applicable graph and evidence under the gate.
   Any change invalidates the proposal/operation, advances generation and returns
   `recompute`. The next explicit `run` solves the entire surviving pool. No pair
   deletion, greedy repair or late entrant admission occurs.
8. **Stop:** stable proposals return `shadow_valid_release_blocked`. Due older open
   conversations instead return `older_finalization_required`. Neither result is
   permission to publish. No assignment, release receipt, pair-history update, round
   completion or real fairness effect is produced.

The claim replay result `proposal_exists` causes revalidation, not another solve.
An exact committed store retry returns the original digest; conflicting request,
fence or generation is rejected. A worker whose lease expired cannot commit a new
result. Replayed acknowledgments do not certify that the graph is still current;
revalidation remains mandatory before any future consumer.

No heartbeat is necessary for the present 10-second child budget and 30-second
lease; longer computation is a failure, not a reason to extend the lease implicitly.
Real clocks govern leases. Only owner-created synthetic scopes carry a simulated
business instant. Authenticated callers and the worker cannot edit it or replace
the lifecycle clock. Fixture clock function replacements exist only inside setup
transactions and are restored before commit; failed setup rolls back them too.

## Candidate and solver contract

The database checks roster uniqueness, provenance, complete snapshot row count,
history heads/version counts, current-facts equality and exact cutoff version.
It rejects missing/inconsistent history and unknown policy/snapshot states. It
uses frozen effective ages/preferences/round consent, removes withdrawn or changed
inputs, checks current participation, Auth/safety, consent revisions, bidirectional
blocks, historical pairs/Connections and temporary reservations.

Exported fields are opaque UUID, derived age, gender category, effective inclusive
age range, preferred categories, intention/explicit flexibility, exclusion UUIDs,
and proven synthetic fairness weights. No names, birthdays, email, city, bio,
photos, votes, vote metadata or legal records leave this boundary. The adapter's
required `SyntheticUser.name` is the constant `Synthetic`, never a profile value.
No individual data is emitted by the CLI or operational events.

The capacity envelope is **26 synthetic candidates**, bounded additionally by the
unchanged 128 solver guard. This is a conservative development ceiling based on
the existing small-fixture scale, not an approved/verified launch population.
27 fails the whole export; no prefix truncation or arbitrary pool partitioning.

The child runs the existing BigInt Blossom implementation. No objective is changed:
pair count, waiting coverage, lower recent burden, scarcity, then canonical IDs.
SQL and Node verify edge membership, disjointness, canonical endpoints, counts and
objective sums (scarcity uses degree in the full current graph). The returned
candidate-ID list must exactly equal the full exported list, including unmatched
and degree-zero candidates. Nonzero exit, malformed/truncated output, excessive
output, timeout or mismatch fails safely; no fallback algorithm exists.

For <=12 candidates, the independent edge-enumeration oracle checks all objectives
and canonical optimal pairs. For larger graphs, feasibility checks are **not a
new proof of global optimality**; confidence also relies on the existing audited
solver/regressions. SQL stores `feasible_shadow`, not a universal optimality claim.

Child limits: 10 seconds wall time, 128 MiB V8 old-space, 64 KiB output. Database
calls use 5-second lock/15-second statement limits. V8 old-space is not a total
RSS or OS CPU quota; no Windows Job Object/cgroup isolation is implemented. A
production worker needs that separate resource/security review. The four-person
smoke run measured about 1.68 ms solver time and 103,256,064 bytes process RSS;
that excludes TypeScript loading/SQL and is not throughput/capacity evidence.

## Revalidation, time and synchronization

All supported source mutation paths already use the exclusive transaction gate
`(2101,1)`: Auth/profile/preferences/participation/safety/blocks/consents/lifecycle
and the new worker tables. Worker order is gate → round → operation/input/proposal.
It does not take conversation locks or invoke automatic finalization. Phase 2.3
finalization and source triggers use the same exclusive gate, so changes cannot
commit through a concurrent validation transaction. Do not switch to shared gates
without auditing the full earlier trigger protocol and lock ordering.

Evidence digests cover roster input-head revisions, round consent versions,
temporary assignments and Connections, in addition to the graph/payload digest.
Thus even a lifecycle change that happens not to alter selected edges conservatively
requires a new generation. Frozen withdrawals remain withdrawn. Invalidation is
checked at store/revalidate boundaries; a stored proposal is not a continuously
valid authorization, and its invalidation timestamp may lag the source change.

Cutoff/target/stale use generated IANA `Europe/Bucharest` instants, never fixed
offsets. No new cutoff member is added during generation recomputation. The worker
checks the **entire hypothetical half-open 86,400-second interval** beginning at
the later of target/simulated validation time, including reservations starting
later in that interval. Adjacency at expiry is allowed. The underlying Phase 2.3
GiST exclusion remains the final assignment constraint, but this worker creates no
reservations. After 22:00 the scope cannot be claimed/stored; exactly 22:00 follows
the existing inclusive stale boundary.

An old match ending at 20:00 allows provisional cutoff inclusion but revalidation
requires its due resolution. The worker never finalizes using the synthetic clock;
the real privileged lifecycle finalizer must satisfy its actual deadline. Tests
use owner-only controlled clocks to demonstrate that resulting mutual Keep changes
evidence and invalidates the generation. An old 20:03 match remains excluded from
the round even if validation later occurs at 20:04. Permanent Connections do not
globally exclude users, only the already-connected pair.

## D2 state machine and unresolved proof

Implemented states:

```text
scoped cutoff snapshot → leased computation → private proposal
                             ↓ crash                 ↓ input change
                         lease expires        invalidated generation
                             ↓                      ↓
                         new fence             whole-graph solve
                                                     ↓
                           shadow_valid_release_blocked / older_finalization_required
```

There is deliberately **no arrow from these states to user-visible release**.
Phase 2.3 only accepts `synthetic_fixture` receipts; prepared matches cannot be
activated by this worker. There is no production endpoint to create an individual
pair or to claim a whole-round release guarantee.

Concrete counterexample: choose `published_at=20:00`, derive next-day 20:00 expiry,
then stall the transaction until 20:02. The row is invisible before commit. After
commit it has only 86,280 seconds remaining, not 86,400 seconds from visibility.
A durable receipt written in the same transaction proves commitment, not that the
earlier timestamp was the visibility instant. A second confirmation transaction
has the same gap if it samples 20:03 but commits at 20:03:02. A future activation
timestamp alone also fails when commit/confirmation stalls past that timestamp.

The tests demonstrate the elapsed-time counterexample and, with separate database
sessions, a stored timestamp preceding observable committed state. They establish
why the shortcut is invalid, **not proof of a working D2 release protocol**.

A future acceptable protocol must specify atomic whole-round visibility, an
authoritative timestamp tied to that visibility, durable confirmation/recovery,
duration derivation, admission gate ownership, pre-release vetoes and cancellation
of unexposed reservations. It must not finalize a future old deadline by prediction.
Lost acknowledgment must resolve from durable evidence, never a second publication.
All final blocks, pauses, safety changes, overlap and generation checks must share
the release linearization boundary; a prior validation result cannot bridge an
unbounded confirmation gap.

| Alternative | Consequences / proof still needed |
| --- | --- |
| Commit-aware authoritative publication | Investigate a database primitive/commit record that supplies the actual visibility instant. APIs would derive expiry from that evidence, with no later confirmation gate shortening access. Requires durable timestamp availability, primary/recovery semantics, authorization, timestamp retention and fault rehearsal. Current schema/config does not supply that protocol. Do not assume a post-commit timestamp copy solves the gap. |
| Scheduled future activation with durable witness | Whole round staged privately, then a witness must prove commitment and authorization before activation; delayed confirmation cancels/retries the entire set. A finite safety margin is not proof against unbounded commit stalls. Needs a rigorously defined activation/admission boundary and recovery tests. |
| Relax the product contract | Define publication at an earlier logical admission instant, or allow a bounded reduction / at-least-24-hour duration. Technically simpler, but changes the approved exact-duration/access contract and requires explicit owner approval. Not implemented. |

**Recommendation:** retain the exact contract and keep release disabled; conduct a
separate commit-aware publication proof/rehearsal before selecting a production
protocol. The owner needs to approve any redefinition of publication or duration.
There is no request to approve a nominal timestamp shortcut. No PostgreSQL config,
Cloud setting or external release service was changed to experiment with this.

## Fairness boundary

There is **no productive reconciliation**. Prepared proposals do not create release
receipts, daily assignments, participant outcomes, pair history or waiting resets.
Existing Phase 2.2 waiting/recent fields stay NULL and outcomes pending. Even a valid
zero-pair shadow proposal does not fabricate a successfully completed daily round.

Worker fairness is explicitly limited to new synthetic identities with a proven
zero initial baseline. Synthetic assignment ledger dates, if inserted by trusted
timing fixtures, supply prior `[D-7,D)` counts. An overlapping worker scope or prior
completed participant history is rejected rather than interpreted as zero. This
deliberately blocks multi-round productive history until reconciliation exists;
an unfinished earlier worker round cannot silently become a zero-history baseline.

Existing pure synthetic projection tests cover completed eligible-unmatched
increments (including degree-zero), published reset, failed/cancelled/withdrawn/
ineligible freeze, complete calendar coverage and prior seven Bucharest dates
across DST. Pure replay is deterministic but **not proof of durable exactly-once
reconciliation**. That database integration is explicitly skipped/deferred.

Future authority must be: proven durable release receipt → immutable whole-round
assignment ledger + final participant outcomes → idempotent projections keyed by
round/user/receipt, all reconciled atomically before later rounds consume them.
Notification failures cannot alter this history. Missing history must fail closed;
no real historical publications or earlier waiting values were invented here.
Second Chance remains excluded: existing pair history is a hard exclusion; no
fresh-first/leftover rematch stage or cooldown scheduling is implemented.

## Crash/retry and operational diagnostics

| Point of failure | Durable state and safe action |
| --- | --- |
| Before claim commit | No acquired lease; repeat explicit command |
| After claim, during solver | Lease remains; child timeout/exit fails safely; record bounded failure where possible; reclaim after expiry/new fence, at most three attempts |
| Lease revoked/expired while child runs | Old store rejects even if solver succeeds; do not reuse output under new fence |
| Before proposal commit | Transaction rollback leaves no proposal; same valid lease can retry |
| After proposal commit, acknowledgment/process lost | Exact store replay returns original digest; a restarted `run` finds proposal and revalidates |
| Input changes before final check | Whole generation invalidated; explicit `run` rebuilds/solves all surviving cutoff candidates |
| Diagnostic call fails | Does not undo committed proposal or claim release; inspect/retry without private logs |
| Before/after hypothetical production release commit | **Blocked:** no production entry point; recovery guarantee not established |
| Confirmation delayed seconds/minutes | **Blocked:** no backdating or silent shortened duration |
| Real fairness reconciliation crash/retry | **Deferred:** no real projection is written or consumed |

Events contain only round/operation IDs, generation via operation, stage/state,
counts, bounded categories, validation and duration; solver version is on proposal,
policy version on manifest/round. No candidate identities/preferences/private votes
or exception dumps are logged. CLI failure messages are sanitized. No notification
provider, telemetry exporter or always-running monitor is added.

## Verification coverage and limitations

The worker database suite uses genuinely independent psql sessions for competing
claims, source mutations racing validation, finalization racing validation and
the commit-delay counterexample. A delayed real solver child remains alive while
the database lease is fault-expired and another session obtains a newer fence.
Other sequential fault assertions are not described as concurrency evidence.

| Requested scenario | Evidence / status |
| --- | --- |
| Two workers claim | Real sessions: one lease, second 55P03 business rejection |
| Lease expires during solver | Delayed solver child plus independent owner/new-claim sessions; stale result rejected |
| Old worker/new generation | Store rejected 40001 after whole-generation invalidation |
| Lost response / crash around proposal commit | Forced transaction abort leaves zero proposals; committed replay returns same digest |
| Two production publishers | **BLOCKED D2**, explicitly skipped |
| Pause, Block, safety, preferences, consent | Five real-session mutation/validation races invalidate generation; full re-solve excludes affected inputs |
| Yesterday's new Connection | Controlled owner finalization vs worker validation: generation invalidated |
| 20:00 / 20:03 expiry | Provisional inclusion + finalization-required versus permanent cutoff exclusion for late interval |
| Overlapping reservation | Full prospective interval exclusion tested, including future start; Phase 2.3 GiST races retained; real publication reservation remains **deferred** |
| Invalid/truncated output | Manifest/count/hash and result-edge/objective tests, timeout; SQL reversed-pair rejection |
| Excess pool | 27-candidate scope fails wholly against 26 development ceiling |
| After 22:00 | Invalidation and claim denial |
| Release-confirmation crash | **BLOCKED D2**, explicitly skipped; counterexample test is not completion |
| Fairness retry | Synthetic pure replay tested; real durable reconciliation **deferred**, explicitly skipped |
| Zero pairs | Valid degree-zero private proposal; no productive completion invented |
| DST/adjacent dates | IANA cutoff/target/stale checks and earlier exact-86400-second lifecycle regression |
| Automatic old-match finalization | **Deferred**, explicitly skipped; worker has no finalizer EXECUTE grant |

Negative tests cover anon/authenticated/service role execution, direct private
table reads, worker clock mutation, receipt insertion and lifecycle finalization.
No unexpected deadlock or statement timeout occurred in the worker race suite.

Final full run: **259 tests, 255 passed, 0 failed, 4 skipped, 0 cancelled**.
The four skipped tests name the release/reconciliation/automatic-finalizer blockers
explicitly; they are not counted as passing. The 21 worker database subtests and
their parent passed, as did all earlier Phase 2.1–2.3 database and session races,
solver audits and auth/onboarding/profile/preferences regressions. The full run
took approximately 117 seconds; it is not a load benchmark.

```powershell
$env:RUN_LOCAL_MATCHING_DB_TESTS='1'
$env:RUN_LOCAL_PREFERENCES_DB_TESTS='1'
node --test --test-concurrency=1 tests/*.test.mjs
npx tsc -b --pretty false
npm run lint
npm run build
npm run matching:demo
npm run matching:scenarios
npm run matching:scalable
```

TypeScript passed. Lint exited 0 with the pre-existing unused `privateClient`
warning at `tests/rpc-security-test.mjs:43`; no new lint warnings. Build passed,
retaining the 591.16 kB JS chunk warning. Existing solver demo, scenario and scalable
diagnostic commands passed, without changing the algorithm/128 guard or running a
large population benchmark. `git diff --check` passed (Git notes the existing
Windows LF/CRLF conversion setting).

### Data preservation and fixes

Before migration and after the final suite plus the exact manual acceptance script,
aggregate full-row fingerprints match **including Auth in this phase**:

| Entity | Before/after count | Before = after MD5 of sorted row hashes |
| --- | --- | --- |
| Auth users | 6 / 6 | `825e92e2bedbf596b0d53548f9a1a663` |
| Profiles | 6 / 6 | `cecba200c3f6ff475a985c6c87e7cb9f` |
| Dating preferences | 2 / 2 | `22306a2875eb1a6d41ecf0e9d5b7e8eb` |
| Legal documents | 2 / 2 | `7e46d39046c547bf5a9353c59495b13f` |
| Legal acceptances | 6 / 6 | `cb4aa9bb4fa2d5484602eabda30964db` |
| Safety state | 1 / 1 | `71cc1399e0f3c435cd8563248ada9e15` |
| Participation | 0 / 0 | `d41d8cd98f00b204e9800998ecf8427e` |

Six original input-history versions remain. Scopes, worker inputs, proposals,
rounds, operations, events, daily matches and Connections all returned to zero.
Both private clock functions again call `clock_timestamp()`, and the frozen-snapshot
trigger is enabled. No legacy missing safety row was provisioned or cleared.
Only random, registered synthetic accounts were removed. No reset, Cloud operation,
deployment, environment change, commit or push occurred.

Implementation issues discovered and fixed: explicit local SET ROLE membership;
ambiguous fixture cleanup variable naming; consent-FK cleanup ordering; SQL JSONB
containment accepting reversed endpoint order without an explicit comparison; and
checking the complete future reservation interval instead of a single instant.
Interrupted synthetic cleanup was retried successfully after the FK-order fix.

Known limits beyond D2: production resource isolation/capacity, durable productive
fairness history, retention/erasure and automatic prior-conversation finalization
remain deferred. Pre-claim failure events have no operation ID; their generation
must currently be interpreted with the round, unlike claimed-attempt events which
retain the immutable operation-generation association. This diagnostic limitation
does not authorize a result or weaken fencing; a production observability phase
should persist that association explicitly. The lease retry ceiling is enforced;
an exhausted crashed lease may remain recorded as expired/leased until an operator
reviews it rather than being automatically relabeled by a background job.

## Exactly one manual acceptance test

From PowerShell in the repository with local Supabase already running, execute
the following one end-to-end test. It creates four new synthetic accounts, computes
a shadow proposal, inspects and replays it, then removes that exact fixture in
`finally`. Do not substitute an existing user or round. No environment key is needed.

```powershell
$fixture = node scripts/matching-worker-fixtures.mjs --synthetic-shadow create | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or -not $fixture.round_id) { throw 'Fixture setup failed' }
try {
  node scripts/matching-worker.mjs --synthetic-shadow run $fixture.round_id
  if ($LASTEXITCODE -ne 0) { throw 'Shadow run failed' }
  node scripts/matching-worker.mjs --synthetic-shadow inspect $fixture.round_id
  if ($LASTEXITCODE -ne 0) { throw 'Inspection failed' }
  node scripts/matching-worker.mjs --synthetic-shadow run $fixture.round_id
  if ($LASTEXITCODE -ne 0) { throw 'Replay failed' }
} finally {
  node scripts/matching-worker-fixtures.mjs --synthetic-shadow cleanup $fixture.round_id
  if ($LASTEXITCODE -ne 0) { throw 'Keep the fixture round ID for local cleanup retry' }
}
```

Expected: first run shows 4 candidates, 6 edges, 2 pairs and
`shadow_valid_release_blocked`; inspection shows `release_enabled:false`, one
succeeded operation/proposal, fence 1 and attempts 1. Replay returns the same
generation without a second solve/assignment. Cleanup confirms fixture removal.
The exact script above was executed successfully after implementation: first run
used approximately 1.61 ms solver time and 104,427,520 bytes RSS, replay retained
generation/fence/attempt 1, release stayed disabled, and cleanup succeeded.
If the terminal is forcibly closed, the printed round ID supports running the same
explicit cleanup command later. Do not perform a blanket account cleanup.

For developer diagnostics, the CLI also accepts `--synthetic-shadow revalidate
<round-id>`: `recompute` requires another explicit `run`, which recomputes the
entire graph. Lease expiry, abort-before-commit, retry-after-commit and release
hypotheses are exercised safely by:

```powershell
$env:RUN_LOCAL_MATCHING_DB_TESTS='1'
node --test tests/matching-worker-db.test.mjs tests/matching-worker.test.mjs
```

These are developer regression commands, not additional owner acceptance tests.
Fixtures use only generated IDs. Cleanup temporarily disables the frozen-snapshot
DELETE trigger under an exclusive table lock inside one transaction, removes only
that registered synthetic round, and restores the trigger before commit. This is
owner-only test maintenance, never a worker permission or deployed purge API.

Stop at Phase 2.4. Publication proof, real reconciliation and independently approved
live deployment remain blocked; Phase 2.5/2.6 and Cloud work have not begun.

## Implementation update — 2026-10-13, Phase 2.4.2

See [matching-shadow-precomputation.md](matching-shadow-precomputation.md) for the
bounded private pre-cutoff export, durable dirty marker, code/input identities,
checkpoint claims and authoritative cutoff adoption/fallback. New snapshots now
represent provisional 20:00 expiry explicitly; the adapter exception described
earlier is removed and legacy exclusions fail closed. The existing proposal store,
generation/fence rules, complete interval checks and release-blocked revalidation
remain mandatory for adopted calculations. No real publisher, productive fairness
or unattended worker is enabled.
