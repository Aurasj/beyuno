// Fault injection only: keep a real solver child alive across lease revocation.
await new Promise(resolve=>setTimeout(resolve,1500))
await import('../../scripts/matching-worker-solver.mjs')
