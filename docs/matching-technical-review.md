# Smart Fair Matching Phase 1.4 — technical review

Reviewed 2026-10-12. Scope: the synthetic in-memory engine, graph construction,
weighted Blossom adapter/core, objective encoding, subset reference, independent
oracle, history, fixtures, runners and matching tests/docs. No product rules or
objective priorities changed. This is a code review with regression evidence,
not formal verification, a security certification or production readiness approval.

## Findings by severity

**Critical / High:** no confirmed findings in the reviewed synthetic execution path.
This is not evidence that unknown algorithm or integration defects cannot exist.

| Severity | Finding | Evidence and disposition |
| --- | --- | --- |
| Medium, confirmed, fixed | Truncated mate arrays could masquerade as successful partial results. | For graph a–b plus isolated z, `validateAndScore(prepared, [])` returned zero pairs. Now every omitted vertex must actually have zero degree. The audit test rejects empty/truncated arrays on incident vertices, while accepting legitimate omitted trailing isolates. Fault injection reproduces rejection through the real adapter and engine. |
| Medium, confirmed, fixed | Sparse exclusion and preference arrays bypassed validation. | `blockedIds: Array(1)` and equivalent connection/history lists passed because `some` skips holes; `preferred_genders: Array(1)` was treated as configured and could silently isolate a user. Matching-boundary checks now inspect spread array slots, rejecting holes as undefined. Tests cover all three exclusions, inactive users and preferences. No Dating Preferences code was modified. |
| Low, confirmed, fixed (test infrastructure) | Oracle JSON comparison was not canonical raw-ID ordering for all allowed strings. | Complete six-vertex graph with newline, quote, backslash, prefix and accented IDs disagreed with both actual solvers. The oracle now compares each actual ID tuple directly, independently of production helpers. The regression verifies exact canonical pairs. Earlier plain-name fixture results were unaffected. |
| Medium, remaining risk | Locally maintained, old algorithm implementation; no independent runtime optimality certificate. | Structural mate validation cannot detect every valid but suboptimal matching, e.g. a full all-unmatched array. Small independent comparisons and mathematical algorithm reasoning provide evidence, not proof for every input. Review further before production. |
| Medium, remaining risk | Synchronous work and incomplete resource envelope. | The 128-user guard bounds graph size, not a wall-clock deadline or input byte size. ID lengths, history and exclusion-list lengths are not bounded; dense BigInt weights are expensive. Do not expose this function directly to untrusted requests. |
| Low, remaining risk | Untyped internal vendor state and generic exceptions. | The declaration types the boundary; the JS internals are not TypeScript-checked. Many upstream assertions were comments. There is no watchdog or exhaustive runtime invariant checker. Error messages are not a stable machine-readable API. |
| Informational | Existing business conventions are deliberate. | Missing history counts as zero; current/future assignment days are ignored; either-sided exclusions and out-of-pool history IDs are allowed. These are not reciprocity-validation bugs. |

The first two rows are the only production matching-code changes. Both were
reproduced as failing tests before correction. The algorithm and objective encoder
were not changed; no algorithmic counterexample was found in this review.

## Numerical review and priority proof

For n<=128, a simple graph has m<=n(n-1)/2<=8128 edges and q<=floor(n/2)
pairs. Let k=2q. Validated waiting values and their entire input-pool sum are
nonnegative integers <=2^53-1. Recent counts are integers 0..7 derived from unique
safe-integer assignment days in `[day-7, day)`. No clipping is used.

With B=2^m, C=(n²+1)B, D=(7n+1)C, a matching's encoded weight is
`W*D + (7k-R)*C + S*B + T`. W is selected waiting, R selected recent counts,
S is selected `n-degree`, and T is the sum of selected canonical edge bits.
Disjointness means each selected vertex contributes exactly once, through its
single incident matching edge; there is no double-counting.

- `0<=T<=B-1`; each edge has a unique bit.
- `0<=S<=n²`; thus `S*B+T <= (n²+1)B-1 = C-1`.
- `0<=7k-R<=7n`; hence all terms below waiting total at most `D-1`.
- One waiting unit therefore beats all lower priorities combined; one unit less
  recent history beats all scarcity/tie changes; one scarcity unit beats all bits.
- At equal cardinality k is constant, so maximizing `7k-R` minimizes R.
- The first different selected edge outweighs all later bits, giving the smallest
  sorted canonical pair list under JavaScript's locale-independent string order.
  IDs are compared verbatim, without normalization or locale collation.
- Cardinality is **not** encoded in this weight. `maxCardinality=true` continues
  augmentation despite negative vertex duals. A signed 200-bit path regression
  selects two negative-weight edges over one positive edge, verifying this contract.

All weights are constructed with BigInt before waiting values are added. Slack is
`dual[i]+dual[j]-2n*weight`; dual initialization, updates, minima, zeros and delta
arithmetic remain BigInt. Half-slack explicitly checks even parity before `/2n`.
Remaining Number arithmetic is for bounded vertices, endpoints, labels, array
indices or validated small recent/scarcity quantities. At n<=128, endpoint indices
are <=16255 and blossom indices <=255, well inside signed 32-bit bitwise limits.
Returned numeric waiting sums are exact because the entire nonnegative pool sum
is validated safe. Recent totals <=896 and scarcity <=16384 are also exact.
The weight representation has m+O(log n+log W) bits; the existing conservative
8210-bit edge-weight bound is sufficient. Tests exercise near-MAX_SAFE_INTEGER
waiting values, >53 canonical bits, exact edge-to-objective sums and competing
priorities. No priority inversion or floating arithmetic leak was found.

## Vendor provenance, algorithm and invariants

Fetched and compared the pinned public
[source revision](https://github.com/mattkrick/EdmondsBlossom/tree/fab7ca8505e1577b009696c038dc804cf0acbea2),
including `app/blossom.js` and `LICENSE`. Upstream is reproducibly identified by
commit `fab7ca8505e1577b009696c038dc804cf0acbea2`; no live dependency resolution is used.
MIT text and `Copyright (c) 2015 mattkrick` are retained; downloaded license bytes
were identical. The original Joris van Rantwijk attribution remains in the source.

Local diff matches the vendor README: ESM export, BigInt conversion and parity
assertion, explicit local declarations, corrected first-blossom index boundaries,
debug-comment/dead-loop/unused-weight removal and explanatory header. No unaccounted
algorithm changes were found. Phase 1.4 leaves the core unchanged. SHA-256 values
below use UTF-8 with LF line endings (normalize CRLF before hashing):

```
upstream blossom.js 334350e3dd8ff68964febbb27d6c89f8cd72f78e3780f3da5d217cf1c53755ff
local blossom.js    1383470ffc17ede866a19ffa3b965975c4a68d64d81f7329b6aa4fb8a6cd333f
LICENSE             a2ea4fdc117435d85e2d303242e5130f7787404ea11cc287b37c4c566547c58a
```

Review traced S/T alternating forests, scan breadcrumbs, contraction parent/base
updates, least-slack edges, T-blossom expansion and recursive augmentation.
Original vertex indices are `<n`; blossom indices are `>=n`. Endpoint parity
selects the other edge end. Augmentation increases pair count; at most floor(n/2)
successful stages are possible. Within a stage, dual events expose tight edges
or expand blossoms. Loop/parent-chain termination relies on these algorithm
invariants; no independent time guard proves their preservation in every state.
Nested and overlapping blossoms, signed/zero weights, disconnected components,
interior/trailing isolates and permutations are tested. Frozen input tests confirm
the exercised paths do not mutate caller-owned edges, graphs or users.

The raw core does not validate arbitrary graph records and its equal-weight mate
choice may depend on edge traversal. It is an internal API for validated integer
indices/BigInt weights. The public adapter validates, canonicalizes and encodes a
unique tie optimum, making its result invariant to input order.

## Validation and failure contracts

Existing and new tests reject duplicate/missing IDs, invalid genders/intentions,
age/range errors, unsafe or fractional waiting, invalid histories, malformed
vertices/edges, holes, self-loops, duplicate reversed edges, unknown endpoints and
129-user pools. Existing tests check one-way preferences, minors, all eligibility
flags, reciprocal age/intentions, either-sided blocks/connections/prior pairs and
round-scoped consent. The 16-user exact limit remains separate and unchanged.
Some malformed JS objects throw native TypeError rather than a domain Error;
either aborts the call. Plain data is the supported input contract, not adversarial
getters/proxies. No malformed record is intentionally skipped.

History lists are independent fixture facts, not a relational event ledger. A
previous-pair ID does not have to appear in the pool or have a reciprocal history
entry: either side excludes the pair. The engine cannot prove historical truth or
cross-check days against partners with this schema. Production must derive these
from authoritative records. Missing-history policy needs a backend decision.

Output validation checks array shape, every supplied index, mutual mates, no self
pair, edge membership and now omitted-vertex isolation. Scores are recomputed from
validated input, and engine counts derive from validated pairs. Tests independently
reconcile coverage, scores, membership and unique assignments. Validation confirms
feasibility, **not optimality**; keep the distinction in future integration.

Fault tests compile the actual adapter/engine into an isolated test VM and replace
only dependencies: encoder throws, core throws, truncated result and asymmetric
result. Every case throws out of the engine without returning a partial result or
mutating the frozen pool. No production injection API, retries or persistence were
added. The future backend must treat an exception as a failed whole round, publish
nothing, and never substitute a greedy result or silently discard invalid rows.
Atomic publication, authoritative snapshots and idempotency are future design work.

## Coverage, regressions and resource review

New audit suite: 11 tests. Raw-weight verification enumerates disjoint edge subsets
on 40 seeded seven-vertex graphs, both max-cardinality modes and reversed edge
orders (160 core calls), with negative/zero/180-bit weights. It does not use either
application solver or its encoder to compute expected weights. Existing 64
four-vertex graphs and 64 seeded sparse/dense cases still compare complete vectors
and canonical pairs across Blossom, the subset reference and the independent
oracle. New disconnected/overlapping fixtures and special IDs extend that evidence.
All 24 upstream integer regressions, including nested expansion, are retained.

| Regression | Pairs | Coverage | Waiting / recent / scarcity |
| --- | ---: | ---: | --- |
| Original 12 | 5 | 83.33% | 54 / 0 / 60 |
| Difficult 10 | 4 | 80% | 37 / 0 / 67 |
| Four days | 5 each | 83.33% each | 54/0/60; 5/8/68; 2/16/76; 2/25/85 |
| Balanced 20 | 10 | 100% | 190 / 0 / 200 |
| Complete 21 | 10 | 95.24% | 210 / 0 / 20 |
| Restricted 26 | 12 | 92.31% | 157 / 0 / 375 |

Four days reach all 12 users by day two, never repeat a pair, and give Alex, Dan,
Eli, Finn, Hugo and Ivan three assignments each, Leo two and each woman four.
Gale remains capacity-limited and Jules isolated in both relevant fixtures.
20/21 attain floor(n/2); the independently traversed 26-user components have
sizes 4,5,1,16 and upper bound 2+2+0+8=12, attained by valid returned edges.
This certifies larger-fixture cardinality, not independently enumerated fairness.

Observed solver-call times (encoding/validation included) were 28.519 ms for the
first 12-user call, 0.765 ms for sparse 10, 0.631 ms for balanced 20, 8.394 ms for
dense 21, and 1.993 ms for restricted 26. Other checks were running concurrently;
these are host-load/warm-up-sensitive observations, not performance comparisons.
Four-day calls were 0.179–0.907 ms. No larger benchmark was run.

O(n³) arithmetic operations do not mean constant-cost arithmetic: BigInt addition
and comparison depend on bit length. Graph/bookkeeping storage is O(n²+m), while
stored weights need O(m*(m+log n+log W)) bits, approaching O(n^4) for dense graphs.
At the guard, weights alone have a conservative raw payload below about 8.4 MB,
before JS object/array overhead and temporary allocations; this is an analytical
bound, not measured heap usage. Contraction/expansion creates arrays and dense
graphs increase both edge visits and tie-bit width. Unbounded histories, exclusions
and strings further limit what the guard guarantees. Keep 128 unchanged; a future
worker/process timeout and bounded authoritative inputs should be considered in
architecture design, without partitioning away global optimality.

## Privacy and recommendation

Matching modules have no network, database, authentication, conversation or photo
access. Shared imports supply only pure validation/category constants. Demo logs
include fictional names, pairs and exclusion diagnostics; never reuse those logs
with real profiles. Pair IDs, candidate counts and safety reasons can reveal
sensitive relationship information even without conversation content.

Future minimal operational diagnostic record (recommendation only):
`roundId`, `solverVersion` (pinned upstream + local revision), `eligibleCount`,
`compatibleEdgeCount`, `pairCount`, `durationMs`, `validationStatus`,
`failureCategory` (input/encoding/solver/output/resource). Use an opaque round ID
and controlled categories; do not log raw exceptions or input snapshots. Exclude
participant identities, preferences, private conversations, photos, credentials,
tokens, individual votes and pair-level reasons from routine operational logs.

Recommend proceeding to **backend architecture design only**. Before implementation
or production approval, plan independent solver review, authoritative data/history
contracts, resource isolation, atomic/idempotent publication and privacy controls.
No production correctness, throughput or security certification follows from this
audit. No Supabase integration or scheduling is started in Phase 1.4.

## Final verification and changed files

- `npm run matching:audit`: 11 passed.
- `npm run matching:test`: 73 passed, no failures.
- `npm run matching:demo`, `matching:scenarios`, `matching:scalable`: all passed.
- Full suite with `RUN_LOCAL_PREFERENCES_DB_TESTS=0` and
  `node --test --test-concurrency=1 tests/*.test.mjs`: 202 passed, one intentionally
  skipped database test, zero failures (203 total). Password-recovery timing failure
  did not recur in this sequential run; no authentication code was changed.
- `npx tsc -b --pretty false`: passed. `npm run build`: passed; existing Vite
  warning for the 591.16 kB app chunk remains. Matching code is not in that bundle.
- `npm run lint`: passed with only the existing unused `privateClient` warning at
  `tests/rpc-security-test.mjs:43`.

Created `tests/matching-audit.test.mjs` and this review. Modified:

- `src/matching/compatibility.ts`: reject sparse exclusion/preference lists.
- `src/matching/objectives.ts`: reject truncated mates omitting incident vertices.
- `scripts/matching-oracle.mjs`: compare raw canonical ID tuples.
- `package.json`: add `matching:audit`; include it in `matching:test`.
- `src/matching/vendor/README.md`: link the provenance review.
- `docs/matching-scalable.md`, `docs/matching-scenarios.md`: link/update audit evidence.

No core algorithm, eligibility policy, fairness priorities, 128-user guard,
dependencies, product/auth/profile/preferences code, environment or database files
were changed. No migrations, real-data access, deployments, commits or pushes.
