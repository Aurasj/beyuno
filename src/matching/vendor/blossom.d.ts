/** Internal core: validated integer vertex indices and exact integer weights only. */
export default function blossom(edges: readonly (readonly [number, number, bigint])[], maxCardinality?: boolean): number[]
