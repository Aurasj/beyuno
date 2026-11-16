import {readFile} from 'node:fs/promises'
import {databaseEndpoint,databaseTrust,databaseCaPath,RestrictedPool} from './postgres.mjs'
import {checkLedger} from './ledger.mjs'
import {deliverSafetyEmails} from '../safety-email-boundary.mjs'
const login='beyuno_safety_email_login',role='safety_email_backend'
const signatures=['private.safety_email_claim()','private.safety_email_finish(uuid,uuid,boolean)']
// Resolve our fixed private RPC signatures through readable catalogs, not the
// namespace parser: a metadata-only LOGIN intentionally lacks private USAGE.
// Explicit builtin type OIDs retain overload/order/alias checks without granting
// schema access or executing an RPC. Unknown argument types fail closed.
const rpcOidSql=`(select rp.oid from pg_catalog.pg_proc rp join pg_catalog.pg_namespace rn on rn.oid=rp.pronamespace
 where rn.nspname='private' and rn.nspname||'.'||rp.proname=split_part(s,'(',1)
 and array(select pg_catalog.unnest(rp.proargtypes))=array(select case trim(arg)
  when 'uuid' then 'pg_catalog.uuid'::regtype::oid when 'text' then 'pg_catalog.text'::regtype::oid
  when 'bigint' then 'pg_catalog.int8'::regtype::oid when 'integer' then 'pg_catalog.int4'::regtype::oid
  when 'int' then 'pg_catalog.int4'::regtype::oid when 'boolean' then 'pg_catalog.bool'::regtype::oid
  when 'jsonb' then 'pg_catalog.jsonb'::regtype::oid end
 from unnest(string_to_array(split_part(split_part(s,'(',2),')',1),',')) with ordinality a(arg,ord) order by ord))`
export async function safetyEmailConfig(env,read=readFile){
 if(Object.keys(env).some(k=>/^PG|^(https?|all|no)_proxy$/i.test(k))||env.NODE_TLS_REJECT_UNAUTHORIZED==='0'||env.NODE_EXTRA_CA_CERTS||env.NODE_USE_ENV_PROXY)throw Error('EMAIL_CONFIGURATION_REJECTED')
 const endpoint=databaseEndpoint({host:env.BEYUNO_EMAIL_DB_HOST,user:env.BEYUNO_EMAIL_DB_USER,mode:env.BEYUNO_EMAIL_DB_CONNECTION_MODE,port:env.BEYUNO_EMAIL_DB_PORT},login)
 if(typeof env.BEYUNO_EMAIL_DB_PASSWORD!=='string'||env.BEYUNO_EMAIL_DB_PASSWORD.length<20)throw Error('EMAIL_CONFIGURATION_REJECTED')
 const ca=databaseTrust(await read(databaseCaPath(env.BEYUNO_EMAIL_DB_CONNECTION_MODE,env.BEYUNO_EMAIL_DB_CA_FILE),'utf8'),env.BEYUNO_EMAIL_DB_CONNECTION_MODE)
 return {...endpoint,password:env.BEYUNO_EMAIL_DB_PASSWORD,ssl:{ca,rejectUnauthorized:true,servername:endpoint.host},max:1,connectionTimeoutMillis:5000,query_timeout:7000,
  application_name:'beyuno_safety_email',options:'-c statement_timeout=5000 -c lock_timeout=2000 -c transaction_timeout=10000'}
}
export const emailIdentitySql=`select current_database()='postgres' and current_user=$1 and session_user=$1 and current_setting('role')='none'
 and current_setting('server_version_num')::int between 170000 and 179999
 and exists(select 1 from pg_stat_ssl where pid=pg_backend_pid() and ssl)
 and (select count(*)=2 and bool_and(not rolsuper and not rolinherit and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls and rolcanlogin=(rolname=$1)) from pg_roles where rolname in($1,$2))
 and (select count(*)=1 and bool_and(r.rolname=$2 and not m.admin_option and not m.inherit_option and m.set_option) from pg_auth_members m join pg_roles r on r.oid=m.roleid where m.member=(select oid from pg_roles where rolname=$1))
 and not pg_has_role($1,$2,'USAGE') and not exists(select 1 from pg_auth_members where member=(select oid from pg_roles where rolname=$2))
 and not exists(select 1 from pg_namespace n where n.nspname in('public','private','auth','storage') and (has_schema_privilege($1,n.oid,'CREATE') or has_schema_privilege($2,n.oid,'CREATE')))
 and not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in('public','private','auth','storage') and c.relkind in('r','p','v','m','f') and (has_table_privilege($1,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_table_privilege($2,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')))
 and not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and (has_function_privilege($1,p.oid,'EXECUTE') or (has_function_privilege($2,p.oid,'EXECUTE') and not(p.oid=any(array(select ${rpcOidSql} from unnest($3::text[]) s))))))
 and (select count(*)=cardinality($3::text[]) and bool_and(p.prosecdef and pg_get_userbyid(p.proowner)='postgres' and 'search_path=""'=any(p.proconfig) and has_function_privilege($2,p.oid,'EXECUTE')) from unnest($3::text[]) s join pg_proc p on p.oid=${rpcOidSql}) as verified`
export async function runSafetyEmailBatch(env,{provider,PoolClass=RestrictedPool,configure=safetyEmailConfig,useAttemptFence=false}={}){
 if(env.BEYUNO_SAFETY_EMAIL_ENABLED!=='owner-approved')return {status:'disabled',external_notifications:'not_dispatched'}
 let pool,uncertain=false,sending=false
 try{
  // No provider or scheduler is selected implicitly. The approved provider must
  // honor durable job-ID idempotency across recovery, not merely an SMTP Message-ID.
  const fenced=useAttemptFence===true&&provider?.idempotency==='provider-window-only'&&provider.idempotencyWindowMs===86400000&&typeof provider.payloadDigest==='function'
  if((!fenced&&provider?.idempotency!=='durable-job-id')||typeof provider.send!=='function')throw Error('EMAIL_PROVIDER_REQUIRED')
  pool=new PoolClass(await configure(env));pool.on('error',()=>{uncertain=true})
  async function transaction(work,readonly=false){
   if(uncertain)throw Error('EMAIL_OUTCOME_UNCONFIRMED')
   const c=await pool.connect();let begun=false,commit=false
   const broken=()=>{uncertain=true};c.on('error',broken)
   try{
    await c.query(readonly?'BEGIN READ ONLY':'BEGIN');begun=true
    const value=await work(c);if(uncertain)throw Error()
    if(readonly)await c.query('ROLLBACK');else{commit=true;const r=await c.query('COMMIT');if(r.command!=='COMMIT')throw Error()}
    begun=false;if(uncertain)throw Error();return value
   }catch{if(commit)uncertain=true;if(begun)await c.query('ROLLBACK').catch(()=>{uncertain=true});throw Error('EMAIL_OUTCOME_UNCONFIRMED')}
   finally{c.removeListener('error',broken);c.release(uncertain)}
  }
  await transaction(async c=>{
   const ledger=await checkLedger((...args)=>c.query(...args))
   if(fenced&&ledger<58)throw Error('EMAIL_FENCE_MIGRATION_REQUIRED')
   const expected=fenced?[...signatures,'private.safety_email_attempt(uuid,uuid,text)','private.safety_email_attempt_result(uuid,uuid,text,boolean)']:signatures
   const r=await c.query(emailIdentitySql,[login,role,expected]);if(r.rows?.length!==1||r.rows[0].verified!==true)throw Error()
   await c.query('SET LOCAL ROLE safety_email_backend')
   const roleResult=await c.query('select current_user=$1 and session_user=$2 as verified',[role,login]);if(roleResult.rows?.[0]?.verified!==true)throw Error()
  },true)
  const call=(name,args=[])=>transaction(async c=>{
   await c.query('SET LOCAL ROLE safety_email_backend')
   const queries={claim:'select private.safety_email_claim() as value',finish:'select private.safety_email_finish($1::uuid,$2::uuid,$3::boolean) as value',attempt:'select private.safety_email_attempt($1::uuid,$2::uuid,$3::text) as value',result:'select private.safety_email_attempt_result($1::uuid,$2::uuid,$3::text,$4::boolean) as value'}
   if(!Object.hasOwn(queries,name))throw Error('EMAIL_FIXED_RPC_REQUIRED')
   const sql=queries[name]
   const r=await c.query(sql,args);if(r.rows?.length!==1)throw Error();return r.rows[0].value
  })
  const leases=new Map()
  const result=await deliverSafetyEmails({claim:async()=>{const jobs=await call('claim');for(const j of jobs??[])leases.set(j.id,j.token);return jobs},finish:(...args)=>call('finish',args),provider:{send:async job=>{
   if(uncertain)throw Error()
   let digest,lease
   if(fenced){
    try{
     digest=provider.payloadDigest(job);lease=leases.get(job.idempotencyKey)
     const permit=await call('attempt',[job.idempotencyKey,lease,digest])
     if(permit?.status==='already_accepted')return
     if(permit?.status!=='dispatch'||permit.idempotency_key!==job.idempotencyKey)throw Error('EMAIL_OPERATOR_REVIEW_REQUIRED')
    }catch{throw Object.assign(Error('EMAIL_ATTEMPT_UNCONFIRMED'),{deliveryUncertain:true})}
   }
   let timer
   try{sending=true;const result=await Promise.race([provider.send({...job,signal:AbortSignal.timeout(8000)}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('EMAIL_PROVIDER_UNCONFIRMED')),8000)})]);if(fenced)await call('result',[job.idempotencyKey,lease,digest,true]);return result}
   catch{if(fenced&&!uncertain)await call('result',[job.idempotencyKey,lease,digest,false]).catch(()=>{});throw Object.assign(Error('EMAIL_PROVIDER_UNCONFIRMED'),{deliveryUncertain:true})}
   finally{clearTimeout(timer)}
  }}})
  return {status:result.unconfirmed?'unconfirmed':'completed',...result,external_notifications:sending?'provider_attempted':'not_dispatched'}
 }catch{return {status:'unconfirmed',external_notifications:sending?'provider_outcome_may_be_uncertain':'not_dispatched',action:'inspect_outbox_no_automatic_replay'}}
 finally{await pool?.end().catch(()=>{})}
}
