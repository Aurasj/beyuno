import test from 'node:test'
import assert from 'node:assert/strict'
import {parseDiscoveryCommand} from '../scripts/profile-discovery-acceptance.mjs'
test('consolidated owner command rejects implicit execution, arbitrary identities and remote targets',()=>{
 parseDiscoveryCommand(['--local-synthetic-profile-discovery','acceptance'])
 for(const args of [[],['acceptance'],['--local-synthetic-profile-discovery','acceptance','user'],['--local-synthetic-profile-discovery','https://example.invalid']])assert.throws(()=>parseDiscoveryCommand(args))
})
