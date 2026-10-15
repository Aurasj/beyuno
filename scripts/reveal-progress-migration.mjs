// Exactly one additive local migration; no remote/reset command or arbitrary SQL.
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {assertLocalDocker} from './matching-worker-local-db.mjs'
import {owner,q,protectedData} from './matching-synthetic-publication-fixtures.mjs'
const args=process.argv.slice(2)
if(args.length!==2||args[0]!=='--local-reveal-migration'||!['rehearse','apply'].includes(args[1]))throw Error('explicit_local_migration_required')
assertLocalDocker()
const version='20261015010000',name='conversation_reveal_progress'
const source=await readFile(new URL(`../supabase/migrations/${version}_${name}.sql`,import.meta.url),'utf8')
const ledger=()=>owner("select md5(string_agg(version||name||statements::text,'' order by version)) from supabase_migrations.schema_migrations where version<'20261015010000';")
const definitions=()=>owner(`select md5(string_agg(pg_get_functiondef(p.oid),'' order by p.oid)) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('public','private') and p.prokind='f' and p.proname not in('get_conversation_reveal_progress','get_conversation_disclosure');`)
const profilePrivacy=()=>owner(`select md5(jsonb_build_object('grants',(select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from information_schema.role_table_grants x where table_schema='public' and table_name='profiles'),'policies',(select jsonb_agg(to_jsonb(x) order by policyname) from pg_policies x where schemaname='public' and tablename='profiles'))::text);`)
const before={protected:await protectedData(),ledger:await ledger(),definitions:await definitions(),profilePrivacy:await profilePrivacy()}
assert.equal(before.protected.users.count,6)
assert.equal(await owner('select count(*) from private.matching_shadow_scopes;'),'0')
assert.equal(await owner('select count(*) from supabase_migrations.schema_migrations;'),'25')
const file=new URL('../docs/matching-reveal-progress-baseline.json',import.meta.url)
if(args[1]==='apply')await writeFile(file,JSON.stringify(before,null,2)+'\n',{flag:'wx'})
await owner(source+`insert into supabase_migrations.schema_migrations(version,name,statements) values(${q(version)},${q(name)},array[${q(source)}]);`+(args[1]==='rehearse'?'rollback;':''))
assert.deepEqual(await protectedData(),before.protected)
assert.equal(await ledger(),before.ledger);assert.equal(await definitions(),before.definitions);assert.equal(await profilePrivacy(),before.profilePrivacy)
assert.equal(await owner('select count(*) from supabase_migrations.schema_migrations;'),args[1]==='apply'?'26':'25')
console.log(JSON.stringify({operation:args[1],local_only:true,protected_data_unchanged:true,old_ledger_and_functions_unchanged:true,profile_privacy_unchanged:true,migrations:args[1]==='apply'?26:25}))
