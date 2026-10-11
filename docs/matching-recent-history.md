# Matching Phase 1.2 — Recent opportunity fairness

Run `npm run matching:scenarios` for the difficult fixture and before/after four-day comparison, `npm run matching:demo` for the original 12-user demo, and `npm run matching:test` for all matching tests. Only synthetic in-memory data is used. Phase 1.3 preserves these results through [weighted Blossom](matching-scalable.md), with the 16-user subset solver retained as a reference.

## Objective and window

After mandatory eligibility, reciprocal preferences and exclusions build the graph, optimize lexicographically:

1. Maximize pairs.
2. Maximize total eligible waiting days served.
3. Minimize total recent match assignments among the selected users.
4. Maximize candidate scarcity score.
5. Canonical deterministic ID order.

These are strict lexicographic priorities (Phase 1.3 uses an exact bounded BigInt encoding, not a trade-off blend). The new metric cannot override waiting or cardinality. `waitingDays` still counts eligible days without a match, resetting on a match and freezing while ineligible. It is independent of recent opportunities.

`SyntheticUser.dailyMatchDays?: readonly number[]` records actual fictional assignment days, not messages, connection votes, round participation or potential matches. For simulated day `d`, count only integer days `d-7 <= assignmentDay < d`. The lower bound is inclusive; the current day and future entries are ignored; old entries expire automatically. Gaps/skipped days create no opportunities. The pure engine does not update this input.

Assignment days must be unique nonnegative safe integers (one assignment per day); malformed histories are rejected even for ineligible users. The optional third argument to `simulateMatching`/`buildCompatibilityGraph` is a nonnegative safe integer day index, required when any history is nonempty. Empty/missing histories mean zero, preserving old fixtures. The graph passes derived `recentMatchCount` values (integers 0–7) to the solver, which also validates them. Caller-supplied history is not verified production evidence; treating missing history as zero is a prototype convention, not a recommendation for production data gaps.

The daily harness appends an assignment day only when the engine actually assigns a pair, records reciprocal pair history separately, and keeps snapshot copies. Matched users reset waiting to zero; only eligible unmatched users increment waiting. Cumulative opportunities are computed from actual round results, independent of the seven-day window. No timestamps, real expiration mechanism, data persistence or scheduler is added. The comparison-only `recentFairness: false` option omits the recent signal while retaining all other priorities and constraints, reproducing Phase 1.1.

## Actual four-day comparison

Same initial population, preferences, waiting days and no-rematch rule as Phase 1.1. The original baseline was replayed rather than hardcoded in the runner.

| Day | New pairs | Unmatched | Pairs / oracle maximum | Coverage | Distinct users reached |
| --- | --- | --- | --- | --- | --- |
| 1 | Bianca–Dan; Carmen–Finn; Dora–Hugo; Emma–Ivan; Flora–Leo | Alex, Eli | 5 / 5 | 83.33% | 10 |
| 2 | Alex–Bianca; Carmen–Dan; Dora–Eli; Emma–Finn; Flora–Hugo | Ivan, Leo | 5 / 5 | 83.33% | 12 |
| 3 | Alex–Carmen; Bianca–Eli; Dan–Dora; Emma–Leo; Flora–Ivan | Finn, Hugo | 5 / 5 | 83.33% | 12 |
| 4 | Alex–Dora; Bianca–Finn; Carmen–Ivan; Eli–Flora; Emma–Hugo | Dan, Leo | 5 / 5 | 83.33% | 12 |

| User | Phase 1.1 | Phase 1.2 |
| --- | --- | --- |
| Alex | 2 | 3 |
| Dan | 4 | 3 |
| Eli | 2 | 3 |
| Finn | 4 | 3 |
| Hugo | 4 | 3 |
| Ivan | 2 | 3 |
| Leo | 2 | 2 |
| Bianca | 4 | 4 |
| Carmen | 4 | 4 |
| Dora | 4 | 4 |
| Emma | 4 | 4 |
| Flora | 4 | 4 |

The male opportunity range narrows from 2–4 to 2–3. With 20 male assignments divided among seven men, exact equality is impossible; six users receiving three and one receiving two achieves the smallest possible integer spread. Five women constitute the bottleneck in this fixture, so maximum cardinality matches every woman every day. This result improves distribution within the available compatible pool without sacrificing a pair or changing eligibility. Nobody repeats a pair or receives two matches in one round. Initially unmatched Alex and Eli still receive opportunities on day two.

The difficult scenario remains unchanged: four pairs (independent optimum) versus three greedy pairs, 80% coverage, Gale capacity-limited and Jules isolated. The original one-day demo also remains unchanged because no recent assignments are supplied.

## Independent verification and limits

The separate edge-combination brute-force oracle now minimizes recent totals between waiting and scarcity. Tests independently derive its rolling counts from raw assignment days, rather than calling the production counter. It verifies every daily maximum and each tie-break. Focused fixtures show a less-served user beating the old ID tie, recent history overriding scarcity, waiting overriding recent history, and pair count overriding all secondary metrics. Tests cover expiration, empty histories, current/future exclusions, missing days, invalid inputs, deterministic replay, ineligibility, safety and previous-pair exclusions.

No solver correctness bug was found. This is an intentional fairness refinement, not a change to compatibility. Recent counts remain subordinate to waiting and cannot guarantee an opportunity for someone with no compatible candidates. Aggregate recent counts do not optimize future schedules or guarantee long-run equal outcomes. Stable IDs still decide residual ties. No claim is made beyond the small scenarios, and no scalable solver, Supabase access, migrations, production matching, UX changes, rematches or scheduling are included.
