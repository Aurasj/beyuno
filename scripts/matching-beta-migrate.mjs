// Explicit local-only forward application. Fingerprints never leave this process.
import assert from 'node:assert/strict'
import {readFile,readdir} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {assertLocalDocker} from './matching-worker-local-db.mjs'
import {owner,q} from './matching-synthetic-publication-fixtures.mjs'
import {photoPreservation} from './private-photo/fixtures.mjs'
export const betaMigrations=['20261019010000_matching_beta_eligibility.sql','20261019020000_matching_automation_preparation.sql','20261019030000_matching_automation_recovery_hardening.sql','20261019040000_matching_readiness_status.sql','20261019050000_matching_canonical_round_admission.sql','20261019060000_matching_release_replay_gate.sql','20261019070000_matching_beta_baseline_activation.sql','20261019080000_matching_control_fail_closed.sql','20261019090000_matching_registered_shadow_scope.sql']
export async function migrateBeta({phase,mode}) {
 if(![41,42,'hardening','readiness','canonical','replay','baseline','controls','scoped'].includes(phase)||!['rehearse','apply'].includes(mode))throw Error('explicit_local_mode_required')
 assertLocalDocker();assert.equal(execFileSync('docker',['context','show'],{encoding:'utf8'}).trim(),'desktop-linux')
 const container=JSON.parse(execFileSync('docker',['inspect','supabase_db_dating-app'],{encoding:'utf8'}))[0]
 assert.equal(container.Config.Labels['com.supabase.cli.project'],'dating-app')
 assert.ok(container.Mounts.some(m=>m.Name==='supabase_db_dating-app'&&m.Destination==='/var/lib/postgresql/data'))
 const index=phase===41?0:phase===42?1:phase==='hardening'?2:phase==='readiness'?3:phase==='canonical'?4:phase==='replay'?5:phase==='baseline'?6:phase==='controls'?7:8
 const previousCount=38+index
 assert.equal(Number(await owner('select count(*) from supabase_migrations.schema_migrations;')),previousCount)
 assert.equal(await owner('select count(*) from private.matching_shadow_scopes;'),'0','existing_fixture_requires_exact_recovery')
 const files=(await readdir('supabase/migrations')).filter(n=>n.endsWith('.sql')&&!betaMigrations.slice(index).includes(n)).sort()
 assert.equal(files.length,previousCount)
 const sources=await Promise.all(files.map(n=>readFile('supabase/migrations/'+n)))
 const oldHash=createHash('sha256').update(Buffer.concat(sources)).digest('hex')
 const before=await photoPreservation();delete before.schema;assert.equal(before.protected.users.count,6)
 const file=betaMigrations[index],sql=await readFile('supabase/migrations/'+file,'utf8')
 const ledgerSql=`select md5(string_agg(version||name||statements::text,'' order by version)) from supabase_migrations.schema_migrations where version<${q(file.slice(0,14))};`
 const ledger=await owner(ledgerSql)
 // owner()/psql() already wraps BEGIN/COMMIT. Explicit BEGIN also makes the
 // rollback boundary locally reviewable here; PostgreSQL does not nest it.
 await owner('begin;'+sql+`\ninsert into supabase_migrations.schema_migrations(version,name,statements) values(${q(file.slice(0,14))},${q(file.slice(15,-4))},array[${q(sql)}]);`+(mode==='rehearse'?'rollback;':''))
 const after=await photoPreservation();delete after.schema
 // A failed comparison reports no values, account identifiers, hashes, or SQL text.
 if(JSON.stringify(before)!==JSON.stringify(after))throw Error('protected_preservation_failed')
 if(await owner(ledgerSql)!==ledger)throw Error('old_ledger_changed')
 if(createHash('sha256').update(Buffer.concat(await Promise.all(files.map(n=>readFile('supabase/migrations/'+n))))).digest('hex')!==oldHash)throw Error('old_migration_source_changed')
 assert.equal(await owner('select not production_enabled from private.operational_boundary where singleton;'),'t')
 assert.equal(Number(await owner('select count(*) from supabase_migrations.schema_migrations;')),previousCount+(mode==='apply'?1:0))
 console.log(JSON.stringify({phase,mode,migration_count:previousCount+(mode==='apply'?1:0),protected_full_rows_equal:true,old_ledger_sources_equal:true,production_disabled:true}))
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const args=process.argv.slice(2)
 if(args.length!==3||args[0]!=='--local-beta-migration'){console.error('Explicit local migration mode required.');process.exitCode=1}
 else try{await migrateBeta({phase:['hardening','readiness','canonical','replay','baseline','controls','scoped'].includes(args[1])?args[1]:Number(args[1]),mode:args[2]})}catch(error){console.error(JSON.stringify({stage:'migration',category:/^database_[A-Z0-9]{5}$/.test(error.message)?error.message:'precondition_or_preservation_failed'}));process.exitCode=1}
}
