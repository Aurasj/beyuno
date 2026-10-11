# Exact-integer Blossom core

Vendored from [mattkrick/EdmondsBlossom](https://github.com/mattkrick/EdmondsBlossom),
commit `fab7ca8505e1577b009696c038dc804cf0acbea2`, `app/blossom.js`.
MIT license retained in `LICENSE` (also covers the adapted upstream test vectors).
The upstream is a small, old JavaScript port of Joris van Rantwijk's Edmonds
maximum-weight general-graph matching implementation. It is not an actively
maintained dependency on which we rely for updates. We own this local adaptation.

Selection: the core supports odd cycles, weighted primal-dual optimization and
maximum cardinality independently of weights. Its small size permits local review.
The stock Number API cannot preserve our exact tie bits. The alternative
`daniel-sousa-me/maximum-weight-matching` is a young TypeScript port using Number
and GPL-3.0; it was not selected. No npm dependency or remote service was added.

Local changes:

- ES module export and a narrow TypeScript declaration, called only by our adapter.
- All edge weights, dual variables, slack and delta calculations use BigInt.
  Vertex indices, endpoints and labels remain Number. No conversion of weights
  back to Number. The integer half-slack invariant is checked before division.
- Fixed upstream blossom-index boundaries: `< nVertex` identifies leaves, while
  `>= nVertex` identifies a blossom, including the first allocated index.
- Declared previously implicit `b`, `path` and `v` locals for strict module scope.
- Removed commented debugging statements and unused weight variables.
- Retained the algorithm's structure and names for comparison to the pinned source.

The algorithm grows alternating forests using S (outer) and T (inner) labels,
contracts odd cycles into blossoms, updates dual variables until new tight edges
or blossom expansions become available, and augments along a discovered path.
Stages continue until no cardinality augmentation remains. `maxCardinality=true`
permits negative vertex duals; weights optimize among maximum-cardinality solutions.

`tests/matching-blossom.test.mjs` adapts all 24 integer upstream cases, including
nested contraction, relabeling, recursive expansion and augmentation. Two float
cases are deliberately omitted because floating weights are not this core's API.
Application-level tests additionally compare against two independent algorithms.
See `docs/matching-scalable.md` for guarantees, bounds and limitations.

Phase 1.4 re-fetched the pinned source and license and reviewed the local diff.
The license is unchanged and no core code changed in that phase. Normalized
source hashes, invariants, signed-weight oracle evidence and remaining risks are
recorded in [the technical review](../../../docs/matching-technical-review.md).
