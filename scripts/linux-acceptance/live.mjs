// Only the reviewed Auth adapter is enrolled. Other live groups stay unavailable.
// Never load an adapter from CLI/env, an arbitrary path, or the legacy harness.
import assert from 'node:assert/strict'
import {createAuthAdapter} from './auth-adapter.mjs'
export {verifiedRuntime} from './runtime-readiness.mjs'
export const liveAdapters=Object.freeze({auth:createAuthAdapter})
export function requireLiveAdapter(group){const adapter=liveAdapters[group];assert.ok(adapter,'LIVE_ADAPTER_NOT_IMPLEMENTED');return adapter}
