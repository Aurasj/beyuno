// Uses only the existing validator's ownership-checked disposable SQL callback.
// No live database, Docker, credentials, provider transport or installer adapter.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {pushMigration as candidate,approvedLedgers,ledgerRowsSql} from '../linux-dev/schema.mjs'
import {sqlLiteral as q} from '../matching-worker-local-db.mjs'
export const pushCategories=['RPC_AND_PRIVATE_BOUNDARIES','COOLDOWN_AND_VIEW_SUPPRESSION','REVOCATION_AND_NO_REPLAY','ROLLBACK_AND_EXACT_DELETION']
export function disposableUpgrade(source,migrations){
 assert.equal(createHash('sha256').update(source).digest('hex'),candidate.sha256,'P55_SOURCE_CHANGED')
 assert.equal(source.split('\ncommit;').length,2)
 const before=`do $$begin if (${ledgerRowsSql}) is distinct from ${q(JSON.stringify(approvedLedgers(migrations)[3]))}::jsonb then raise exception 'P55_START_LEDGER';end if;end$$;`
 const after=`insert into supabase_migrations.schema_migrations values(${q(candidate.version)},array[${q(source)}],${q(candidate.name)});\ndo $$begin if (${ledgerRowsSql}) is distinct from ${q(JSON.stringify(approvedLedgers(migrations)[4]))}::jsonb then raise exception 'P55_END_LEDGER';end if;end$$;`
 return source.replace('select pg_advisory_xact_lock(2101,1);',()=> 'select pg_advisory_xact_lock(2101,1);'+before).replace('\ncommit;',()=> '\n'+after+'\ncommit;')
}
export async function validate55({sql,migrations,stage}){
 stage('push55-compile-and-ledger')
 sql(disposableUpgrade(readFileSync(new URL('../../supabase/pending-migrations/'+candidate.filename,import.meta.url),'utf8'),migrations))
 stage('push55-authorization-and-transactions')
 const output=sql(readFileSync(new URL('./disposable.sql',import.meta.url),'utf8'))
 assert.ok(output.endsWith('P55_SQL_TESTS_PASSED'),'P55_TEST_ACK_MISSING')
 const tests=output.split('\n').filter(v=>/^P55_PASS_[A-Z0-9_]+$/.test(v))
 assert.deepEqual(tests,pushCategories.map(s=>'P55_PASS_'+s),'P55_TEST_CATEGORY_MISSING')
 return {candidate:candidate.sha256,tests,provider_delivery:'not_tested'}
}
