// Read-only final audit, not another acceptance test or setup/mutation command.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {existingReadOnly,guardResources,evidence,reviewCompose} from './io.mjs'
reviewCompose()
const environment=JSON.parse(await readFile(new URL('./environment.json',import.meta.url),'utf8'))
const after=await existingReadOnly(),resources=guardResources({stopped:true})
assert.deepEqual(JSON.parse(JSON.stringify(after)),environment.baseline)
assert.equal(resources.running,false)
await evidence('preservation.json',{before:environment.baseline.database,after:after.database,container_identities_unchanged:true,resources,production_release_enabled:false})
console.log(JSON.stringify({existing_accounts:after.database.fingerprints.users.count,migrations:after.database.ledger.length,private_functions:after.database.fingerprints.private_functions.count,protected_fingerprints_equal:true,lab_running:false,production_release_enabled:false}))
