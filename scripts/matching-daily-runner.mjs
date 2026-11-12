// Preserve the local runner API; hosted functions supply environment-neutral ports.
import {solverDigest} from './matching-shadow-precomputation.mjs'
import {decodeOperationalManifest} from './matching-operational.mjs'
import {iterateMatching} from './matching-iteration.mjs'
export function runDailyIteration(options){return iterateMatching({...options,identity:solverDigest,decode:decodeOperationalManifest})}
