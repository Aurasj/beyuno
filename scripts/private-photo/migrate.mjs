// Explicit local additive migration only; strict before/after preservation.
import assert from 'node:assert/strict'
import {readFile,readdir,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {assertLocalDocker} from '../matching-worker-local-db.mjs'
import {owner,q,protectedData} from '../matching-synthetic-publication-fixtures.mjs'
const mode=process.argv.slice(2)
if(mode.length!==1||!['rehearse','apply','rehearse-fence','apply-fence'].includes(mode[0]))throw Error('explicit_local_photo_migration_required')
const fence=mode[0].endsWith('-fence'),apply=mode[0].startsWith('apply'),priorCount=fence?31:30
assertLocalDocker()
assert.equal(execFileSync('docker',['context','show'],{encoding:'utf8'}).trim(),'desktop-linux')
const c=JSON.parse(execFileSync('docker',['inspect','supabase_db_dating-app'],{encoding:'utf8'}))[0]
assert.ok(c.Mounts.some(m=>m.Type==='volume'&&m.Name==='supabase_db_dating-app'&&m.Destination==='/var/lib/postgresql/data'))
const version=fence?'20261015051000':'20261015050000',name=fence?'private_photo_storage_fencing':'private_profile_photos',dir=new URL('../../supabase/migrations/',import.meta.url)
const source=await readFile(new URL(`${version}_${name}.sql`,dir),'utf8')
async function baseline(){
 const files=(await readdir(dir)).filter(f=>f.endsWith('.sql')&&f.slice(0,14)<version).sort();assert.equal(files.length,priorCount)
 const extra=['private.profile_interests','private.profile_disclosure_enrollments','private.disclosure_notice_sessions','private.disclosure_enrollment_events','private.disclosure_enrollment_receipts']
 return {protected:await protectedData(),sources:createHash('sha256').update(Buffer.concat(await Promise.all(files.map(f=>readFile(new URL(f,dir)))))).digest('hex'),
 ledger:await owner(`select md5(string_agg(version||name||statements::text,'' order by version)) from supabase_migrations.schema_migrations where version<${q(version)};`),
 extra:await owner('select jsonb_build_array('+extra.map(t=>`(select md5(coalesce(string_agg(to_jsonb(t)::text,'' order by to_jsonb(t)::text),'')) from ${t} t)`).join(',')+');'),
 functions:await owner("select md5(string_agg(pg_get_functiondef(p.oid),'' order by p.oid)) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('public','private') and p.prokind='f' and p.proname not like 'photo_%';")}
}
const before=await baseline()
assert.equal(before.protected.users.count,6)
assert.equal(await owner('select count(*) from supabase_migrations.schema_migrations;'),String(priorCount))
assert.equal(await owner('select (select count(*) from storage.buckets)+(select count(*) from storage.objects)+(select count(*) from private.matching_shadow_scopes);'),fence?'1':'0')
if(apply)await writeFile(new URL(`../../docs/matching-private-photos${fence?'-fence':''}-baseline.json`,import.meta.url),JSON.stringify(before)+'\n',{flag:'wx'})
await owner(source+`insert into supabase_migrations.schema_migrations(version,name,statements) values(${q(version)},${q(name)},array[${q(source)}]);`+(!apply?'rollback;':''))
assert.deepEqual(await baseline(),before,'photo_migration_preservation_failed')
assert.equal(await owner('select count(*) from supabase_migrations.schema_migrations;'),String(priorCount+(apply?1:0)))
console.log(JSON.stringify({mode:mode[0],protected_full_rows_unchanged:true,historical_migrations_unchanged:true,unrelated_functions_unchanged:true,no_backfill:true,migrations:priorCount+(apply?1:0)}))
