import test from 'node:test'
import assert from 'node:assert/strict'
import {parseBetaAcceptance} from '../scripts/beyuno-beta-acceptance.mjs'
import {pureTests,databaseTests,mediaTests,browserTests} from '../scripts/matching-beta-checks.mjs'
import {migrateBeta} from '../scripts/matching-beta-migrate.mjs'
test('one owner acceptance requires the exact synthetic-only command',()=>{
 assert.doesNotThrow(()=>parseBetaAcceptance(['--local-synthetic-beta','acceptance']))
 for(const args of [[],['acceptance'],['--local-synthetic-beta','acceptance','--user','private'],['--local-synthetic-beta','acceptance','https://cloud.invalid']])assert.throws(()=>parseBetaAcceptance(args))
})
test('reviewed inventories exclude developer-account legacy scripts and have no duplicates',()=>{
 const inventory=[...pureTests,...databaseTests,...mediaTests,...browserTests]
 assert.equal(new Set(inventory).size,inventory.length)
 for(const name of ['rls-test','rpc-security-test','onboarding-test','age-test','protected-fields-test'])assert.equal(inventory.some(p=>p===`tests/${name}.mjs`),false)
 assert.equal(databaseTests.includes('tests/matching-snapshots-db.test.mjs'),false)
 assert.equal(pureTests.some(p=>p==='tests/private-photo-local.test.mjs'),false)
})
test('invalid migration modes fail before accessing Docker or the database',async()=>{
 await assert.rejects(migrateBeta({phase:41,mode:'reset'}),/explicit_local_mode_required/)
 await assert.rejects(migrateBeta({phase:99,mode:'apply'}),/explicit_local_mode_required/)
})
