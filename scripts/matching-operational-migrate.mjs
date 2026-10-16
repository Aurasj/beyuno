// Explicit local-only additive apply. No reset, remote target, credentials or account edits.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readFile,readdir,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {assertLocalDocker} from './matching-worker-local-db.mjs'
import {owner,q} from './matching-synthetic-publication-fixtures.mjs'
import {photoPreservation} from './private-photo/fixtures.mjs'
export const operationalMigrations=['20261016010000_operational_release_authority.sql','20261016011000_operational_fairness_publication.sql']
export function parseOperationalMigration(args){
 if(args.length!==2||args[0]!=='--local-operational-migration'||!['rehearse','apply'].includes(args[1]))throw Error('explicit_local_migration_required')
 return args[1]
}
export async function operationalMigration(mode){
 if(!['rehearse','apply'].includes(mode))throw Error('explicit_local_migration_required')
 assertLocalDocker()
 assert.equal(execFileSync('docker',['context','show'],{encoding:'utf8'}).trim(),'desktop-linux')
 const c=JSON.parse(execFileSync('docker',['inspect','supabase_db_dating-app'],{encoding:'utf8'}))[0]
 assert.equal(c.Config.Labels['com.supabase.cli.project'],'dating-app')
 assert.ok(c.Mounts.some(m=>m.Type==='volume'&&m.Name==='supabase_db_dating-app'&&m.Destination==='/var/lib/postgresql/data'))
 assert.equal(await owner('select count(*) from supabase_migrations.schema_migrations;'),'36')
 assert.equal(await owner('select count(*) from private.matching_shadow_scopes;'),'0')
 const dir=new URL('../supabase/migrations/',import.meta.url)
 const oldFiles=(await readdir(dir)).filter(p=>p.endsWith('.sql')&&!operationalMigrations.includes(p)).sort()
 assert.equal(oldFiles.length,36)
 const oldOids=await owner("select string_agg(p.oid::text,',') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('public','private') and p.prokind='f';")
 async function baseline(){
  const data=await photoPreservation();delete data.schema
  return {data,sources:createHash('sha256').update(Buffer.concat(await Promise.all(oldFiles.map(p=>readFile(new URL(p,dir)))))).digest('hex'),
   ledger:await owner("select md5(string_agg(version||name||statements::text,'' order by version)) from supabase_migrations.schema_migrations where version<'20261016010000';"),
   // Renames are intentional; original bodies/configuration/ACL must be preserved.
   functions:await owner(`select md5(string_agg(prosrc||coalesce(proconfig::text,'')||coalesce(proacl::text,''),'' order by oid)) from pg_proc where oid in(${oldOids});`),
   storage:await owner("select md5(jsonb_build_object('buckets',(select jsonb_agg(to_jsonb(b) order by id) from storage.buckets b),'policies',(select jsonb_agg(to_jsonb(p) order by policyname) from pg_policies p where schemaname='storage'))::text);")}
 }
 const before=await baseline();assert.equal(before.data.protected.users.count,6)
 if(mode==='apply')await writeFile(new URL('../docs/matching-operational-baseline.json',import.meta.url),JSON.stringify(before)+'\n',{flag:'wx'})
 let sql=''
 for(const name of operationalMigrations){const source=await readFile(new URL(name,dir),'utf8');sql+=source+`\ninsert into supabase_migrations.schema_migrations(version,name,statements) values(${q(name.slice(0,14))},${q(name.slice(15,-4))},array[${q(source)}]);\n`}
 if(mode==='rehearse')sql+=await readFile(new URL('../tests/matching-operational-smoke.sql',import.meta.url),'utf8')
 await owner(sql+(mode==='rehearse'?'rollback;':''))
 assert.deepEqual(await baseline(),before,'preservation_failed')
 assert.equal(await owner('select count(*) from supabase_migrations.schema_migrations;'),mode==='apply'?'38':'36')
 console.log(JSON.stringify({mode,local_volume_verified:true,protected_full_rows_unchanged:true,old_sources_ledger_function_bodies_unchanged:true,storage_unchanged:true,migrations:mode==='apply'?38:36,production_enabled:false}))
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{await operationalMigration(parseOperationalMigration(process.argv.slice(2)))}catch{console.error('Local operational migration stopped safely.');process.exitCode=1}
}
