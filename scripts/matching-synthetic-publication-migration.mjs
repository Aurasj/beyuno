// Fixed local additive migration, never reset or remote. Not a production launcher.
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {assertLocalDocker,psql,sqlLiteral as q} from './matching-worker-local-db.mjs'
import {existingReadOnly} from '../research/atomic-publication-lab/io.mjs'
const [mode,command,...extra]=process.argv.slice(2)
if(mode!=='--synthetic-publication-migration'||!['rehearse','apply'].includes(command)||extra.length)throw Error('explicit_local_migration_required')
assertLocalDocker()
const before=await existingReadOnly()
const sourceAudit=`select jsonb_object_agg(label,jsonb_build_object('count',n,'hash',h)) from (
select 'heads' label,count(*) n,md5(coalesce(string_agg(to_jsonb(t)::text,'' order by user_id),'')) h from private.matching_input_heads t
union all select 'versions',count(*),md5(coalesce(string_agg(to_jsonb(t)::text,'' order by user_id,version),'')) from private.matching_input_versions t
union all select 'epoch',count(*),md5(coalesce(string_agg(to_jsonb(t)::text,''),'')) from private.matching_history_epoch t
union all select 'blocks',count(*),md5(coalesce(string_agg(to_jsonb(t)::text,'' order by blocker_id,blocked_id),'')) from private.user_blocks t
) x;`
before.protected_source_history=JSON.parse(await psql(sourceAudit,{role:null}))
assert.equal(before.database.fingerprints.users.count,6)
const version='20261013210000',name='matching_synthetic_publication'
assert.equal(await psql(`select count(*) from supabase_migrations.schema_migrations where version=${q(version)};`,{role:null}),'0')
assert.equal(before.database.ledger.length,16)
const migration=await readFile(new URL('../supabase/migrations/'+version+'_'+name+'.sql',import.meta.url),'utf8')
if(command==='apply')await writeFile(new URL('../docs/matching-safe-mvp-baseline.json',import.meta.url),JSON.stringify(before,null,2)+'\n',{flag:'wx'})
// Explicit boundary in this runner as well as the transport helper: rehearsal
// always rolls back both DDL and ledger. A nested BEGIN is harmless in PostgreSQL.
const result=await psql('begin;'+migration+`insert into supabase_migrations.schema_migrations(version,name,statements) values(${q(version)},${q(name)},array[${q(migration)}]);${command==='rehearse'?'rollback;':'commit;'}`,{role:null})
const after=await existingReadOnly()
after.protected_source_history=JSON.parse(await psql(sourceAudit,{role:null}))
assert.deepEqual(after.protected_source_history,before.protected_source_history)
for(const key of ['users','profiles','preferences','legal_documents','legal_acceptances','safety','participation'])assert.deepEqual(after.database.fingerprints[key],before.database.fingerprints[key])
assert.deepEqual(after.database.settings,before.database.settings)
assert.deepEqual(after.containers,before.containers)
console.log(JSON.stringify({command,local_only:true,protected_data_unchanged:true,migration_count:after.database.ledger.length,result:result===''?'completed':result}))
