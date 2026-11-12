// Real isolated PostgreSQL17/WASM. No Cloud, protected runtime or actual clock change.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import * as pin from '../scripts/matching-release/candidate.mjs'
import {prepareMatchingRelease} from '../scripts/matching-release/installation.mjs'
import {mkdtemp,rm,stat} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {checkLedger,serverlessLedgers} from '../scripts/serverless/ledger.mjs'
const hash=x=>createHash('sha256').update(x).digest('hex'),id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const source=await readFile('supabase/pending-migrations/'+pin.filename,'utf8'),old=await readFile('supabase/migrations/20261019080000_matching_control_fail_closed.sql','utf8')
const expr='(select production_enabled from private.operational_boundary where singleton)'
const targets=[...old.matchAll(/CREATE OR REPLACE FUNCTION private\.(\w+)\((.*?)\)\n[\s\S]*?AS \$function\$([\s\S]*?)\$function\$;/g)].filter(m=>m[3].includes(expr))
test('release installer pins exact58 baseline, atomic59 source record and independent read-only checks',async()=>{
 const temp=await mkdtemp(join(tmpdir(),'beyuno-release-install-'))
 try{
  const c=await prepareMatchingRelease(join(temp,'bundle')),m=JSON.parse(await readFile(join(c.root,'manifest.json')))
  assert.equal(c.hostedOperations,'not_executed');assert.equal(m.sourceSha256,pin.sha256);assert.equal(m.activation,'none');assert.equal((await stat(c.root)).mode&0o777,0o700)
  for(const [p,h]of Object.entries(m.hashes))assert.equal(hash(await readFile(join(c.root,p))),h)
  const install=await readFile(join(c.root,'059-'+pin.filename),'utf8'),verify=await readFile(join(c.root,'90-verify.sql'),'utf8')
  assert.match(install,/pg_try_advisory_xact_lock/);assert.match(install,/RELEASE59_COMMITTED/);assert.ok(install.indexOf('insert into supabase_migrations')<install.lastIndexOf('commit;'))
  assert.match(verify,/repeatable read read only/);assert.match(verify,/RELEASE59_FUNCTION_SOURCE/);assert.match(verify,/59 as ledger/);assert.ok(verify.endsWith('rollback;\n'))
  await assert.rejects(prepareMatchingRelease(c.root),/OUTPUT_EXISTS/)
 }finally{await rm(temp,{recursive:true})}
})
test('only the exact additive59 prefix is accepted by hosted adapters;56-58 remain unchanged',async()=>{
 const prefixes=serverlessLedgers();assert.deepEqual(prefixes.map(p=>p.length),[56,57,58,59])
 for(const p of prefixes)await checkLedger(async()=>({rows:p.map(([version,name,hash])=>({version,name,hash}))}))
 const rows=prefixes.at(-1).map(([version,name,hash])=>({version,name,hash}));rows.at(-1).hash='wrong';await assert.rejects(checkLedger(async()=>({rows})))
})
test('release source changes only seven sealed reads in six exact bodies; original publication/time/fairness code remains',()=>{
 assert.equal(hash(source),pin.sha256);assert.equal(targets.length,6)
 assert.equal(targets.reduce((n,m)=>n+m[3].split(expr).length-1,0),7)
 for(const m of targets)assert.ok(source.includes(hash(m[3])))
 assert.doesNotMatch(source,/drop constraint|update private\.operational_boundary|production_enabled\s*=\s*true|grant .*matching_contract_worker/i)
 assert.ok(old.includes('perform private.precompute_validate(data,o.result)'));assert.ok(old.includes('t<r.planned_publish_at or t>=r.stale_at'))
})
test('owner-scoped date/cohort release security and expiration in isolated PostgreSQL17',{skip:process.env.RUN_MATCHING_RELEASE_SQL!=='1',timeout:60000},async t=>{
 const {PGlite}=await import('@electric-sql/pglite'),db=new PGlite()
 try{
  await db.exec(`create schema private;create schema auth;create role anon;create role authenticated;create role service_role;create role matching_contract_worker;
   create table private.operational_boundary(singleton boolean,production_enabled boolean check(not production_enabled));insert into private.operational_boundary values(true,false);
   create table private.beta_environment(singleton boolean,clean_initialized boolean,initialized_at timestamptz);insert into private.beta_environment values(true,false,'2026-11-09Z');
   create table private.beta_admissions(user_id uuid,scope_id uuid,revoked_at timestamptz);create table private.beta_account_origins(user_id uuid,recorded_at timestamptz);
   create table auth.users(id uuid,email_confirmed_at timestamptz,is_anonymous boolean,deleted_at timestamptz,banned_until timestamptz);
   create table private.matching_rounds(id uuid,round_date date,stale_at timestamptz);create table private.operational_rounds(round_id uuid,scope_id uuid,mode text);
   create table private.operational_releases(id uuid);create table private.operational_test_scopes(id uuid);create table private.matching_participation(user_id uuid);
   create table private.daily_matches(id uuid,conversation_id uuid,round_id uuid,state text,expires_at timestamptz);
   create table private.finalization_observations(id uuid);create function private.synthetic_finalize_one(u uuid) returns void language sql as $$insert into private.finalization_observations values(u)$$;
   create function private.lifecycle_gate() returns void language plpgsql set search_path='' as $$begin if current_setting('transaction_isolation')<>'read committed' then raise exception using errcode='25000';end if;perform pg_advisory_xact_lock(2101,1);end$$;
   create function private.beta_owner() returns void language plpgsql set search_path='' as $$begin if not(session_user='postgres' and current_setting('role')='none') then raise exception using errcode='42501';end if;end$$;
   create function private.fixture_now() returns timestamptz language sql as $$select current_setting('test.now')::timestamptz$$;
   set test.now='2026-11-10T17:54:00Z';`)
  for(const m of targets)await db.exec(m[0])
  // Only the NEW helper's test-copy clock is controlled. Historical target bodies
  // remain byte-exact, exercising the production patch hash/ACL checks unchanged.
  const fixture=source.replaceAll('clock_timestamp()','private.fixture_now()')
  await db.exec(fixture)
  const enabled=async()=>(await db.query('select private.production_release_enabled() as enabled')).rows[0].enabled
  const auth=(day='2026-11-10',users=[id(1),id(2)],approval=id(90))=>db.query('select private.authorize_production_round($1,$2,$3,$4,$5)',[day,users,approval,'a'.repeat(64),'owner-approved-invited-beta-round'])
  const run=(name,fn)=>t.test(name,async()=>{await db.exec('begin');try{await fn()}finally{await db.exec('rollback')}})
  async function cohort(){await db.exec("update private.beta_environment set clean_initialized=true");for(let n=1;n<=2;n++){await db.query('insert into auth.users values($1,$2,false,null,null)',[id(n),'2026-11-10T01:00:00Z']);await db.query('insert into private.beta_admissions values($1,null,null)',[id(n)]);await db.query('insert into private.beta_account_origins values($1,$2)',[id(n),'2026-11-10T00:00:00Z'])}}
  await run('installation is inert and original hard seal cannot be enabled',async()=>{assert.equal(await enabled(),false);await db.exec('savepoint denied');await assert.rejects(db.exec('update private.operational_boundary set production_enabled=true'),e=>e.code==='23514');await db.exec('rollback to denied')})
  await run('all new tables/functions deny browser/service/worker access',async()=>{
   for(const role of ['anon','authenticated','service_role','matching_contract_worker']){
    assert.equal((await db.query(`select has_table_privilege('${role}','private.production_round_permits','SELECT,INSERT,UPDATE,DELETE') as allowed`)).rows[0].allowed,false)
    assert.equal((await db.query(`select has_function_privilege('${role}','private.authorize_production_round(date,uuid[],uuid,text,text)','EXECUTE') as allowed`)).rows[0].allowed,false)
   }
   assert.equal((await db.query("select relrowsecurity from pg_class where oid='private.production_round_permits'::regclass")).rows[0].relrowsecurity,true)
  })
  await run('uninitialized, wrong cohort and duplicate members cannot authorize',async()=>{for(const users of [[id(1),id(2)],[id(1),id(1)]]){await db.exec('savepoint denied');await assert.rejects(auth('2026-11-10',users));await db.exec('rollback to denied')}})
  await run('one exact current cohort before cutoff, real Bucharest date/expiry and no reauthorization',async()=>{
   await cohort();await auth();assert.equal(await enabled(),true)
   await db.exec("set test.now='2026-11-10T18:00:00Z'");assert.equal(await enabled(),true)
   await db.exec("set test.now='2026-11-10T20:00:00Z'");assert.equal(await enabled(),false)
   await db.exec("set test.now='2026-11-10T17:54:00Z'");await db.exec('savepoint denied');await assert.rejects(auth(),e=>e.code==='23505');await db.exec('rollback to denied')
  })
  await run('cutoff boundary, wrong dates and late permission fail closed',async()=>{await cohort();for(const day of ['2026-11-09','2026-11-12']){await db.exec('savepoint denied');await assert.rejects(auth(day));await db.exec('rollback to denied')}await db.exec("set test.now='2026-11-10T17:55:00Z'");await db.exec('savepoint denied');await assert.rejects(auth());await db.exec('rollback to denied')})
  await run('cohort drift immediately disables NEW work; owner revoke is one-way and preserves history',async()=>{
   await cohort();await auth();await db.query('insert into private.beta_admissions values($1,null,null)',[id(3)]);assert.equal(await enabled(),false)
   await db.query('delete from private.beta_admissions where user_id=$1',[id(3)]);await db.query('select private.revoke_production_round($1)',[id(90)]);assert.equal(await enabled(),false)
   for(const sql of ['update private.production_round_permits set revoked_at=null','delete from private.production_round_permits']){await db.exec('savepoint denied');await assert.rejects(db.exec(sql));await db.exec('rollback to denied')}
  })
  await run('expired-conversation resolution still runs while new release is off',async()=>{
   await db.query("insert into private.operational_rounds(round_id,mode) values($1,'production')",[id(50)]);await db.query("insert into private.daily_matches values($1,$2,$3,'open',clock_timestamp()-interval '1 day')",[id(51),id(52),id(50)])
   const v=await db.query('select private.beta_automation_tick_core(null) as value');assert.equal(v.rows[0].value.status,'disabled');assert.equal((await db.query('select count(*)::int as count from private.finalization_observations')).rows[0].count,1)
  })
  await run('all six patched function bodies and ACLs retain exactly their expected content',async()=>{for(const m of targets){const r=await db.query("select prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname=$1",[m[1]]);assert.equal(r.rows[0].prosrc,m[3].replaceAll(expr,'private.production_release_enabled()'))}})
  await run('replaying the patch or an unexpected source state is rejected instead of silently rewritten',async()=>{
   const patch=source.match(/do \$patch\$[\s\S]*?end \$patch\$;/)[0]
   await db.exec('savepoint denied');await assert.rejects(db.exec(patch),/MATCHING_RELEASE_SOURCE_OR_SECURITY/);await db.exec('rollback to denied')
   assert.equal(await enabled(),false)
  })
 }finally{await db.close()}
})
