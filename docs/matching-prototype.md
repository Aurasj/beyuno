# Smart Fair Matching — Phase 1

This is a development-only, in-memory simulation. Nothing imports the matcher from the application router or UI. It has no Supabase client, network requests, database migrations, clock, persistence, or production jobs. Names and data in the demo are fictional. Running it does not publish matches or alter preferences.

## Run

From the repository root with existing dependencies installed:

```sh
npm run matching:demo
npm run matching:test
npm run matching:scenarios
npm run matching:scalable
```

The demo uses the project's existing TypeScript test loader (`tests/load-ts.mjs`), so no new dependency or generated build output is needed. The engine lives in `src/matching` so the existing TypeScript build checks it. It is not imported into the production application bundle.

## Input and compatibility

`simulateMatching(users, roundId)` takes explicit synthetic facts and returns pair IDs, unmatched diagnostics, coverage, and fairness totals. Caller-provided flags are fixtures, not authorization or proof of production eligibility. Valid input is checked before solving. Invalid preferences, nonintegral ages, duplicate IDs, invalid consent payloads, and invalid waiting counts cause errors rather than partial, misleading results. An otherwise valid minor is ineligible. Synthetic ages are whole numbers from 0–120; ages below 18 cannot participate. Preference ranges use the existing 18–120 bounds.

Eligibility requires adult age, completed onboarding, a valid completed permanent preference record, active matching, no active temporary daily match, and no mandatory safety exclusion. There is no geographical filter. The graph contains only eligible users.

An edge requires reciprocal gender selection, reciprocal inclusive effective age ranges, and compatible intentions. Either user's block, permanent connection, or previous-match record removes the edge. These lists may refer to fictional users outside the supplied pool; exclusions are checked on both sides even if only one side supplies the record.

The stored categories are reused exactly: `man`, `woman`, `non_binary`, `self_describe`, `prefer_not_to_say`. The prototype treats the last two solely as explicitly selected categories, as approved for this phase. No custom gender description is read or inferred. Multi-category selections, same-gender matches, and general non-bipartite graphs are supported.

Long-term/long-term and casual/casual are compatible. `figuring_out` is compatible with all three intentions. Long-term/casual requires both users' explicit temporary approval for this exact `roundId`; missing, false, or another round's consent does not grant flexibility.

An age override similarly requires explicit approval for this round and a valid range. It replaces only that user's effective range for this call; the other user's age requirements still apply. Permanent input objects are never mutated. Unapproved or other-round valid overrides are ignored; malformed overrides are rejected. Round IDs are caller-supplied labels, not timestamps or an implemented expiration mechanism.

## Exact algorithm and limit

Phase 1.3 now uses an exact weighted Blossom primary solver with a **128 total input user** safety guard. The original subset solver below remains a development reference capped at 16 vertices. See [Phase 1.3](matching-scalable.md) for architecture, exact weight bounds and scalable fixtures; no production matching is enabled.

`compatibility.ts` constructs the graph. `solver.ts` operates only on vertex IDs, waiting counts, and undirected edges, as the preserved reference; `scalable-solver.ts` is now the primary path. `engine.ts` combines the solution with diagnostics; `demo-fixture.ts` supplies the separate 12-user scenario.

For each remaining-vertex bitmask, choose its smallest-ID vertex. Enumerate leaving that vertex unmatched and pairing it with each remaining neighbor. Recursively solve the remainder, memoizing by mask. Every matching belongs to exactly one of those branches, so taking the best branch yields an exact maximum-cardinality result. It does not assume a bipartition and handles odd cycles. The memoized scores and pair lists give conservative bounds of O(n² × 2ⁿ) time and O(n × 2ⁿ) memory for this implementation. No large-pool benchmarks were run.

Solutions are compared lexicographically:

1. Largest number of pairs. No secondary score can sacrifice a pair.
2. Largest sum of waiting days among matched users. This favors total waiting time served, not a guarantee that the single longest-waiting person always wins.
3. Smallest sum of prior seven-day daily match assignment counts among matched users (added in Phase 1.2). Counts are derived from optional `dailyMatchDays` using the optional third `dayIndex` argument to `simulateMatching` and `buildCompatibilityGraph`. Only days in `[dayIndex - 7, dayIndex)` count. Missing/empty histories count as zero, retaining legacy fixture behavior. Nonempty histories require an explicit day index.
4. Largest sum of `eligibleVertexCount - compatibleDegree` among matched users. For equal coverage, waiting and recent-opportunity totals this favors people with fewer alternatives. Degrees come from the full compatible graph, not the recursive remainder. All weights are integers.
5. Lexicographically smallest canonical ID-pair list, using locale-independent string ordering. Names and original input order do not affect the solution.

Fairness in the engine is a single-round tie-break. The [Phase 1.1 scenarios](matching-scenarios.md) established the baseline; [Phase 1.2](matching-recent-history.md) adds recent assignments to its in-memory simulation. There is no persistent state, starvation guarantee, or production fairness scheduler. Stable-ID tie-breaking is reproducible but may repeatedly favor the same IDs when every other score ties.

## Diagnostics and demonstration

Coverage is matched eligible users / all eligible users, including eligible people with zero edges; it is zero for an empty eligible pool. Ineligible people are excluded from the denominator but included in unmatched output.

- `ineligible`: failed an eligibility flag or adult-age requirement.
- `excluded_by_safety_rule`: explicitly safety-excluded, taking precedence over other eligibility failures.
- `no_compatible_candidates`: eligible, but no edges remain after all reciprocal requirements and pair exclusions. This can include someone whose only otherwise compatible candidate blocked them; it does not imply a user-wide safety ban.
- `not_selected_due_to_capacity`: eligible with at least one edge, but all available capacity was allocated in the chosen optimal solution.

The 7-men/5-women demo permits only cross-category edges, has overlapping ages and long-term intentions, and no exclusions. Five pairs is the mathematical upper bound. Different waiting counts select the five longer-waiting men, leaving Alex (1 day) and Eli (2 days) unmatched. The returned result is computed, not hardcoded.

The Alex/Bianca/Carmen/Dan test constructs actual preferences producing exactly Alex–Bianca, Alex–Carmen, and Dan–Bianca edges. A first-edge greedy baseline produces one pair; the solver returns Alex–Carmen and Bianca–Dan. Additional verification independently enumerates edge subsets for every graph on four vertices, plus an odd-cycle example with six vertices. These are correctness fixtures, not scale simulations.

## Deferred production requirements

Previously matched pairs are completely excluded in this phase. Future exceptional rematches require at least 30 days, no blocks or existing connections, at most one second-chance rematch per pair, preference for new compatible candidates, and permission from both users. The eventual second-chances setting defaults ON and must be clearly disclosed; this prototype introduces no such setting or consent store.

The approved future schedule is a **19:55 Europe/Bucharest cutoff** and **20:00 target publication**. Implement timezone/DST-aware scheduling later. Delayed publication must retain a full 24-hour conversation period, and users must never hold overlapping active temporary matches. Production integration must resolve how delayed rounds interact with subsequent cutoffs and temporary consent expiration without shortening the conversation or carrying expired consent forward.

Temporary consent must remain separate from permanent preferences and expire after its matching day. This prototype scopes overrides by a supplied round ID only; it does not implement a clock, daily expiration, or consent persistence. Future jobs must be observable, recoverable and idempotent, with concurrency control and server-verified eligibility. Scheduling, rematch selection, ranking infrastructure, multi-day fairness, chat, votes, photo revelation, real matches, database integration, and larger simulations are deliberately postponed.

For safe regression tests, run `node --test tests/*.test.mjs` with `RUN_LOCAL_PREFERENCES_DB_TESTS` unset or `0`. The opt-in database test and legacy credential-dependent database scripts are not part of this synthetic-only task.
