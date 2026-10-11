# Matching Phase 1.1 — Small scenario validation

Historical Phase 1.1 results are retained below. The default runner now uses the [Phase 1.2 recent-history tie-break](matching-recent-history.md) and prints a replayed Phase 1.1 baseline beside the new results.

Run `npm run matching:scenarios` for both reports and `npm run matching:test` for matching tests. All input is fictional and in memory. Phase 1.3 now runs these regressions through [weighted Blossom](matching-scalable.md); compatibility rules and objective order are unchanged, and the 16-user reference remains available.

## A: difficult compatibility

Ten eligible adults produce eight reciprocal edges from real gender, age and intention preferences:

- Alex–Bianca, Alex–Carmen, Bianca–Dan: a greedy trap. Carmen accepts men only through age 31; Dan is 35. Choosing Alex–Bianca first loses a pair.
- Esme–Farah, Esme–Gale, Farah–Gale, Gale–Harper, Harper–Indigo: non-binary users with narrow overlapping age ranges create a triangle with a tail. These five have equal waiting counts, exposing the scarcity tie-break.
- Jules has no edge: Jules seeks men and casual dating, while the men seek long-term relationships. No blocks are needed to create this fixture.

Actual result: **Alex–Carmen, Bianca–Dan, Esme–Farah, Harper–Indigo**. The independent maximum is **4 pairs** (80% coverage); sorted-edge first-fit produces only **3**. Carmen, Dan and Indigo each have exactly one candidate and all receive a match. Gale has three candidates and is `not_selected_due_to_capacity`; Jules has zero and is `no_compatible_candidates`.

The selected matching serves 37 waiting days with scarcity score 67. Multiple maximum-cardinality solutions exist. The independent oracle verifies the maximum waiting total and then the best scarcity score. A test variant increases Gale's wait to 20: Gale is then served, ahead of the scarcity preference, with pair count still four. This confirms the established objective ordering rather than introducing a new policy.

The oracle (`scripts/matching-oracle.mjs`) independently enumerates disjoint edge combinations, retains all maximum-cardinality solutions and evaluates their waiting/scarcity scores. It does not call the solver, copy its vertex-subset recurrence, or use memoization. It is limited to 12 vertices and used only on small fixtures. Phase 1.4 corrected its canonical comparison to compare raw ID tuples, including IDs requiring JSON escaping. This is correctness verification, not a scaling benchmark.

## B: four daily rounds

The original 7-men/5-women fixture is reused. Each day calls the real engine, records both sides of every pair in synthetic history, resets matched users' waiting counts to zero, and increments eligible unmatched users by one. Ineligible users retain their counts. Permanent preferences and caller input remain unchanged. Snapshots are independent copies.

Newly simulated conversations are assumed expired before the next iteration. Existing `hasActiveDailyMatch` flags supplied by a fixture are never silently cleared: these users remain ineligible. No timestamp, real scheduler, consent persistence, or production expiration mechanism is implemented.

| Day | Actual / independently proven maximum | Pairs | Unmatched | Cumulative users reached |
| --- | --- | --- | --- | --- |
| 1 | 5 / 5 | Bianca–Dan; Carmen–Finn; Dora–Hugo; Emma–Ivan; Flora–Leo | Alex, Eli | 10 / 12 |
| 2 | 5 / 5 | Alex–Bianca; Carmen–Dan; Dora–Eli; Emma–Finn; Flora–Hugo | Ivan, Leo | 12 / 12 |
| 3 | 5 / 5 | Bianca–Finn; Carmen–Hugo; Dan–Dora; Emma–Leo; Flora–Ivan | Alex, Eli | 12 / 12 |
| 4 | 5 / 5 | Alex–Carmen; Bianca–Eli; Dan–Flora; Dora–Finn; Emma–Hugo | Ivan, Leo | 12 / 12 |

All rounds have 83.33% eligible coverage. No pair repeats and nobody receives two matches within a round. After day one Alex waits 2 days and Eli 3; both are selected on day two. After day two Ivan and Leo wait 1 day; both are selected on day three. After day three Alex and Eli wait 1 day; both are selected on day four. All other end-of-round counters are zero. After day four Ivan and Leo wait 1 day.

The independent oracle checks maximum cardinality, waiting totals, scarcity and deterministic ties for each day's actual graph, with previous pairs excluded. Tests derive the expected solution from the oracle rather than hardcoding the sequence above.

## What fairness does and does not demonstrate

All 12 users receive an opportunity by day two. Across four rounds, Dan, Finn and Hugo receive four opportunities each; Alex, Eli, Ivan and Leo receive two each. Each woman receives four. A comparison test retains the same initial priorities without resetting waiting counts, but still excludes past pairs: it reaches only ten users, with male opportunity totals ranging from zero to four. Updating waiting counters broadens access and narrows that range to two through four in this fixture.

This is an improvement in access, **not equal cumulative distribution**. The established policy measures waiting since the last match, not lifetime opportunity counts, and scarcity and stable IDs still influence equal-wait choices. No policy change is made. Fairness cannot manufacture compatibility: Jules remains unmatched over three additional test rounds even as the eligible waiting counter increases. No starvation guarantee, production load claim, or broader demographic conclusion follows from these small examples.

No solver bug was found. Supabase integration, migrations, real scheduling, rematches, chat, votes, photos, production monitoring, larger simulations, and UX changes remain outside Phase 1.1.
