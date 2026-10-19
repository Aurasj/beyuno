// Explicit local-only additive migration. Aggregate fingerprints stay in memory.
import assert from 'node:assert/strict'
import {readFile,readdir} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {assertLocalDocker} from './matching-worker-local-db.mjs'
import {owner,q} from './matching-synthetic-publication-fixtures.mjs'
import {photoPreservation} from './private-photo/fixtures.mjs'
export const safetyMigration='20261020010000_safety_reporting_moderation.sql'
const migrations=[safetyMigration,'20261020011000_safety_appeal_alias.sql','20261020012000_safety_controls_and_history.sql','20261020013000_safety_staff_operations.sql']
export async function migrateSafety(mode,file=safetyMigration){
 if(!['rehearse','apply'].includes(mode))throw Error('explicit_local_mode_required')
 const position=migrations.indexOf(file);assert.ok(position>=0,'reviewed_migration_required')
 const previous=47+position,version=file.slice(0,14),name=file.slice(15,-4)
 assertLocalDocker();assert.equal(execFileSync('docker',['context','show'],{encoding:'utf8'}).trim(),'desktop-linux')
 const db=JSON.parse(execFileSync('docker',['inspect','supabase_db_dating-app'],{encoding:'utf8'}))[0]
 assert.equal(db.Config.Labels['com.supabase.cli.project'],'dating-app')
 assert.ok(db.Mounts.some(m=>m.Name==='supabase_db_dating-app'&&m.Destination==='/var/lib/postgresql/data'))
 assert.equal(await owner('select count(*) from supabase_migrations.schema_migrations;'),String(previous))
 assert.equal(await owner('select count(*) from private.matching_shadow_scopes;'),'0')
 const before=await photoPreservation();delete before.schema;assert.equal(before.protected.users.count,6)
 const old=(await readdir('supabase/migrations')).filter(f=>f.endsWith('.sql')&&f<file).sort();assert.equal(old.length,previous)
 const hash=async()=>createHash('sha256').update(Buffer.concat(await Promise.all(old.map(f=>readFile('supabase/migrations/'+f))))).digest('hex')
 const sources=await hash(),ledgerSql=`select md5(string_agg(version||name||statements::text,'' order by version)) from supabase_migrations.schema_migrations where version<${q(version)};`,ledger=await owner(ledgerSql)
 const sql=await readFile('supabase/migrations/'+file,'utf8')
 await owner('begin;'+sql+`\ninsert into supabase_migrations.schema_migrations(version,name,statements) values(${q(version)},${q(name)},array[${q(sql)}]);`+(mode==='rehearse'?'rollback;':''))
 const after=await photoPreservation();delete after.schema
 if(JSON.stringify(before)!==JSON.stringify(after))throw Error('protected_preservation_failed')
 assert.equal(await hash(),sources);assert.equal(await owner(ledgerSql),ledger)
 assert.equal(await owner('select not production_enabled from private.operational_boundary;'),'t')
 console.log(JSON.stringify({mode,migrations:previous+(mode==='apply'?1:0),protected_full_rows_equal:true,old_ledger_sources_equal:true,production_enabled:false}))
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{if(![4,5].includes(process.argv.length)||process.argv[2]!=='--local-safety-migration')throw Error('explicit_mode_required');await migrateSafety(process.argv[3],process.argv[4])}
 catch(e){console.error(JSON.stringify({stage:'safety_migration',category:/^database_[A-Z0-9]{5}$/.test(e.message)?e.message:'precondition_or_preservation_failed'}));process.exitCode=1}
}
