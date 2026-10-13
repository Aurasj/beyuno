# Phase 2.4.2 — Bounded private shadow precomputation

Implementation record, 2026-10-13. Work is local and synthetic only. Production
release, productive fairness, scheduling, chat and Second Chance remain disabled.

## Inspection and eligibility discrepancy (before implementation)

The actual path is `matching_prepare_shadow` → participant INSERT →
`lifecycle_snapshot_exclusions`. Phase 2.3's trigger excluded every ledger-backed
interval containing the cutoff. Phase 2.4's `worker_dataset` subsequently revived
`active_temporary` exclusions when expiry was by target publication. That produced
two meanings for the same frozen eligibility flag.

The smallest forward-only correction is an explicit snapshot semantics version
and a provisional prior-expiry field, populated only on future INSERTs. New
snapshots permit an otherwise eligible participant whose old interval expires by
20:00. An interval expiring at 20:03 still excludes the participant for that round,
even if preparation is delayed until 20:04. The adapter must respect the snapshot
flag instead of reviving exclusions. Legacy snapshots keep their flags and a
legacy semantics tag; no historical eligibility is rewritten. Old ambiguous
exclusions fail closed. The final adapter still checks the entire prospective UTC
86,400-second interval, current safety, membership, relationships and withdrawals.
An old open match due for expiration requires actual finalization; this phase
does not provide a release or simulated production finalization path.

Immutable cutoff rows remain separate from pre-cutoff projections. Precomputation
uses current versioned facts for the registered synthetic roster and never writes
those facts into the frozen snapshot. Missing genuine fairness remains an error;
only the existing new-synthetic-zero baseline is supported.

## Implementation inventory and local migration status

Four new forward-only migrations were rehearsed with ROLLBACK and applied to the
pinned local `supabase_db_dating-app` / `postgres` database, PostgreSQL 17.11:

1. `20261013100000_matching_shadow_precomputation.sql`: future snapshot semantics,
   private provisional projection, one-artifact table, dirty triggers, lease/store
   contracts and authoritative cutoff claim. Extends operation/event stage CHECKs
   with `precompute`; existing rows and all previously applied files are untouched.
2. `20261013101000_matching_precomputation_dirty_fix.sql`: fixes the initial
   JSONB iterator column name discovered by the first synthetic signup attempt.
   The failed INSERT rolled back atomically. This correction replaces only the
   new trigger function; it does not clear restrictions or backfill identities.
3. `20261013102000_matching_precomputation_integrity.sql`: canonical set identity,
   pair-ledger reconciliation validation, terminal prior-round invalidation and
   a statement admission gate for round UPDATEs. Preserves worker function grants.
4. `20261013103000_matching_precomputation_diagnostics.sql`: fenced checkpoint
   failures, bounded retry state and sanitized completion durations.

New worker/owner files:

- `scripts/matching-shadow-precomputation.mjs`: finite checkpoint/adopt CLI,
  solver/runtime fingerprint and cached result validation.
- `scripts/matching-precomputation-fixtures.mjs`: owner-only clock/race/older-match
  utilities; no browser or runtime clock override.
- `scripts/matching-precomputation-acceptance.mjs`: the single owner acceptance.
- `scripts/matching-precomputation-benchmark.mjs`: finite equivalent synthetic
  workload measurements; no population above four in these new timings.
- `tests/matching-shadow-precomputation-db.test.mjs` and
  `tests/matching-shadow-precomputation.test.mjs`.
- Sanitized evidence/performance JSON documents alongside this document.

Modified `scripts/matching-worker-fixtures.mjs` adds optional unfrozen fixtures
and removes the exact fixture's new cache before its scope during cleanup.
`tests/matching-lifecycle-db.sql` updates only the superseded strict-cutoff
expectation to the approved provisional-target semantics. Historic documents
receive dated appendices. Frontend, Auth/signup, preferences, solver, environment,
Supabase configuration and old migration files are unchanged.

## Private data flow and provisional versus authoritative inputs

`matching_shadow_scopes` remains the trusted, explicit synthetic registry. The
worker cannot register users, change its simulated time or select real identities.
`precompute_dataset` requires scheduled/unfrozen state, a same-local-date instant
strictly before cutoff, complete fresh fixture provenance, complete source
versions matching current facts and an unambiguous new-synthetic history baseline.
It derives age for the target Bucharest date, checks adulthood, confirmed Auth,
completed onboarding/preferences, enrollment, current restrictions, accepted
round consent, exclusions, relationships and the entire prospective UTC interval.
The complete roster count includes currently ineligible registered users. Every
eligible user, including degree-zero users, is exported. No prefix/pagination or
arbitrary partition is possible. Capacity is the existing 26-user synthetic ceiling
and unchanged 128-user solver guard; oversize fails the whole operation.

The cutoff continues to use `matching_prepare_shadow` once as trusted owner/backend,
under the existing exclusive `(2101,1)` transaction gate. It reconstructs source
versions and accepted consent strictly before 19:55, not transaction-start time or
client request arrival. It waits for a previously admitted writer's COMMIT or
ROLLBACK. A writer that acquires the gate after cutoff cannot expand the roster.
Post-cutoff relevant source changes withdraw frozen candidates; ordinary bio/city
wording leaves matching facts and head revisions equal.

Only after that immutable snapshot exists does `worker_cutoff_claim` call the
existing authoritative export and lease. The first such claim starts a new
authoritative round generation. Subsequent retries retain that generation and use
the normal operation fencing rules. The projection never masquerades as a frozen
snapshot or authorizes membership by itself.

New participant fields are `eligibility_semantics` (legacy default versus
`provisional-target-v1`) and `prior_temporary_expires_at`. Only future INSERTs
receive the new semantics from the enrichment trigger. Existing frozen flags,
consent, inputs and eligibility are never rewritten. The adapter now uses the
frozen eligibility flag and independently checks current intervals; it does not
revive an old `active_temporary` exclusion. A legacy ambiguous exclusion is
conservatively excluded until a later correctly prepared round.

## Durable dirty state and coalescing

`private.matching_precomputations` has round PK/FK RESTRICT to its registered scope,
positive aggregate `dirty_revision`, claimed identity/payload/evidence/solver
digest, and one last successful artifact/result/digest/receipt/fence/revision/time.
RLS is enabled, without browser policies. All direct grants to PUBLIC, anon,
authenticated, service_role and the worker are revoked. Its statement writes take
the existing gate. No user FK, public view, Realtime membership, Storage object,
notification or privileged browser credential is added.

Committed head-version changes, consent appends, daily assignment, Connection,
pair-history and assignment-ledger changes dirty intersecting registered scopes
inside the source transaction. This covers Start/Pause/Resume, matching preferences,
Auth eligibility, onboarding, safety and both directions of Block through existing
source capture. Terminal prior-round state changes also dirty intersecting future
scopes. Rollback removes the dirty signal along with the source mutation. Display
wording that leaves eligibility unchanged produces no head version and no dirty
write. No separate per-user version system is introduced: the new revision is
only an aggregate checkpoint marker and safe in-flight invalidator.

There is no per-write solve, mandatory wakeup notification or process-local cache.
Each explicit checkpoint absorbs all committed changes and starts at most one full
solve. Multiple writes can advance the dirty marker many times while adding only
one computation at the next checkpoint. A missed wakeup is harmless because the
next command exports current facts and independently checks complete evidence.
One cache row per round bounds artifact storage; earlier operation/event receipts
remain private operational history. No unapproved deletion/retention schedule is
introduced. Repeated manual commands can accumulate history; that is not a
production capacity or retention policy.

Actual real outcome/fairness reconciliation is not implemented. Future outcome
writers must provide a gated reconciliation version and dirty invalidation before
their history becomes supported. Today, completed unmatched fixture histories are
rejected rather than silently assigned waiting zero. Ledger-backed recent burden
uses original Bucharest dates `[D-7,D)`; inconsistent ledger/pair projections fail
closed. There are no productive waiting-counter writes.

## Canonical input and code identity

The database's SHA-256 identity binds `precompute-v1` serialization, matching policy,
round ID/date, roster/capacity, every effective candidate fact, sorted set-valued
gender/exclusion lists, canonical sorted pairs, all candidate degrees, and per-edge
cardinality/waiting/recent/scarcity objective contributions. The complete graph and
canonical IDs determine the unchanged solver's BigInt radix encoding and tie-break.
Degree-zero candidates remain in the identity even though they appear in no edge.

Independent evidence binds source heads, all roster consents, existing temporary
assignments, Connections, history/ledger and the declared baseline. A source version
change conservatively invalidates reuse even if it happens to produce equal edges.
Input array order alone is canonicalized; an actual reordered preference write
may still advance a source version and trigger a conservative full solve.

The Node solver digest includes every matching TS/JS source, including vendored
Blossom, the compatibility dependencies, solver/validator/oracle/loader code,
lockfile, precomputation adapter, Node/V8 version, platform and architecture. A
post-computation fingerprint check prevents accepting an observed code-version
change. Runtime files must remain stable during a worker invocation; this is a
trusted local development contract, not a signed deployed artifact framework.

Digest equality is not sufficient alone. Claim and store each validate roster
provenance, current complete source history, exact candidate count, constraints,
complete graph, source evidence, policy, capacity and known fairness. The cached
payload must equal the newly exported authoritative payload, and its result digest
must validate. Missing, malformed or uncertain data misses or fails closed.

## Claims, fences, recovery and authoritative adoption

The existing operations table now allows `precompute`. Unique
`(round_id,stage,generation)` identifies each checkpoint; dirty revision is its
generation. Claims have one owner, a 30-second real server lease, increasing fence
and at most three attempts per checkpoint. A changed identity/dirty revision
supersedes an in-flight claim. The old worker cannot store even if it later finishes.
No in-process mutex is a correctness boundary.

Gate → round → cache → operation is used by precompute claim/store/diagnostics.
Authoritative claim/store keep the existing gate → round → solve operation protocol.
Source mutations enter the same gate before their source rows and capture/dirty
updates. The exclusive small-pool gate serializes these paths and prevents
conflicting reverse lock acquisition through supported APIs. Locks are not held
during the child solve. Owner SQL that manually prelocks rows remains outside this
contract and must not be used as an application mutation path.

The existing exact Blossom child keeps its 10-second wall limit, 128 MiB V8
old-space limit and 64 KiB output cap. Total RSS/CPU are not OS-isolated. Input
completeness, canonical edge membership, disjointness and objective sums are checked
outside PostgreSQL and again by the private store. Initial solves up to 12 vertices
are checked against the independent oracle; cached adoption repeats that finite
oracle check up to 12 and falls back to a full solve on mismatch. For larger
synthetic graphs, feasible output validation is not an independent optimality
proof; correctness relies on the unchanged tested exact solver and trusted artifact
provenance. No incremental Blossom repair, greedy fallback or pool splitting exists.

At cutoff the cache may supply only a calculation. Its lease, fence, receipt and
authorization are never copied. A new solve operation owns the authoritative
generation; its fence can numerically start at 1 because the operation identity is
different. The existing `worker_store` re-exports all authoritative evidence and
rejects stale generation, expired ownership, changes, exclusions and overlaps.
Even a valid cache cannot bypass that store or subsequent `worker_revalidate`.
Two competing adopters cannot own divergent results in the same generation.

A post-cutoff veto invalidates the entire proposal generation. A subsequent explicit
command recomputes the whole surviving graph from the unchanged frozen roster.
The worker never deletes a bad selected pair and publishes the remainder. There
are no publication writes. A replay of an existing proposal revalidates it and
may report `recompute`; another explicit adopt command is then required. The
coordinator has no hidden perpetual retry loop.

| Failure | Durable state | Safe next action |
| --- | --- | --- |
| Worker stops before store | Leased operation, no artifact for that revision | Lease expires; next explicit checkpoint reclaims with a higher fence |
| Solver/input validation fails | Fenced retryable failure, terminal at attempt 3 | Correct the issue/retry within budget; never use a greedy result |
| Response lost after store | One durable artifact and actor/fence/request receipt | Identical store retry returns original receipt; next process finds cache |
| Dirty write during solve | New aggregate revision and authoritative source evidence | Stale store rejected; fresh whole checkpoint |
| Worker lease lost | New owner/fence | Old result and stale diagnostics rejected |
| Cache damaged/version changed | Miss or fail-closed error | Full authoritative solve; never cached permission |
| Source changes during adoption | Current store/revalidation rejects or invalidates | New entire generation; no partial assignment |
| Pool oversized/history unavailable | No accepted input/artifact | Owner investigates; no truncation or fabricated zero history |
| Snapshot missing/stale after 22:00 | Claim fails | No late import or release |

## Timing and relationship safety

All round instants use the IANA `Europe/Bucharest` timezone; actual timestamps and
prospective half-open intervals use UTC. Future release remains a dependency.

| Prior conversation | Cutoff representation | Required later behavior |
| --- | --- | --- |
| Expires 20:00 | Otherwise eligible, explicitly provisional | Reject overlapping full 86,400-second interval; old open assignment must actually finalize at/after expiry before any release |
| Expires 20:03 | `active_temporary`, ineligible for this round | Still excluded if preparation advances to 20:04; no late re-admission |
| Mutual Keep finalized | Person remains eligible; historical Connection pair excluded | Rebuild/revalidate whole graph; preserve conversation identity |
| Future reserved interval | May not contain cutoff | Entire prospective 86,400-second overlap check still excludes candidate |
| Paused, blocked, restricted, consent withdrawn | Immediate pending-proposal veto | No cached authorization and no automatic replacement |

No predicted expiration is treated as an already finalized conversation. The
adapter reports `older_finalization_required` only once the fixture's observation
instant reaches the deadline; it does not prematurely finalize a 20:03 chat at
20:00. Adjacent `[start,end)` intervals remain allowed by the original GiST
exclusion constraint. DST never changes the prospective UTC 86,400 seconds;
spring/fall local display times can shift an hour. The 19:55/20:00/22:00 round
boundaries remain local calendar instants. Enrollment after cutoff cannot join
even if preparation is delayed.

## Authorization and privacy

Only NOLOGIN `matching_shadow_worker` and the explicit local owner boundary can
call `worker_precompute_claim`, `worker_precompute_store`, `worker_cutoff_claim`
and `worker_precompute_record`. Helpers have default PUBLIC EXECUTE explicitly
revoked; SECURITY DEFINER functions use empty search paths and qualified tables.
SQL-role identity is checked by the existing guard; caller JWT claims cannot
impersonate the worker. Direct cache/table access is denied even to that worker
and service_role. There are no public matching endpoints or public views.

Private worker DTOs contain opaque UUIDs, derived age, gender categories and
effective matching preferences/history, never birthday, first name, email, bio,
city, photos or votes. Output contains counts, operation states, sanitized failure
categories and resource durations. Cache identities and pair lists are not logged
to notifications, Realtime or browser APIs. Existing participant access/safety
boundaries are unchanged and cannot see proposals. Local Docker transport remains
pinned to the verified project/container, rejects remote contexts and accepts no
database URL/Cloud credentials.

## D2 and deferred production functionality

**`release_enabled:false` remains unconditional.** A private proposed result is
neither a delivered match nor a release receipt. This phase creates no daily
assignment, Connection, release endpoint or productive fairness reconciliation.
The research counterexample still applies: a timestamp sampled before transaction
commit/durable visibility is not certified actual release, and later confirmation
can repeat the gap. No endpoint claiming exactly 86,400 seconds from actual atomic
visibility is added. `published_at = now()` is not substituted as a solution.

Unresolved D2 visibility/durability/clock assumptions need separate owner review
and a separately approved proof/rehearsal plan. Production fairness cannot become
authoritative without that release authority and complete exactly-once history.
Automatic scheduling, real users, production capacity, Cloud privileges/deployment,
chat, Second Chance and retention/erasure jobs remain deferred. No production
capacity is inferred from four-user timings, the 26 fixture ceiling or the 128 guard.

## Verification and preservation

Final regression on 2026-10-13: **296 total, 292 passed, 0 failed, 4 skipped,
0 cancelled**, 297.115 seconds. This is the previous 264 tests plus 32 new tests
(including the database parent/subtests and two unit tests). Ten new race cases
use genuine independent PostgreSQL sessions: competing checkpoint claims, dirty
mutation versus store, last-second compatibility versus cutoff, enrollment versus
cutoff, competing authoritative claims, four post-cutoff veto-versus-claim cases,
and mutual Keep finalization versus adoption. Sequential lease-expiry injection,
cache corruption and controlled abort cases are fault tests, not additional races.
The full suite also passed the existing Phase 2.1/2.1.1/2.2/2.3/2.4 database and
session tests, matching solver/oracle audits, research and frontend regressions.

The four unchanged skips are real publisher contention, production release
crash/confirmation, productive fairness reconciliation and automatic older-match
finalization. None is reported as passing. TypeScript (`npx tsc -b --pretty false`)
passed. Lint exited 0 with the existing unused `privateClient` warning in
`tests/rpc-security-test.mjs:43`; no new warnings. Production build passed with the
existing 591.16 kB chunk warning and plugin timing information. Solver source and
the 128 guard have no changes. `git diff --check` found no whitespace defects.

During development the first dirty trigger used an incorrect JSONB iterator column
and was fixed in a new migration; the failed signup transaction left no fixture.
The test helper's illegal async default parameter was corrected before execution.
A test incorrectly expected 20:03 finalization to be due already at 20:00; its
assertion was corrected to preserve server deadline semantics. Solver fingerprint
coverage was hardened to include vendored JS/runtime dependencies, and cached
small results now undergo the independent oracle, including suboptimal-but-feasible
corruption rejection. All final checks above passed after those corrections.

### Equivalent-workload timings

`matching-shadow-precomputation-performance.json` records three samples per path.
Each is a fresh, complete four-user/six-edge/two-pair graph with identical effective
preferences, waiting/recent zero and scarcity one per user. Canonical fixture UUIDs
differ, but graph/weight workloads are equivalent; these are not comparisons of
the changed one-pair acceptance case against the unchanged two-pair graph.

| Complete cutoff path | Samples ms | Median ms |
| --- | --- | ---: |
| Cold authoritative solve | 1,915.662 / 1,939.768 / 1,875.374 | 1,915.662 |
| Valid precomputation adoption | 1,158.123 / 1,213.704 / 1,057.696 | 1,158.123 |

These include immutable cutoff snapshot creation, claim/export/equality checks,
solver or cached oracle validation, store, diagnostics and final revalidation.
Fixture setup/cleanup and earlier precomputation are excluded from both cutoff
measurements. Earlier complete precomputation cost median 1,453.447 ms; moving
work earlier is not a claim of lower total daily CPU/IO. Cutoff latency decreased
about 39.5% in these small samples. Transport/process/loading dominates; no
production capacity or latency guarantee follows. Worker-only samples are also
recorded separately in JSON and are not substituted for full cutoff timings.

### Protected data and final cleanup

The initial migration and every subsequent check preserved all six original Auth accounts,
six profiles, two preferences, two legal documents, six legal acceptances, one
safety record and zero participation rows. Existing missing safety state is still
fail-closed; those legacy accounts were not cleared or enrolled.

| Protected entity | Count | Original = final aggregate sorted-row MD5 |
| --- | ---: | --- |
| Auth accounts | 6 | `47ca18c7f3a2486fc3c0b49543019e4a` |
| Profiles | 6 | `cecba200c3f6ff475a985c6c87e7cb9f` |
| Preferences | 2 | `22306a2875eb1a6d41ecf0e9d5b7e8eb` |
| Legal documents | 2 | `7e46d39046c547bf5a9353c59495b13f` |
| Legal acceptances | 6 | `cb4aa9bb4fa2d5484602eabda30964db` |
| Safety | 1 | `71cc1399e0f3c435cd8563248ada9e15` |
| Participation | 0 | `d41d8cd98f00b204e9800998ecf8427e` |

The aggregate Auth identity fingerprint also matches. The ledger intentionally
advanced from 12 to 16 migrations; its final hash is
`2b0fc885e6e74406033d84e9634d2631`. Private function definitions intentionally
advanced from 47 to 59; their final hash is `2a239f0a6e0e843a8b585491760328df`.
After the full suite, equivalent-workload benchmark and exact owner command:
zero rounds/scopes/caches/inputs/proposals/operations/events/daily matches/release
receipts remain; six original input versions remain; frozen trigger is enabled,
cache RLS is enabled, authenticated SELECT is denied, commit tracking stays off,
and the matching-related Node process count is zero. Full sanitized before/after
evidence is in `matching-shadow-precomputation-evidence.json`.

Fixtures create only new random registered identities through the real signup,
legal/safety and authenticated opt-in path. Controlled clocks replace owner-owned
functions only within transactions, restoring definitions before commit. Genuine
race tests use independent PostgreSQL sessions; they hold a writer after admission
and start a competing blocked transaction. They do not claim a mock interleaving
or an actual unimplemented publisher race is proven. Existing four skipped
publication/reconciliation/automatic-finalizer tests remain explicitly deferred.

Cleanup uses exact registered round/user UUIDs in FK order, never an email pattern.
Frozen snapshot cleanup takes the table lock and restores the immutable trigger
before commit. No reset, existing-user deletion/edit, Cloud access, commit, push,
deployment, scheduler, or background service occurs.

## Exactly one manual owner acceptance test

With local Supabase/Docker already running, open PowerShell in
`C:\Users\theli\Desktop\dating-app` and run this single command:

```powershell
node scripts/matching-precomputation-acceptance.mjs --synthetic-shadow
```

Expected two observations: both start with two private provisional pairs and
`irrelevant_reuse:true`. The unchanged case has `cache_hit:true` and two
authoritative shadow pairs. The 19:54:59 preference-edit case has `cache_hit:false`
and one pair after a full solve. Both report `replayed:true`,
`safety_veto:"recompute"`, `release_enabled:false`. The final report says
`existing_accounts:6`, `protected_fingerprints_unchanged:true` and
`synthetic_cleanup:true`, with matching aggregate before/after hashes. It refuses
an occupied scope, creates no background process and cleans each exact fixture in
`finally`. If the terminal is forcibly killed, inspect the registered synthetic
round and use exact-scope owner cleanup; never clear by email pattern or delete an
existing account. Stop here and await owner verification before further phases.
