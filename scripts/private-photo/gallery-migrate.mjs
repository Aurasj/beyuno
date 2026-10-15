// Explicit additive local migration; never resets or targets an external URL.
import assert from 'node:assert/strict'
import {readFile,readdir,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {assertLocalDocker} from '../matching-worker-local-db.mjs'
import {owner,q} from '../matching-synthetic-publication-fixtures.mjs'
import {photoPreservation} from './fixtures.mjs'
const args=process.argv.slice(2)
if(args.length!==1||!['rehearse','apply'].includes(args[0]))throw Error('explicit_local_gallery_migration_required')
assertLocalDocker();assert.equal(execFileSync('docker',['context','show'],{encoding:'utf8'}).trim(),'desktop-linux')
const c=JSON.parse(execFileSync('docker',['inspect','supabase_db_dating-app'],{encoding:'utf8'}))[0]
assert.ok(c.Mounts.some(m=>m.Type==='volume'&&m.Name==='supabase_db_dating-app'&&m.Destination==='/var/lib/postgresql/data'))
const version='20261015060000',name='private_photo_gallery',dir=new URL('../../supabase/migrations/',import.meta.url)
const source=await readFile(new URL(`${version}_${name}.sql`,dir),'utf8')
async function baseline(){
 const files=(await readdir(dir)).filter(f=>f.endsWith('.sql')&&f.slice(0,14)<version).sort();assert.equal(files.length,32)
 const data=await photoPreservation({gallery:false});delete data.schema
 return {data,sources:createHash('sha256').update(Buffer.concat(await Promise.all(files.map(f=>readFile(new URL(f,dir)))))).digest('hex'),
 ledger:await owner(`select md5(string_agg(version||name||statements::text,'' order by version)) from supabase_migrations.schema_migrations where version<${q(version)};`),
 functions:await owner("select md5(string_agg(pg_get_functiondef(p.oid),'' order by p.oid)) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('public','private') and p.prokind='f' and p.proname not in('photo_apply') and p.proname not like 'photo_gallery_%';"),
 storage:await owner("select md5(jsonb_build_object('buckets',(select jsonb_agg(to_jsonb(b) order by id) from storage.buckets b),'policies',(select jsonb_agg(to_jsonb(p) order by policyname) from pg_policies p where schemaname='storage'))::text);")}
}
assert.equal(await owner('select count(*) from supabase_migrations.schema_migrations;'),'32')
assert.equal(await owner("select (select count(*) from private.matching_shadow_scopes)+(select count(*) from private.photo_operations where state in('pending','cleanup','aborting'));"),'0','unfinished_operations_stop')
const before=await baseline();assert.equal(before.data.protected.users.count,6)
if(args[0]==='apply')await writeFile(new URL('../../docs/matching-private-gallery-baseline.json',import.meta.url),JSON.stringify(before)+'\n',{flag:'wx'})
await owner(source+`insert into supabase_migrations.schema_migrations(version,name,statements) values(${q(version)},${q(name)},array[${q(source)}]);`+(args[0]==='rehearse'?'rollback;':''))
assert.deepEqual(await baseline(),before,'gallery_preservation_failed')
assert.equal(await owner('select count(*) from supabase_migrations.schema_migrations;'),args[0]==='apply'?'33':'32')
console.log(JSON.stringify({mode:args[0],local_project_and_volume_verified:true,protected_full_rows_unchanged:true,existing_photo_records_unchanged:true,original_32_sources_and_ledger_unchanged:true,storage_privacy_unchanged:true,no_backfill:true,migrations:args[0]==='apply'?33:32}))
