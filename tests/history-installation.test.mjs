import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,readFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {createHash} from 'node:crypto';import {prepareHistoryInstallation} from '../scripts/privacy-release/history-installation.mjs';import {historyDatabase,historySource} from './fixtures/history-erasure-db.mjs'
test('62 installer pins exact source, commits ledger atomically and independently verifies',{skip:process.env.RUN_PRIVACY_RELEASE_SQL!=='1',timeout:60000},async()=>{
 const root=await mkdtemp(join(tmpdir(),'beyuno-history-install-')),db=await historyDatabase({install:false})
 try{
 const result=await prepareHistoryInstallation(join(root,'bundle')),m=JSON.parse(await readFile(result.root+'/manifest.json'));assert.equal(m.installable,false);assert.deepEqual(m.order,[59,60,61,62]);for(const[p,h]of Object.entries(m.hashes))assert.equal(createHash('sha256').update(await readFile(result.root+'/'+p)).digest('hex'),h)
 const h=(await db.query("select encode(sha256(convert_to(jsonb_agg(to_jsonb(m) order by version)::text,'UTF8')),'hex') as h from supabase_migrations.schema_migrations m where version<'20261104133748'")).rows[0].h
 const adapt=s=>s.replaceAll("current_database()<>'postgres'","current_database()<>'template1'").replaceAll('8736f198114f15ac1974e7ee95416b49769f10c9f53ffa2d3187073d4a3b98da',h),q=s=>"'"+s.replaceAll("'","''")+"'"
 const raw=await readFile(result.root+'/62/install.sql','utf8'),run=adapt(raw.replace(q(historySource),'__SOURCE__')).replace('__SOURCE__',()=>q(historySource))
 assert.ok((await db.exec(adapt(await readFile(result.root+'/62/00-preflight.sql','utf8')))).some(r=>r.rows?.some(r=>r.code==='PRIVACY61_READONLY_VERIFIED')))
 const failedDb=await historyDatabase({install:false});try{const originalGuard=(await failedDb.query("select prosrc from pg_proc where oid='private.messaging_record_guard()'::regprocedure")).rows[0].prosrc;await assert.rejects(failedDb.exec(run.replace("commit;select 'HISTORY62_COMMITTED'","select 1/0;commit;select 'HISTORY62_COMMITTED'")));await failedDb.exec('rollback');assert.equal((await failedDb.query('select count(*)::int as n from supabase_migrations.schema_migrations')).rows[0].n,61);assert.equal((await failedDb.query("select to_regclass('private.history_erasure_receipts') as t")).rows[0].t,null);assert.equal((await failedDb.query("select prosrc from pg_proc where oid='private.messaging_record_guard()'::regprocedure")).rows[0].prosrc,originalGuard)}finally{await failedDb.close()}
 assert.ok((await db.exec(run)).some(r=>r.rows?.some(r=>r.code==='HISTORY62_COMMITTED')))
 const verify=adapt(await readFile(result.root+'/62/90-verify.sql','utf8'));assert.ok((await db.exec(verify)).some(r=>r.rows?.some(r=>r.code==='HISTORY62_READONLY_VERIFIED'&&r.ledger===62)))
 assert.equal((await db.query('select count(*)::int as n from supabase_migrations.schema_migrations')).rows[0].n,62)
 await db.exec('grant execute on function private.run_history_erasure(integer) to authenticated');await assert.rejects(db.exec(verify),/HISTORY62_ACL/);await db.exec('rollback;revoke execute on function private.run_history_erasure(integer) from authenticated')
 await assert.rejects(db.exec(run));await db.exec('rollback');assert.equal((await db.query('select count(*)::int as n from supabase_migrations.schema_migrations')).rows[0].n,62)
 await assert.rejects(prepareHistoryInstallation(result.root),/OUTPUT_EXISTS/)
 }finally{await db.close();await rm(root,{recursive:true})}
})
