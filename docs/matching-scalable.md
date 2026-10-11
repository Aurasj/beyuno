# Smart Fair Matching Phase 1.3

Follow-up: [Phase 1.4 technical review](matching-technical-review.md) records the
audit, validation fixes, provenance hashes and current verification results.

Synthetic, in-memory developer tooling only. No database access, app pages,
scheduler, persistent matches or remote optimization service. Existing reciprocal
compatibility, eligibility, history and unmatched diagnostics are unchanged.

Run `npm run matching:scalable`, `npm run matching:demo`,
`npm run matching:scenarios` and `npm run matching:test`.

## Architecture and algorithm

`compatibility.ts` applies business rules once. `graph.ts` validates and canonicalizes
the resulting graph. `objectives.ts` encodes fairness and validates/scores the mate
array. `scalable-solver.ts` is the replaceable adapter to the vendored Edmonds
weighted Blossom core. `engine.ts` attaches existing diagnostics. The original
subset solver in `solver.ts` remains available, limited to 16 vertices, and shares
graph validation but keeps its independent objective comparison and search.

The primary path now uses maximum-weight, maximum-cardinality matching on general
undirected graphs, including odd cycles and arbitrary reciprocal gender categories.
No greedy approximation or bipartition is used. The core's `maxCardinality=true`
mode maximizes cardinality first, then exact total weight. The pinned MIT source,
selection assessment and local corrections are documented in
[the vendor notes](../src/matching/vendor/README.md). No installed dependency changed.

## Exact objective encoding

Let n be eligible vertices, m compatible edges, k matched vertices, W their waiting
sum, R their recent-assignment sum and S their scarcity sum. Every selected vertex
has scarcity `n - fullGraphDegree`. Recent counts are validated integers 0..7;
waiting values are nonnegative safe integers and their entire pool sum must also
be at most `Number.MAX_SAFE_INTEGER` (2^53-1). This preserves exact numeric output
scores; all optimization arithmetic uses BigInt from the outset.

Sort vertices and canonical edges by locale-independent ID comparison. For edge
rank r (zero based), assign tie bit `2^(m-1-r)`. Let T be the sum of selected bits.
Define B = 2^m, C = (n²+1)B and D = (7n+1)C. Each edge (i,j) has weight:

```
(wait[i] + wait[j]) * D
+ (14 - recent[i] - recent[j]) * C
+ (scarcity[i] + scarcity[j]) * B
+ 2^(m-1-r)
```

The matching's total weight is `W*D + (7k-R)*C + S*B + T`.
Bounds: `0 <= T < B`, `0 <= S <= n²`, `0 <= 7k-R <= 7n`.
Consequently `S*B+T < C`, and `(7k-R)*C+S*B+T < D`.
One extra waiting day beats every lower objective combined; one fewer recent
assignment beats every scarcity/tie difference; one scarcity point beats all tie
bits. Since maximum cardinality fixes k, maximizing `7k-R` exactly minimizes R.
Cardinality remains the algorithm's separate first priority regardless of weight.

At the earliest edge where two equal-size matchings differ, that edge's bit exceeds
the sum of every later bit. Maximizing T therefore selects the lexicographically
smallest sorted canonical pair list, exactly matching the original tie policy.
It is not merely deterministic edge traversal. Binary magnitudes are large, but
their representation has polynomial length: m + O(log n + log W) bits.
All dual/slack calculations remain BigInt, including checked exact division by two.
No overflow, floating rounding, epsilon comparisons or approximate weight scaling.

The adapter rejects non-mutual mates, invalid indices, self-pairs and incompatible
edges before returning results. Mutual mate validation implies no duplicate user
assignments. Returned objective scores are recomputed from original graph values.

## Certificates and regression results

| Fixture | Eligible | Edges | Pairs | Coverage | Waiting / recent / scarcity |
| --- | ---: | ---: | ---: | ---: | --- |
| A: original | 12 | 35 | 5 | 83.33% | 54 / 0 / 60 |
| B: difficult | 10 | 8 | 4 | 80% | 37 / 0 / 67 |
| D: balanced | 20 | 100 | 10 | 100% | 190 / 0 / 200 |
| E: fully compatible | 21 | 210 | 10 | 95.24% | 210 / 0 / 20 |
| F: restricted | 26 | 126 | 12 | 92.31% | 157 / 0 / 375 |

A and B match the subset reference and independent edge-combination oracle on all
scores and exact pairs. Gale remains capacity-limited; Jules remains isolated.
The three single-candidate users all match. Four-day regression C still forms five
pairs each day, reaches all 12 users by day two, never repeats a pair, and exactly
reproduces Phase 1.2 pairs and scores. Alex, Dan, Eli, Finn, Hugo and Ivan each
receive three assignments; Leo receives two; each woman receives four. Waiting
and seven-day histories retain their existing behavior and tests.

D attains the absolute bound floor(20/2)=10. E is a complete general graph, attains
floor(21/2)=10, and leaves only fictional-00 (zero waiting days) unmatched, serving
all 210 available waiting days. F combines the difficult ten-person graph with
16 older adults spanning all five gender categories, explicit reciprocal category
choices, a separate age band and flexible intentions. A block and a prior match
remove two edges. Components are independently traversed in the test: sizes
4,5,1,16 give upper bound 2+2+0+8=12. The valid returned matching attains 12, proving
maximum cardinality without trusting the solver for its upper bound. Larger
fixtures' full fairness is guaranteed by the encoding/algorithm, not exhaustively
enumerated. Pair lists are computed, not hardcoded.

Cross-validation covers all 64 four-vertex edge sets and 64 reproducibly seeded
3–8 vertex sparse/dense graphs using the subset solver AND independent oracle,
including full scores and canonical pairs under reversed inputs. Dense 12-vertex
graphs test >53 tie bits; a complete 16-vertex graph uses the subset reference.
Near-MAX_SAFE_INTEGER waits test exact priority separation. Explicit triangles and
a triangle with three stems exercise non-bipartite behavior. 24 adapted upstream
core cases cover nested blossoms, expansion and augmentation with exact integers.
Existing eligibility, one-way preference, safety, history and diagnostics tests
continue to execute through the new primary path.

## Complexity and practical limits

Weighted Blossom uses O(n³) arithmetic operations, with graph/bookkeeping storage
O(n²+m). Exact arithmetic has nonconstant bit cost. Edge weights need
O(m*(m+log n+log W)) bits in this encoding; in dense graphs this can approach
O(n^4) bits. BigInt comparisons/additions and m-dependent tie precision mean runtime
depends on both vertex and edge counts. Compatibility construction visits O(n²)
pairs, plus preference/history validation. No arbitrary batching sacrifices the
global optimum.

An explicit 128-total-input-user guard (including ineligible users) bounds this
prototype's allocation; direct solver calls enforce 128 vertices. Thus m<=8128,
with weights roughly <=8210 bits at maximum validated waiting totals. This guard
is a conservative resource limit, not a measured throughput promise. The reference
solver remains exponential and capped at 16; the independent oracle remains capped
at 12 and is used only for small verification. Only fixtures through 26 users have
been timed. The synchronous solver may block its caller; no UI imports it.

The vendored core is old and locally maintained; regression tests and reference
comparisons provide evidence, not a machine-checked correctness proof. Further
independent algorithm review and performance evaluation are appropriate before
production use. No claim is made for 1,000 or 100,000 users, future-day optimality,
starvation freedom or demographic fairness. Phase 1.3 stops here.

## Verification record (2026-10-12)

All three demo commands passed. One local run measured solver calls (including
encoding and validation, excluding module loading and compatibility construction):
A 3.870 ms; B 0.547 ms; C days 1–4 0.332, 0.311, 0.275, 1.000 ms;
D 0.674 ms; E 8.610 ms; F 1.366 ms. These are single-run observations with
warm-up/host-load variation, not comparative benchmarks or capacity guarantees.

- Matching tests: 62 passed, zero failures.
- Full suite: `RUN_LOCAL_PREFERENCES_DB_TESTS=0 node --test --test-concurrency=1 tests/*.test.mjs`:
  191 passed, one opt-in database test skipped, zero failures (192 total).
- `npx tsc -b --pretty false`: passed after fixing readonly assignments in the new fixtures.
- `npm run build`: passed; existing 591.16 kB application chunk warning (>500 kB).
- `npm run lint`: passed with the existing unused `privateClient` warning at
  `tests/rpc-security-test.mjs:43`. No new lint warnings.

No auth/recovery or other product code was changed to obtain passing tests.
No database tests, Supabase commands, deployments, commits or pushes were run.

## File inventory for this phase

Created:

- `src/matching/graph.ts`, `objectives.ts`, `scalable-solver.ts`, `scalable-fixtures.ts`.
- `src/matching/vendor/blossom.js`, `blossom.d.ts`, `LICENSE`, `README.md`.
- `scripts/matching-scalable.mjs`.
- `tests/matching-scalable.test.mjs`, `tests/matching-blossom.test.mjs`.
- `docs/matching-scalable.md`.

Modified:

- `src/matching/solver.ts`: retains subset search; shares graph preparation.
- `src/matching/compatibility.ts`: uses the new total-pool guard.
- `src/matching/engine.ts`: routes optimization through the new adapter.
- `tests/load-ts.mjs`: handles explicitly suffixed JavaScript imports.
- `tests/matching.test.mjs`, `tests/matching-scenarios.test.mjs`: distinguish
  the new primary limit from the unchanged exact-reference limit.
- `package.json`: adds scalable demo and includes both new matching test files.
- `docs/matching-prototype.md`, `matching-scenarios.md`, `matching-recent-history.md`:
  point historical descriptions to the current solver and guard.
