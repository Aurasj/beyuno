import {readFile} from 'node:fs/promises'
import {isAbsolute} from 'node:path'
import {databaseEndpoint,databaseTrust,databaseCaPath} from '../serverless/postgres.mjs'
import {boundedJson} from '../hosted-photo/auth.mjs'
import {checkLedger} from '../serverless/ledger.mjs'
const cloud='https://exampleprojectrefabc.supabase.co'
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)
const objectKey=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.jpg$/.test(v)
const signatures=['private.privacy_job(uuid)','private.privacy_object_verified(uuid,text)','private.privacy_finish_operational(uuid)']
const managedSignatures=['private.managed_photo_command(text,uuid,uuid,bigint,jsonb)','private.managed_photo_finish_account(uuid,uuid,bigint)']
const queueSignatures=['private.privacy_claim_next()','private.privacy_queue_renew(uuid,uuid,bigint)','private.privacy_queue_job(uuid,uuid,bigint)','private.privacy_queue_object_verified(uuid,text,uuid,bigint)','private.privacy_queue_finish_operational(uuid,uuid,bigint)','private.privacy_queue_complete(uuid,uuid,bigint)','private.privacy_queue_fail(uuid,uuid,bigint,text,text)','private.privacy_queue_status()']
export const privacyRpcSignatures=ledger=>[67,68,69,70].includes(ledger)?[...queueSignatures,...managedSignatures]:[63,64,66].includes(ledger)?[...signatures,...managedSignatures]:[]
export async function cloudPrivacyConfig(env,mode,read=readFile){
  let endpoint
  try{endpoint=databaseEndpoint({host:env.BEYUNO_PRIVACY_DB_HOST,user:env.BEYUNO_PRIVACY_DB_USER,mode:env.BEYUNO_PRIVACY_DB_CONNECTION_MODE,port:env.BEYUNO_PRIVACY_DB_PORT},'beyuno_privacy_login')}catch{throw Error('CLOUD_PRIVACY_CONFIGURATION_REJECTED')}
  if(!['--inspect','--process','--process-queue'].includes(mode)||typeof env.BEYUNO_PRIVACY_DB_PASSWORD!=='string'
   ||env.BEYUNO_PRIVACY_DB_PASSWORD.length<20||!isAbsolute(databaseCaPath(env.BEYUNO_PRIVACY_DB_CONNECTION_MODE,env.BEYUNO_PRIVACY_DB_CA_FILE)??'')
   ||Object.keys(env).some(k=>/^PG|^(https?|all|no)_proxy$/i.test(k))
   ||env.NODE_TLS_REJECT_UNAUTHORIZED==='0'||env.NODE_USE_ENV_PROXY||env.NODE_EXTRA_CA_CERTS)throw Error('CLOUD_PRIVACY_CONFIGURATION_REJECTED')
  if(mode==='--process'&&(!/^sb_secret_[A-Za-z0-9_-]+$/.test(env.BEYUNO_PRIVACY_AUTH_SECRET_KEY??'')
   ||!/^sb_secret_[A-Za-z0-9_-]+$/.test(env.BEYUNO_PRIVACY_STORAGE_SECRET_KEY??'')
   ||env.BEYUNO_PRIVACY_AUTH_SECRET_KEY===env.BEYUNO_PRIVACY_STORAGE_SECRET_KEY))throw Error('CLOUD_PRIVACY_SEPARATE_KEYS_REQUIRED')
  const ca=await read(databaseCaPath(env.BEYUNO_PRIVACY_DB_CONNECTION_MODE,env.BEYUNO_PRIVACY_DB_CA_FILE),'utf8')
  try{databaseTrust(ca,env.BEYUNO_PRIVACY_DB_CONNECTION_MODE)}catch{throw Error('CLOUD_PRIVACY_CA_REJECTED')}
  return {db:{...endpoint,password:env.BEYUNO_PRIVACY_DB_PASSWORD,
    ssl:{ca,rejectUnauthorized:true,servername:env.BEYUNO_PRIVACY_DB_HOST},connectionTimeoutMillis:5000,query_timeout:20000,
    application_name:'beyuno_cloud_privacy',options:'-c statement_timeout=15000 -c transaction_timeout=15000 -c lock_timeout=5000'},
    authKey:env.BEYUNO_PRIVACY_AUTH_SECRET_KEY,storageKey:env.BEYUNO_PRIVACY_STORAGE_SECRET_KEY}
}
const identitySql=`select current_database()='postgres' and current_user=$1 and session_user=$1 and current_setting('role')='none'
 and current_setting('server_version_num')::int between 170000 and 179999
 and exists(select 1 from pg_stat_ssl where pid=pg_backend_pid() and ssl)
 and exists(select 1 from pg_roles where rolname=$1 and rolcanlogin and not rolinherit and not rolsuper
  and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls)
 and exists(select 1 from pg_roles where rolname=$2 and not rolcanlogin and not rolinherit and not rolsuper
  and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls)
 and (select count(*)=1 and bool_and(r.rolname=$2 and not m.admin_option and not m.inherit_option and m.set_option)
  from pg_auth_members m join pg_roles r on r.oid=m.roleid where m.member=(select oid from pg_roles where rolname=$1))
 and not pg_has_role($1,$2,'USAGE')
 and not exists(select 1 from pg_auth_members where member=(select oid from pg_roles where rolname=$2))
 and not exists(select 1 from pg_namespace where nspname in('public','private','auth','storage')
  and (has_schema_privilege($1,oid,'CREATE') or has_schema_privilege($2,oid,'CREATE')))
 and not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname in('private','public','auth','storage') and c.relkind in('r','p','v','m','f')
  and (has_table_privilege($1,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   or has_table_privilege($2,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')))
 and not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private'
  and (has_function_privilege($1,p.oid,'EXECUTE') or (has_function_privilege($2,p.oid,'EXECUTE')
   and not(p.oid=any(array(select to_regprocedure(s)::oid from unnest($3::text[]) s))))))
 and (select count(*)=cardinality($3::text[]) and bool_and(p.prosecdef and pg_get_userbyid(p.proowner)='postgres'
  and 'search_path=""'=any(p.proconfig) and has_function_privilege($2,p.oid,'EXECUTE'))
  from unnest($3::text[]) s join pg_proc p on p.oid=to_regprocedure(s)) as verified`

export function createCloudPrivacyDatabase(client,requestValue){
  if(requestValue!==undefined&&!uuid(requestValue))throw Error('CLOUD_PRIVACY_REQUEST_REQUIRED')
  let request=requestValue,checked=false,locked=false,uncertain=false,active=false,job,ledger,managedScope,queueClaim
  client.on('error',()=>{uncertain=true})
  async function transaction(work,readOnly=true){
    if(uncertain||active)throw Error('CLOUD_PRIVACY_DATABASE_UNCONFIRMED')
    active=true;let commit=false
    try{
      await client.query(readOnly?'BEGIN READ ONLY':'BEGIN')
      const result=await work(client)
      if(uncertain)throw Error('connection')
      if(readOnly)await client.query('ROLLBACK')
      else{commit=true;const r=await client.query('COMMIT');if(r.command!=='COMMIT')throw Error('commit')}
      return result
    }catch(e){
      if(commit)uncertain=true
      try{await client.query('ROLLBACK')}catch{uncertain=true}
      if(uncertain)throw Error('CLOUD_PRIVACY_DATABASE_UNCONFIRMED')
      if(['42501','PT409'].includes(e.code))throw Error('database_'+e.code)
      throw Error('CLOUD_PRIVACY_DATABASE_REJECTED')
    }finally{active=false}
  }
  return {
    get job(){return job},
    get managedScope(){return managedScope},
    async managed(op,rid,cid,f,p,signal){
      if(!checked||!locked||![63,64,66,67,68,69,70].includes(ledger)||rid!==request||signal?.aborted||!['claim','current','record','finish','pending','authority_config','authority_record','auth_ready'].includes(op))throw Error('PMD_DATABASE_SCOPE')
      const value=await transaction(async c=>{
        if(signal?.aborted)throw Error('PMD_ABORTED')
        await c.query("SET LOCAL statement_timeout='5s';SET LOCAL lock_timeout='2s';SET LOCAL transaction_timeout='5s'")
        await c.query('SET LOCAL ROLE account_privacy_backend')
        const r=await c.query('select private.managed_photo_command($1::text,$2::uuid,$3::uuid,$4::bigint,$5::jsonb) as value',[op,rid,cid,f,JSON.stringify(p)])
        if(signal?.aborted||r.rows?.length!==1)throw Error('PMD_DATABASE_UNCONFIRMED')
        return r.rows[0].value
      },['current','authority_config'].includes(op))
      if(op==='claim')managedScope=value
      return value
    },
    async managedFinish(rid,cid,f){
      if(!checked||!locked||![63,64,66,67,68,69,70].includes(ledger)||rid!==request||cid!==managedScope?.claim||f!==managedScope?.fence)throw Error('PMD_DATABASE_SCOPE')
      return transaction(async c=>{await c.query("SET LOCAL statement_timeout='5s';SET LOCAL lock_timeout='2s';SET LOCAL transaction_timeout='5s'");await c.query('SET LOCAL ROLE account_privacy_backend');const r=await c.query('select private.managed_photo_finish_account($1::uuid,$2::uuid,$3::bigint) as value',[rid,cid,f]);if(r.rows?.length!==1)throw Error('PMD_DATABASE_UNCONFIRMED');return r.rows[0].value},false)
    },
    async check(){
      await transaction(async c=>{
        ledger=await checkLedger((...args)=>c.query(...args))
        const r=await c.query(identitySql,['beyuno_privacy_login','account_privacy_backend',privacyRpcSignatures(ledger)])
        if(r.rows?.length!==1||r.rows[0].verified!==true)throw Error('identity')
      })
      checked=true
    },
    async lock(){
      if(!checked||uncertain||locked)throw Error('CLOUD_PRIVACY_DATABASE_REJECTED')
      const r=await client.query('select pg_try_advisory_lock(2109,hashtext($1)) as locked',[request])
      if(r.rows?.length!==1||r.rows[0].locked!==true)throw Error('CLOUD_PRIVACY_REQUEST_BUSY')
      locked=true // Session lock lasts across external calls; client.end releases it.
    },
    async claimNext(){
      if(!checked||![67,68,69,70].includes(ledger)||request!==undefined||uncertain)throw Error('CLOUD_PRIVACY_QUEUE_SCOPE_REJECTED')
      const result=await transaction(async c=>{await c.query('SET LOCAL ROLE account_privacy_backend');const r=await c.query('select private.privacy_claim_next() as value');if(r.rows?.length!==1)throw Error('claim');return r.rows[0].value},false)
      if(result===null)return null
      if(!result||!uuid(result.request)||!uuid(result.claim)||!Number.isSafeInteger(result.fence)||result.fence<1||!Number.isInteger(result.attempt)||result.attempt<1||result.attempt>8)throw Error('CLOUD_PRIVACY_CLAIM_REJECTED')
      request=result.request;queueClaim={claim:result.claim,fence:result.fence};return result
    },
    async renewLease(){
      if(!checked||![67,68,69,70].includes(ledger)||!request||!queueClaim||uncertain)throw Error('CLOUD_PRIVACY_QUEUE_SCOPE_REJECTED')
      return transaction(async c=>{await c.query('SET LOCAL ROLE account_privacy_backend');const r=await c.query('select private.privacy_queue_renew($1::uuid,$2::uuid,$3::bigint) as value',[request,queueClaim.claim,queueClaim.fence]);return r.rows?.[0]?.value===true},false)
    },
    async queueComplete(){
      if(!checked||![67,68,69,70].includes(ledger)||!locked||!request||!queueClaim||uncertain||!job)throw Error('CLOUD_PRIVACY_QUEUE_SCOPE_REJECTED')
      return transaction(async c=>{await c.query('SET LOCAL ROLE account_privacy_backend');const r=await c.query('select private.privacy_queue_complete($1::uuid,$2::uuid,$3::bigint) as value',[request,queueClaim.claim,queueClaim.fence]);if(r.rows?.length!==1)throw Error('complete');return r.rows[0].value},false)
    },
    async queueFail({stage,failure}){
      if(!checked||![67,68,69,70].includes(ledger)||!request||!queueClaim||uncertain)throw Error('CLOUD_PRIVACY_QUEUE_SCOPE_REJECTED')
      const allowedStages=['request_validation','job_lookup','auth_soft_delete','storage_remove','physical_absence','object_verification','finish_operational']
      const allowedFailures=['dependency_unavailable','operation_unconfirmed','evidence_unconfirmed','database_unconfirmed']
      if(!allowedStages.includes(stage)||!allowedFailures.includes(failure))throw Error('CLOUD_PRIVACY_FAILURE_CODE_REJECTED')
      return transaction(async c=>{await c.query('SET LOCAL ROLE account_privacy_backend');const r=await c.query('select private.privacy_queue_fail($1::uuid,$2::uuid,$3::bigint,$4::text,$5::text) as value',[request,queueClaim.claim,queueClaim.fence,stage,failure]);if(r.rows?.length!==1)throw Error('failure');return r.rows[0].value},false)
    },
    async queueStatus(){
      if(!checked||![67,68,69,70].includes(ledger)||uncertain)throw Error('CLOUD_PRIVACY_QUEUE_SCOPE_REJECTED')
      return transaction(async c=>{await c.query('SET LOCAL ROLE account_privacy_backend');const r=await c.query('select private.privacy_queue_status() as value');if(r.rows?.length!==1)throw Error('status');return r.rows[0].value})
    },
    async call(name,...args){
      const arities={privacy_job:1,privacy_object_verified:2,privacy_finish_operational:1}
      if(!checked||uncertain||args[0]!==request||!Object.hasOwn(arities,name)||args.length!==arities[name])throw Error('CLOUD_PRIVACY_SCOPE_REJECTED')
      if(name==='privacy_finish_operational'&&(!locked||!job||job.quarantine_debt===true))throw Error('CLOUD_ERASURE_EVIDENCE_UNAVAILABLE')
      if([67,68,69,70].includes(ledger)&&!queueClaim)throw Error('CLOUD_PRIVACY_QUEUE_SCOPE_REJECTED')
      if(![67,68,69,70].includes(ledger)&&name!=='privacy_job'&&name!=='privacy_finish_operational')throw Error('CLOUD_PRIVACY_SCOPE_REJECTED')
      const value=await transaction(async c=>{
        await c.query('SET LOCAL ROLE account_privacy_backend')
        const fn=[67,68,69,70].includes(ledger)?({privacy_job:'privacy_queue_job',privacy_object_verified:'privacy_queue_object_verified',privacy_finish_operational:'privacy_queue_finish_operational'})[name]:name
        const values=[67,68,69,70].includes(ledger)?name==='privacy_object_verified'?[request,args[1],queueClaim.claim,queueClaim.fence]:[request,queueClaim.claim,queueClaim.fence]:[request]
        const casts=[67,68,69,70].includes(ledger)?name==='privacy_object_verified'?'$1::uuid,$2::text,$3::uuid,$4::bigint':'$1::uuid,$2::uuid,$3::bigint':name==='privacy_object_verified'?'$1::uuid,$2::text':'$1::uuid'
        const r=await c.query(`select private.${fn}(${casts}) as value`,values)
        if(r.rows?.length!==1)throw Error('result')
        return r.rows[0].value
      },name==='privacy_job')
      if(name==='privacy_job')job=value
      return value
    },
  }
}

// Operator-readable counts only. Existing SQL owns the scoped job and revocation.
// Even prior "verified" rows do not supply current managed-backend erasure proof.
export function managedErasureReport(job){
 if(!job||!['queued','retention_review'].includes(job.state)||!Array.isArray(job.objects)||job.objects.length>10000
  ||job.objects.some(o=>!o||!objectKey(o.key)||typeof o.verified!=='boolean')
  ||new Set(job.objects.map(o=>o.key)).size!==job.objects.length
  ||typeof job.quarantine_debt!=='boolean')throw Error('CLOUD_PRIVACY_SCOPE_REJECTED')
 const blocked=job.objects.length>0||job.quarantine_debt
 return {state:job.state,gallery_objects:job.objects.length,
  previously_recorded_verified:job.objects.filter(o=>o.verified).length,
  quarantine_debt:job.quarantine_debt,physical_erasure:'not_verified',erasure_complete:false,
  operational_processing:blocked?'blocked_pending_provider_evidence':'zero_photo_scope_only',
  required_evidence:blocked?['backend_partial_and_versioned_objects','provider_cleanup_completion','replica_cache_and_retention_coverage']:[],
  provider_requests:'not_dispatched',mutation:'not_dispatched'}
}

export function createCloudPrivacyAuth(key,scope,request=fetch){
  if(!/^sb_secret_[A-Za-z0-9_-]+$/.test(key??''))throw Error('CLOUD_PRIVACY_AUTH_KEY_REQUIRED')
  return {async softDelete(user){
    const job=scope()
    if(!job||!uuid(user)||job.user!==user||!['queued','retention_review'].includes(job.state)||job.objects.length!==0||job.quarantine_debt===true)throw Error('CLOUD_PRIVACY_SCOPE_REJECTED')
    const r=await request(`${cloud}/auth/v1/admin/users/${user}`,{method:'DELETE',headers:{apikey:key,'Content-Type':'application/json'},
      body:JSON.stringify({should_soft_delete:true}),redirect:'error',signal:AbortSignal.timeout(10000)})
    await r.body?.cancel()
    if(!r.ok)throw Error('CLOUD_AUTH_ERASURE_UNCONFIRMED')
  }}
}

// An API receipt is evidence of a provider request, not physical-byte erasure.
// The currently documented API has no completion attestation for backend cleanup,
// orphan versions/CDN/backups. No owner flag or 404 upgrades this to verified.
export function createManagedErasureGate(scope){
  return {async ready(){
    const job=scope()
    if(!job||!Array.isArray(job.objects))throw Error('CLOUD_PRIVACY_SCOPE_REJECTED')
    if(job.objects.length!==0||job.quarantine_debt===true)throw Error('CLOUD_ERASURE_EVIDENCE_UNAVAILABLE')
  },async absent(){throw Error('CLOUD_ERASURE_EVIDENCE_UNAVAILABLE')}}
}
export function createScopedStorageErasure(key,scope,request=fetch){
  if(!/^sb_secret_[A-Za-z0-9_-]+$/.test(key??''))throw Error('CLOUD_PRIVACY_STORAGE_KEY_REQUIRED')
  return {async remove(k){
    const job=scope()
    if(!job||!objectKey(k)||!job.objects.some(o=>o.key===k))throw Error('CLOUD_PRIVACY_SCOPE_REJECTED')
    const r=await request(cloud+'/storage/v1/object/private-profile-photos',{method:'DELETE',headers:{apikey:key,'Content-Type':'application/json'},
      body:JSON.stringify({prefixes:[k]}),redirect:'error',signal:AbortSignal.timeout(10000)})
    if(!r.ok){await r.body?.cancel();throw Error('CLOUD_STORAGE_DELETE_UNCONFIRMED')}
    const receipt=await boundedJson(r)
    if(!Array.isArray(receipt)||receipt.length!==1||receipt[0].name!==k)throw Error('CLOUD_STORAGE_DELETE_UNCONFIRMED')
    // Intentionally cannot return proof to privacy_object_verified. This adapter
    // is not reachable for photo jobs until the gate has a supported proof path.
    return {provider_acknowledged:true,physical_erasure_verified:false}
  }}
}
