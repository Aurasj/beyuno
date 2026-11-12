import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {checkLedger,serverlessLedgers} from '../scripts/serverless/ledger.mjs'
import {createIngressDatabase} from '../scripts/photo-ingress/database.mjs'
import {runSafetyEmailBatch,safetyEmailConfig} from '../scripts/serverless/safety-email.mjs'
import * as pin from '../scripts/push/restricted-candidate.mjs'
const rows=prefix=>prefix.map(([version,name,hash])=>({version,name,hash}))
test('future SQL source is pinned; all approved prefix entries remain exact',async()=>{
 const bytes=await readFile(new URL('../supabase/pending-migrations/'+pin.filename,import.meta.url))
 assert.equal(createHash('sha256').update(bytes).digest('hex'),pin.sha256)
 const [old,next]=serverlessLedgers();assert.equal(old.length,56);assert.equal(next.length,57);assert.deepEqual(next.slice(0,-1),old)
 for(const prefix of [old,next])await checkLedger(async()=>({rows:rows(prefix)}))
 for(const data of [next.slice(1),[...next,next.at(-1)],[...next.slice(0,-1),[pin.version,'foreign',pin.sha256]],[...next.slice(0,-1),[pin.version,pin.filename.slice(15,-4),'wrong']],[...next].reverse()])await assert.rejects(checkLedger(async()=>({rows:rows(data)})))
})
test('ingress accepts exact pinned 57 while retaining the migration-56 source fence',async()=>{
 const [base,next]=serverlessLedgers(),pool=new EventEmitter(),client=new EventEmitter()
 client.release=()=>{};pool.connect=async()=>client
 client.query=async sql=>sql.startsWith('select version,name,')?{rows:rows(next)}:{rows:[{verified:true}],command:sql}
 await createIngressDatabase(pool,{ledger:base,sourceHash:base.at(-1)[2],approvedPrefixes:[base,next]}).check()
 const changed=rows(next);changed[55].hash='wrong'
 client.query=async sql=>sql.startsWith('select version,name,')?{rows:changed}:{rows:[{verified:true}],command:sql}
 await assert.rejects(createIngressDatabase(pool,{ledger:base,sourceHash:base.at(-1)[2],approvedPrefixes:[base,next]}).check())
})
const job={id:'00000000-0000-4000-8000-000000000001',token:'00000000-0000-4000-8000-000000000002',to:'fixture@example.invalid',template:'account_update',path:'/app/safety'}
function fixture({badIdentity=false,failCommit=0,providerFails=false,finishFails=false}={}){
 const calls=[],sent=[];let commits=0
 class Pool extends EventEmitter{
  async connect(){const c=new EventEmitter();c.release=()=>{};c.query=async(sql,args)=>{
   calls.push([sql,args]);if(sql.startsWith('select version,name,'))return {rows:rows(serverlessLedgers()[0])}
   if(sql.startsWith('select current_database')||sql.startsWith('select current_user'))return {rows:[{verified:!badIdentity}]}
   if(sql.startsWith('select private.safety_email_claim'))return {rows:[{value:[job]}]}
   if(sql.startsWith('select private.safety_email_finish')){if(finishFails)throw Error('SECRET');return {rows:[{value:null}]}}
   if(sql==='COMMIT'&&++commits===failCommit)throw Error('SECRET')
   return {command:sql,rows:[]}
  };return c}
  async end(){calls.push(['END'])}
 }
 return {calls,sent,Pool,provider:{idempotency:'durable-job-id',async send(v){sent.push(v);if(providerFails)throw Error('SECRET')}}}
}
test('no email opt-in or no durable-idempotency provider means zero SQL/provider dispatch',async()=>{
 class Forbidden{constructor(){assert.fail('must not instantiate')}}
 assert.equal((await runSafetyEmailBatch({},{PoolClass:Forbidden})).status,'disabled')
 const r=await runSafetyEmailBatch({BEYUNO_SAFETY_EMAIL_ENABLED:'owner-approved'},{PoolClass:Forbidden,provider:{send(){assert.fail('must not send')}}})
 assert.equal(r.status,'unconfirmed');assert.equal(r.external_notifications,'not_dispatched')
})
test('one bounded email batch reuses exact job-ID dedupe and bland payloads, then acknowledges SQL',async()=>{
 const f=fixture(),r=await runSafetyEmailBatch({BEYUNO_SAFETY_EMAIL_ENABLED:'owner-approved'},{PoolClass:f.Pool,configure:async()=>({}),provider:f.provider})
 assert.equal(r.delivered,1);assert.equal(f.sent.length,1);assert.equal(f.sent[0].idempotencyKey,job.id)
 assert.equal(f.sent[0].subject,'An update to your Beyuno account');assert.doesNotMatch(f.sent[0].text,/reporter|photo|match|decision/i)
 const finish=f.calls.find(([sql])=>sql.startsWith('select private.safety_email_finish'))
 assert.deepEqual(finish[1],[job.id,job.token,true]);assert.ok(f.calls.some(([sql])=>sql==='SET LOCAL ROLE safety_email_backend'))
 assert.doesNotMatch(JSON.stringify(r),/example.invalid|SECRET|token/)
})
test('failed role identity prevents claims and provider calls',async()=>{
 const f=fixture({badIdentity:true}),r=await runSafetyEmailBatch({BEYUNO_SAFETY_EMAIL_ENABLED:'owner-approved'},{PoolClass:f.Pool,configure:async()=>({}),provider:f.provider})
 assert.equal(r.status,'unconfirmed');assert.equal(f.sent.length,0);assert.ok(!f.calls.some(([s])=>s.startsWith('select private.safety_email_claim')))
})
test('claim commit uncertainty never sends; finish uncertainty never retries a provider',async()=>{
 for(const [options,count]of [[{failCommit:1},0],[{finishFails:true},1]]){
  const f=fixture(options),r=await runSafetyEmailBatch({BEYUNO_SAFETY_EMAIL_ENABLED:'owner-approved'},{PoolClass:f.Pool,configure:async()=>({}),provider:f.provider})
  assert.equal(r.status,'unconfirmed');assert.equal(f.sent.length,count);assert.doesNotMatch(JSON.stringify(r),/SECRET|example.invalid/)
 }
})
test('email SQL configuration cannot borrow one of the four provisioned LOGINs',async()=>{
 await assert.rejects(safetyEmailConfig({BEYUNO_EMAIL_DB_HOST:'aws-1-eu-central-1.pooler.supabase.com',BEYUNO_EMAIL_DB_CONNECTION_MODE:'session',BEYUNO_EMAIL_DB_USER:'beyuno_matching_login.exampleprojectrefabc'}))
})
test('Auth templates use only Supabase-generated verification URLs; no browser SMTP secrets or handcrafted tokens',async()=>{
 for(const name of ['confirmation','recovery']){
  const html=await readFile(new URL('../deployment/auth-email-templates/'+name+'.html',import.meta.url),'utf8')
  assert.match(html,/href="{{ \.ConfirmationURL }}"/);assert.equal((html.match(/{{/g)||[]).length,1)
  assert.doesNotMatch(html,/TokenHash|\.Data|script|sb_secret_|password\s*=/i)
 }
})
