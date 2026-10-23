// Offline only. Construction/imports must not contact Docker or PostgreSQL.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {upgradeSql,installedFunctionsSql,marker,routines} from '../scripts/disclosure-notice/upgrade.mjs'
import {notice53UpgradeDiagnostics} from '../scripts/validate-privacy-disposable.mjs'
import {upgradeOperations} from '../scripts/disclosure-notice/upgrade.mjs'
import {sqlLiteral as q} from '../scripts/matching-worker-local-db.mjs'
import {approvedLedgers,noticeMigration} from '../scripts/linux-dev/schema.mjs'
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
const source=read('supabase/pending-migrations/'+noticeMigration.filename)
const original=read('supabase/migrations/20261015040000_informed_disclosure_enrollment.sql')
const migrations=Object.keys(JSON.parse(read('scripts/linux-fresh/migrations.json'))).map(name=>({name}))
const sql=upgradeSql(source,migrations,original)
test('exact candidate and complete pinned prior function bodies required',()=>{
 assert.throws(()=>upgradeSql(source+' ',migrations,original),/P53_SOURCE_CHANGED/)
 assert.throws(()=>upgradeSql(source,migrations,original.replace('function private.disclosure_revision_at','function private.wrong')),/P53_ORIGINAL_FUNCTION_MISSING/)
 assert.ok(sql.includes(original.match(/create function private.disclosure_notice\(\)[\s\S]*?as \$\$([\s\S]*?)\$\$;/)[1].replaceAll("'","''")))
 for(const name of routines)assert.ok(sql.includes('private.'+name))
})
test('source stored byte-for-byte once with candidate and ledger inside one transaction',()=>{
 assert.equal(sql.split('ARRAY['+q(source)+']::text[]').length,2)
 assert.ok(sql.startsWith(source.slice(0,source.indexOf('select pg_advisory')).replace('\nbegin;\n','\nbegin isolation level serializable;\n')))
 assert.ok(sql.endsWith(`commit;\nselect '${marker}';\n`))
 assert.ok(sql.indexOf('P53_PRESERVATION')<sql.lastIndexOf('commit;'))
 for(const state of [1,2])assert.ok(sql.includes(q(JSON.stringify(approvedLedgers(migrations)[state]))))
})
test('full existing data including deletion ledgers and routine security preserved under serializable snapshot',()=>{
 assert.match(sql,/begin isolation level serializable;/)
 assert.match(sql,/current_setting\('transaction_isolation'\)<>'serializable'/)
 assert.doesNotMatch(sql,/LOCK TABLE|TABLE_WRITE_EXCLUSION_LOCKS/)
 assert.match(sql,/set local lock_timeout='5s'/)
 assert.match(sql,/n\.nspname IN\('auth','storage','public','private'\)/)
 assert.doesNotMatch(sql,/relname (?:not )?in\('account_deletions'/i)
 assert.match(sql,/to_jsonb\(p\)-'prosrc'/)
 for(const check of ['proowner','prosecdef','provolatile','proconfig','aclexplode','P53_START_LEDGER','P53_START_FUNCTIONS','P53_INSTALLED_FUNCTIONS','P53_SEALS'])assert.ok(sql.includes(check))
 assert.doesNotMatch(sql,/get_profile_disclosure_notice\(|enroll_profile_disclosure\(/)
})
test('post-install read-only verification includes all exact function bodies and permissions',()=>{
 const guard=installedFunctionsSql(source)
 assert.ok(guard.includes(q(source.match(/as \$body\$([\s\S]*?)\$body\$;/)[1])))
 const installer=read('scripts/disclosure-notice/install.mjs')
 assert.match(installer,/begin read only;/);assert.match(installer,/installedFunctionsSql\(source\)/)
 assert.match(installer,/assertReceipts\(docker.identity\)/);assert.match(installer,/inspectFresh\(\)/)
 assert.match(installer,/r\.status===0/);assert.match(installer,/\.at\(-1\),expected/)
 assert.doesNotMatch(installer,/writeFile|readRecord|unlink|cleanup|console\.(?:log|error)\(r\./)
})
test('disposable extension uses existing verified fresh-container dispatch and exact ownership cleanup',()=>{
 const runner=read('scripts/validate-privacy-disposable.mjs')
 assert.match(runner,/sql\(upgradeSql\(/)
 assert.match(runner,/notice53-enrollment-and-authorization/)
 assert.match(runner,/m\.notice53=\{candidate:noticeMigration.sha256/)
 assert.match(runner,/finally\{try\{cleanup\(path\)/)
 const before=read('scripts/disclosure-notice/disposable-before.sql'),after=read('scripts/disclosure-notice/disposable-after.sql')
 for(const id of ['V1_ROWS_UNCHANGED','EVENTS_UNCHANGED','RECEIPTS_UNCHANGED','ELIGIBILITY_AND_CUTOFF','NO_REVIVAL','DELETION_RETAINED','OLD_VERSION_REJECTED','OLD_TOKEN_REJECTED','AFFIRMATION_REQUIRED','EXACT_TOKEN_REQUIRED','TOKEN_REUSE_REJECTED'])assert.ok(after.includes(id))
 assert.match(before,/revoke_profile_disclosure_enrollment/)
 assert.doesNotMatch(before+after,/beyuno-linux-fresh|56321|beta_initialize_clean|delete from|truncate|storage\.objects/)
})

test('upgrade phase markers separate snapshots, candidate DDL and ledger operations',()=>{
 const names=['ADVISORY_GATE','PRECONDITIONS','SNAPSHOT_DEFINITION','BEFORE_SNAPSHOT','CANDIDATE_FUNCTIONS','POSTCONDITIONS','LEDGER_INSERT','LEDGER_VERIFY','COMMIT']
 let previous=-1
 for(const name of names){const index=sql.indexOf(`select 'P53_OP_${name}';`);assert.ok(index>previous,name);previous=index}
 assert.ok(sql.indexOf('P53_OP_CANDIDATE_FUNCTIONS')<sql.indexOf('create or replace function private.disclosure_notice_version'))
 assert.doesNotMatch(sql,/\b(?:GRANT|ALTER ROLE|SET ROLE)\b/)
 assert.doesNotMatch(sql,/MESSAGE\s*=\s*(?:SQLERRM|t\.)/i)
})

test('historical native lock denial reports only fixed operation, permission and schema identifiers',()=>{
 for(const schema of ['AUTH','STORAGE','PUBLIC','PRIVATE']){
  const result=notice53UpgradeDiagnostics({stdout:'private output\nP53_OP_TABLE_WRITE_EXCLUSION_LOCKS\n',stderr:`ERROR:  42501: P53_TABLE_LOCK_PERMISSION\nDETAIL:  P53_SCHEMA_${schema}\nCONTEXT: private table and secret\n`})
  assert.deepEqual(result,{operation:'P53_OP_TABLE_WRITE_EXCLUSION_LOCKS',failure:'P53_TABLE_LOCK_PERMISSION',schema:'P53_SCHEMA_'+schema})
 }
 assert.deepEqual(notice53UpgradeDiagnostics({stdout:'P53_OP_TABLE_WRITE_EXCLUSION_LOCKS',stderr:'psql:<stdin>:72: ERROR:  42501: P53_TABLE_LOCK_PERMISSION\nDETAIL:  private-table-secret\n'}),{operation:'P53_OP_TABLE_WRITE_EXCLUSION_LOCKS',failure:'P53_TABLE_LOCK_PERMISSION'})
})
test('every upgrade boundary reports the last reached phase without inventing completion',()=>{
 for(let i=0;i<upgradeOperations.length;i++){
  const phases=upgradeOperations.slice(0,i+1).map(n=>'P53_OP_'+n)
  assert.deepEqual(notice53UpgradeDiagnostics({stdout:phases.join('\n'),stderr:'ERROR:  42501: permission denied for private-table'}),{operation:phases.at(-1)})
 }
})
test('missing markers, unknown markers and forged permission messages fail sanitized',()=>{
 for(const error of [undefined,{}, {stdout:'P53_OP_UNKNOWN',stderr:'password=SECRET'}])assert.deepEqual(notice53UpgradeDiagnostics(error),{operation:'not_reached'})
 for(const error of [
  {stdout:'P53_OP_BEFORE_SNAPSHOT',stderr:'ERROR:  42501: P53_TABLE_LOCK_PERMISSION'},
  {stdout:'P53_OP_TABLE_WRITE_EXCLUSION_LOCKS',stderr:'ERROR:  P0001: P53_TABLE_LOCK_PERMISSION'},
  {stdout:'P53_OP_TABLE_WRITE_EXCLUSION_LOCKS',stderr:'ERROR:  42501: P53_TABLE_LOCK_PERMISSION injected'},
 ]){
  const result=notice53UpgradeDiagnostics(error)
  assert.deepEqual(Object.keys(result),['operation']);assert.ok(!JSON.stringify(result).includes('SECRET'))
 }
})

test('serializable isolation precedes the first statement and never hides own writes',()=>{
 const begin=sql.indexOf('begin isolation level serializable;')
 const firstQuery=sql.indexOf("select 'P53_OP_ADVISORY_GATE'")
 assert.ok(begin>=0&&begin<firstQuery)
 assert.equal(sql.slice(0,begin).match(/^[^\n]*\b(?:select|perform)\b/gmi),null)
 assert.match(sql,/pg_temp\.p53_snapshot\(\) IS DISTINCT FROM/)
 assert.doesNotMatch(sql,/^(?:SET TRANSACTION|SET ROLE|GRANT|ALTER ROLE)\b|REPEATABLE READ|READ COMMITTED|DEFERRABLE|row_security\s*=\s*off/mi)
 assert.ok(sql.indexOf('P53_PRESERVATION')<sql.indexOf("select 'P53_OP_COMMIT'"))
 // The exact original, unmodified BEGIN remains in the stored source only.
 assert.equal(sql.split('ARRAY['+q(source)+']::text[]').length,2)
})
