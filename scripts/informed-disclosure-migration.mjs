// Fixed local-only additive migration. No URL, reset, restore or arbitrary SQL.
import assert from 'node:assert/strict'
import {readFile,readdir,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {assertLocalDocker} from './matching-worker-local-db.mjs'
import {owner,q,protectedData} from './matching-synthetic-publication-fixtures.mjs'
const args=process.argv.slice(2)
if(args.length!==2||args[0]!=='--local-informed-disclosure-migration'||!['rehearse','apply'].includes(args[1]))throw Error('explicit_local_migration_required')
assertLocalDocker()
assert.equal(execFileSync('docker',['context','show'],{encoding:'utf8'}).trim(),'desktop-linux')
const db=JSON.parse(execFileSync('docker',['inspect','supabase_db_dating-app'],{encoding:'utf8'}))[0]
assert.ok(db.Mounts.some(m=>m.Type==='volume'&&m.Name==='supabase_db_dating-app'&&m.Destination==='/var/lib/postgresql/data'))
const version='20261015040000',name='informed_disclosure_enrollment',dir=new URL('../supabase/migrations/',import.meta.url)
const source=await readFile(new URL(`${version}_${name}.sql`,dir),'utf8')
async function sources(){const files=(await readdir(dir)).filter(f=>f.endsWith('.sql')&&f.slice(0,14)<version).sort();assert.equal(files.length,28);return createHash('sha256').update(Buffer.concat(await Promise.all(files.map(f=>readFile(new URL(f,dir)))))).digest('hex')}
const ledger=()=>owner(`select md5(string_agg(version||name||statements::text,'' order by version)) from supabase_migrations.schema_migrations where version<${q(version)};`)
const definitions=()=>owner(`select md5(string_agg(pg_get_functiondef(p.oid),'' order by p.oid)) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('public','private') and p.prokind='f' and p.proname not in('get_conversation_disclosure','profile_disclosure_enrollment_guard','profile_disclosure_cleanup_fixture','lifecycle_snapshot_exclusions','worker_dataset','precompute_dataset','worker_evidence','synthetic_publication_sources','disclosure_notice_version','disclosure_notice','disclosure_profile_eligible','disclosure_preview','profile_disclosure_active','disclosure_admission_now','disclosure_revision_at','disclosure_fixture_user','get_my_profile_disclosure_enrollment','get_profile_disclosure_notice','enroll_profile_disclosure','disclosure_enrollment_changed','disclosure_event_guard');`)
const privacy=()=>owner(`select md5(jsonb_build_object('grants',(select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from information_schema.role_table_grants x where table_schema='public' and table_name='profiles'),'policies',(select jsonb_agg(to_jsonb(x) order by policyname) from pg_policies x where schemaname='public' and tablename='profiles'))::text);`)
const before={protected:await protectedData(),ledger:await ledger(),sources:await sources(),definitions:await definitions(),privacy:await privacy()}
assert.equal(before.protected.users.count,6)
assert.equal(await owner('select count(*) from supabase_migrations.schema_migrations;'),'28')
assert.equal(await owner('select count(*) from private.matching_shadow_scopes;'),'0')
assert.equal(await owner('select count(*) from private.profile_disclosure_enrollments;'),'0')
assert.equal(await owner('select count(*) from private.matching_round_participants;'),'0')
assert.equal(await owner('select count(*) from private.profile_interests;'),'0')
if(args[1]==='apply')await writeFile(new URL('../docs/matching-informed-disclosure-baseline.json',import.meta.url),JSON.stringify(before,null,2)+'\n',{flag:'wx'})
await owner(source+`insert into supabase_migrations.schema_migrations(version,name,statements) values(${q(version)},${q(name)},array[${q(source)}]);`+(args[1]==='rehearse'?'rollback;':''))
assert.ok(JSON.stringify(await protectedData())===JSON.stringify(before.protected),'protected_data_changed_stop')
for(const [key,fn] of [['ledger',ledger],['sources',sources],['definitions',definitions],['privacy',privacy]])assert.ok(await fn()===before[key],key+'_changed_stop')
assert.equal(await owner('select count(*) from supabase_migrations.schema_migrations;'),args[1]==='apply'?'29':'28')
if(args[1]==='apply')assert.equal(await owner('select (select count(*) from private.profile_disclosure_enrollments)+(select count(*) from private.disclosure_enrollment_events)+(select count(*) from private.disclosure_notice_sessions);'),'0')
console.log(JSON.stringify({operation:args[1],local_only:true,protected_accounts_unchanged:true,historical_28_migrations_unchanged:true,profile_privacy_unchanged:true,unrelated_functions_unchanged:true,backfill:false,migration_count:args[1]==='apply'?29:28}))
