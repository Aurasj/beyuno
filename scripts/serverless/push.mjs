// One bounded invocation port. No continuous loop or automatic network startup.
import {readFile} from 'node:fs/promises'
import {RestrictedPool,databaseEndpoint,databaseTrust,databaseCaPath} from './postgres.mjs'
import {emailIdentitySql as workerIdentitySql} from './safety-email.mjs'
import {checkLedger} from './ledger.mjs'
import {deliverOne} from '../push/worker.mjs'
import {createSender,validateKeys} from '../push/delivery.mjs'
const specs={push_ready:[],push_tick:[],push_claim:[],push_authorize:['uuid','uuid'],push_result:['uuid','uuid','text','int']}
const signatures=Object.entries(specs).map(([name,types])=>'private.'+name+'('+types.join(',')+')')
export async function hostedPushConfig(env,read=readFile){
 if(Object.keys(env).some(k=>/^PG|^(https?|all|no)_proxy$/i.test(k))||env.NODE_TLS_REJECT_UNAUTHORIZED==='0'||env.NODE_EXTRA_CA_CERTS||env.NODE_USE_ENV_PROXY)throw Error('PUSH_CONFIGURATION_REJECTED')
 const db=databaseEndpoint({host:env.BEYUNO_PUSH_DB_HOST,user:env.BEYUNO_PUSH_DB_USER,mode:env.BEYUNO_PUSH_DB_CONNECTION_MODE,port:env.BEYUNO_PUSH_DB_PORT},'beyuno_push_login')
 if(typeof env.BEYUNO_PUSH_DB_PASSWORD!=='string'||env.BEYUNO_PUSH_DB_PASSWORD.length<20)throw Error('PUSH_CONFIGURATION_REJECTED')
 const keys=validateKeys({publicKey:env.BEYUNO_PUSH_VAPID_PUBLIC_KEY,privateKey:env.BEYUNO_PUSH_VAPID_PRIVATE_KEY,subject:env.BEYUNO_PUSH_VAPID_SUBJECT})
 if(keys.subject.includes('.invalid')||keys.subject.includes('localhost'))throw Error('PUSH_CONTACT_REQUIRED')
 const ca=databaseTrust(await read(databaseCaPath(env.BEYUNO_PUSH_DB_CONNECTION_MODE,env.BEYUNO_PUSH_DB_CA_FILE),'utf8'),env.BEYUNO_PUSH_DB_CONNECTION_MODE)
 return {keys,db:{...db,password:env.BEYUNO_PUSH_DB_PASSWORD,ssl:{ca,rejectUnauthorized:true,servername:db.host},max:1,connectionTimeoutMillis:5000,query_timeout:7000,
  application_name:'beyuno_cloud_push',options:'-c statement_timeout=5000 -c lock_timeout=2000 -c transaction_timeout=10000'}}
}
export async function runPushBatch(env,{PoolClass=RestrictedPool,configure=hostedPushConfig,sender=createSender,now=()=>performance.now(),maxDeliveries=10,budgetMs=60000}={}){
 if(env.BEYUNO_PUSH_ENABLED!=='owner-approved')return {status:'disabled',external_notifications:'not_dispatched'}
 let pool,uncertain=false,attempted=false
 try{
  if(!Number.isInteger(maxDeliveries)||maxDeliveries<1||maxDeliveries>10||!Number.isInteger(budgetMs)||budgetMs<1||budgetMs>60000)throw Error('PUSH_BOUND_REJECTED')
  const started=now();if(!Number.isFinite(started))throw Error('PUSH_CLOCK_REJECTED')
  const config=await configure(env);pool=new PoolClass(config.db);pool.on('error',()=>{uncertain=true})
  const transaction=async(work,readonly=false)=>{
   if(uncertain)throw Error()
   const c=await pool.connect();let begun=false,commit=false
   const broken=()=>{uncertain=true};c.on('error',broken)
   try{
    await c.query(readonly?'BEGIN READ ONLY':'BEGIN');begun=true
    const value=await work(c);if(uncertain)throw Error()
    if(readonly)await c.query('ROLLBACK');else{commit=true;const r=await c.query('COMMIT');if(r.command!=='COMMIT')throw Error()}
    begun=false;if(uncertain)throw Error();return value
   }catch{if(commit)uncertain=true;if(begun)await c.query('ROLLBACK').catch(()=>{uncertain=true});throw Error('PUSH_DATABASE_UNCONFIRMED')}
   finally{c.removeListener('error',broken);c.release(uncertain)}
  }
  await transaction(async c=>{
   // The new restricted role requires the correction; ledger 56 must not dispatch.
   const ledger=await checkLedger((...args)=>c.query(...args));if(ledger<57)throw Error('PUSH_MIGRATION_REQUIRED')
   const r=await c.query(workerIdentitySql,['beyuno_push_login','push_delivery_backend',signatures]);if(r.rows?.length!==1||r.rows[0].verified!==true)throw Error()
   await c.query('SET LOCAL ROLE push_delivery_backend')
   const v=await c.query('select current_user=$1 and session_user=$2 as verified',['push_delivery_backend','beyuno_push_login']);if(v.rows?.[0]?.verified!==true)throw Error()
  },true)
  const db=(name,...args)=>{
   if(!Object.hasOwn(specs,name)||args.length!==specs[name].length)throw Error('PUSH_FIXED_RPC_REQUIRED')
   return transaction(async c=>{
    await c.query('SET LOCAL ROLE push_delivery_backend')
    const r=await c.query('select private.'+name+'('+specs[name].map((type,i)=>'$'+(i+1)+'::'+type).join(',')+') as value',args)
    if(r.rows?.length!==1)throw Error();return r.rows[0].value
   },name==='push_ready')
  }
  const ready=await db('push_ready')
  if(ready?.enabled!==true||ready.origin!=='https://beyuno.example.invalid'||ready.public_key!==config.keys.publicKey)throw Error('PUSH_CONFIG_MISMATCH')
  await db('push_tick') // Authoritative Bucharest/DST time and idempotency remain SQL-owned.
  const send=sender(config.keys)
  const seen=new Set()
  const boundedDb=async(name,...args)=>{
   const value=await db(name,...args)
   if(name==='push_claim'&&value!==null){
    if(seen.has(value?.id))throw Error('PUSH_DUPLICATE_DELIVERY')
    seen.add(value?.id)
   }
   return value
  }
  let status='idle',processed=0,limitReached=false
  while(true){
   const elapsed=now()-started
   if(!Number.isFinite(elapsed)||elapsed<0)throw Error('PUSH_CLOCK_REJECTED')
   // Each delivery obtains its own fresh SQL lease. Never pre-claim a batch.
   if(processed>=maxDeliveries||elapsed>=budgetMs){limitReached=true;break}
   const outcome=await deliverOne(boundedDb,job=>{if(uncertain)throw Error();attempted=true;return send(job)})
   if(outcome==='idle')break
   processed++;status=outcome
   // SQL controls later retries. No immediate provider retry in this invocation.
   if(['uncertain','retry','failed'].includes(outcome))break
  }
  return {status,processed,limit_reached:limitReached,external_notifications:attempted?(status==='uncertain'?'provider_outcome_may_be_uncertain':'provider_attempted'):'not_dispatched'}
 }catch{return {status:'unconfirmed',external_notifications:attempted?'provider_outcome_may_be_uncertain':'not_dispatched',action:'inspect_delivery_lease_no_automatic_replay'}}
 finally{await pool?.end().catch(()=>{})}
}
