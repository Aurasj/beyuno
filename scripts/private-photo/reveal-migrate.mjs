// Explicit local-only additive migrations, with rollback rehearsal and preservation.
import assert from 'node:assert/strict'
import {readFile,readdir,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {assertLocalDocker} from '../matching-worker-local-db.mjs'
import {owner,q} from '../matching-synthetic-publication-fixtures.mjs'
import {photoPreservation} from './fixtures.mjs'
const [phase,mode,...extra]=process.argv.slice(2)
const options={photos:['20261015070000','bilateral_photo_reveal',33],connections:['20261015080000','connection_ui_contract',34],fence:['20261015090000','photo_approval_observation_fence',35]}
assert.ok(options[phase]&&['rehearse','apply'].includes(mode)&&!extra.length,'explicit_local_migration_required')
assertLocalDocker();assert.equal(execFileSync('docker',['context','show'],{encoding:'utf8'}).trim(),'desktop-linux')
const c=JSON.parse(execFileSync('docker',['inspect','supabase_db_dating-app'],{encoding:'utf8'}))[0]
assert.equal(c.Config.Labels['com.supabase.cli.project'],'dating-app')
assert.ok(c.Mounts.some(m=>m.Type==='volume'&&m.Name==='supabase_db_dating-app'&&m.Destination==='/var/lib/postgresql/data'))
const [version,name,count]=options[phase],dir=new URL('../../supabase/migrations/',import.meta.url)
const source=await readFile(new URL(`${version}_${name}.sql`,dir),'utf8')
assert.equal(await owner('select count(*) from supabase_migrations.schema_migrations;'),String(count))
assert.equal(await owner("select (select count(*) from private.matching_shadow_scopes)+(select count(*) from private.photo_operations where state in('pending','cleanup','aborting'));"),'0','unfinished_operations_stop')
const oids=await owner("select string_agg(p.oid::text,',') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('public','private') and p.prokind='f'"+(phase==='fence'?" and p.oid<>'public.get_conversation_photo_approval(uuid)'::regprocedure":"")+';')
async function baseline(){
 const files=(await readdir(dir)).filter(f=>f.endsWith('.sql')&&f.slice(0,14)<version).sort();assert.equal(files.length,count)
 const data=await photoPreservation();delete data.schema
 return {data,sources:createHash('sha256').update(Buffer.concat(await Promise.all(files.map(f=>readFile(new URL(f,dir)))))).digest('hex'),
 ledger:await owner(`select md5(string_agg(version||name||statements::text,'' order by version)) from supabase_migrations.schema_migrations where version<${q(version)};`),
 functions:await owner(`select md5(string_agg(pg_get_functiondef(p.oid),'' order by p.oid)) from pg_proc p where p.oid in(${oids});`),
 storage:await owner("select md5(jsonb_build_object('buckets',(select jsonb_agg(to_jsonb(b) order by id) from storage.buckets b),'policies',(select jsonb_agg(to_jsonb(p) order by policyname) from pg_policies p where schemaname='storage'))::text);")}
}
const before=await baseline();assert.equal(before.data.protected.users.count,6)
if(mode==='apply')await writeFile(new URL(`../../docs/matching-${name}-baseline.json`,import.meta.url),JSON.stringify(before)+'\n',{flag:'wx'})
await owner(source+`insert into supabase_migrations.schema_migrations(version,name,statements) values(${q(version)},${q(name)},array[${q(source)}]);`+(mode==='rehearse'?'rollback;':''))
assert.deepEqual(await baseline(),before,'preservation_failed')
assert.equal(await owner('select count(*) from supabase_migrations.schema_migrations;'),String(count+(mode==='apply'?1:0)))
console.log(JSON.stringify({phase,mode,local_project_and_volume_verified:true,protected_full_rows_unchanged:true,old_sources_ledger_functions_unchanged:true,storage_privacy_unchanged:true,no_backfill:true,migrations:count+(mode==='apply'?1:0)}))
