// Fixed metadata SQL only; no business RPC, Storage, Auth admin or publication.
import {timingSafeEqual} from 'node:crypto'
import {RestrictedClient,databaseEndpoint,databaseTrust} from '../serverless/postgres.mjs'
import {identitySql,failedAssertions} from '../login-diagnostic/identity.mjs'
import {checkLedger} from '../serverless/ledger.mjs'
import {databaseSecrets} from './secrets.mjs'
import {privacyRpcSignatures} from '../account-privacy/cloud.mjs'
import {emailIdentitySql} from '../serverless/safety-email.mjs'
const signatures={
 matching:['matching_automation_tick(uuid)','operational_claim(uuid,uuid,text)','operational_store(uuid,uuid,bigint,bigint,uuid,jsonb)','operational_publish(uuid,uuid,bigint,bigint,uuid)','operational_reconcile(uuid)','operational_finalize(uuid)','matching_record_failure(uuid,bigint,bigint,text)'],
 gallery:['photo_status(uuid)','photo_read(uuid)','photo_prepare(uuid,uuid,text,text,bigint,text,integer)','photo_apply(uuid,uuid)','photo_abort(uuid,uuid)','photo_debt(uuid,uuid)','photo_deleted(uuid,uuid,uuid)','photo_finish(uuid,uuid)','photo_recovery_list()','photo_gallery_status(uuid)','photo_gallery_read(uuid,integer)','photo_gallery_prepare(uuid,uuid,text,text,bigint,text,integer,jsonb)','photo_peer_gallery(uuid,uuid)','photo_peer_read(uuid,uuid,uuid)'],
 cleanup:['photo_ingress_maintenance(text,uuid,jsonb)'],
 push:['push_ready()','push_tick()','push_claim()','push_authorize(uuid,uuid)','push_result(uuid,uuid,text,integer)'],
 privacy:['privacy_job(uuid)','privacy_object_verified(uuid,text)','privacy_finish_operational(uuid)'],
 email:['safety_email_claim()','safety_email_finish(uuid,uuid,boolean)','safety_email_attempt(uuid,uuid,text)','safety_email_attempt_result(uuid,uuid,text,boolean)'],
}
// Only these fixed stages may leave the function. Never return error messages,
// SQL text, socket metadata, connection settings or provider exception objects.
export const readinessFailureStages=Object.freeze(['configuration','dns','connectivity','tls','authentication','transaction','identity','ledger','capability','role','rollback','disconnect'])
export async function edgeReadiness(req,kind,{get,ca,ClientClass=RestrictedClient,now=Date.now,expectedLedger}){
 const reply=(code,status,extra={})=>Response.json({code,business_dispatch:'not_reached',read_only:true,...extra},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
 const prefix='BEYUNO_EDGE_'+kind.toUpperCase()+'_READONLY_',token=get(prefix+'TOKEN'),expiry=Number(get(prefix+'EXPIRES_AT')),at=now()
 const provided=req.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
 if(req.method!=='POST'||req.headers.has('origin')||!provided||!/^[a-f0-9]{64}$/.test(token??'')||!Number.isSafeInteger(expiry)||expiry<=at||expiry>at+1800000||!timingSafeEqual(Buffer.from(token),Buffer.from(provided)))return reply('EDGE_READINESS_DENIED',403)
 if(req.body!==null){let text='';for await(const p of req.body){if(text.length+p.length>2)return reply('EDGE_READINESS_INPUT_REJECTED',400);text+=new TextDecoder().decode(p)}if(text!=='{}')return reply('EDGE_READINESS_INPUT_REJECTED',400)}
 let client,begun=false,broken=false,rollbackSent=false,disconnectSent=false
 let stage='configuration',failureStage,assertions,identity,capabilityCheck,cleanupFailed=false,verified=false
 try{
  const s=databaseSecrets(kind,get)
  identity={login:s.login,capability:s.role}
  if(s.mode!=='session'||typeof s.password!=='string'||s.password.length<20)throw Error()
  const db=databaseEndpoint(s,s.login);databaseTrust(ca,'session')
  client=new ClientClass({...db,password:s.password,ssl:{ca,rejectUnauthorized:true,servername:db.host},connectionTimeoutMillis:5000,query_timeout:5000,
   application_name:'beyuno_edge_readonly_'+kind,options:'-c statement_timeout=5000 -c lock_timeout=2000 -c transaction_timeout=10000'})
  client.on('error',()=>{broken=true});stage='connectivity';await client.connect()
  stage='transaction';begun=true;await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  stage='identity'
  const r=await client.query(identitySql,[s.login,s.role]);const failures=failedAssertions(r.rows)
  if(failures.length){assertions=failures;throw Error('EDGE_IDENTITY_REJECTED')}
  stage='ledger'
  const ledger=await checkLedger((...args)=>client.query(...args))
  if(expectedLedger!==undefined&&ledger!==expectedLedger)throw Error('EDGE_INSTALLED_LEDGER_REJECTED')
  stage='capability'
  const allowed=kind==='privacy'?privacyRpcSignatures(ledger):signatures[kind].map(x=>'private.'+x)
  capabilityCheck='query'
  const cap=await client.query(emailIdentitySql,[s.login,s.role,allowed])
  capabilityCheck='result_shape'
  if(cap.rows?.length!==1||typeof cap.rows[0].verified!=='boolean')throw Error()
  capabilityCheck='contract'
  if(cap.rows[0].verified!==true)throw Error()
  // The role is selected from immutable component configuration, never input.
  stage='role';await client.query('SET LOCAL ROLE '+s.role)
  const v=await client.query('select current_user=$1 and session_user=$2 as verified',[s.role,s.login])
  if(broken||v.rows?.length!==1||v.rows[0].verified!==true)throw Error()
  stage='rollback';rollbackSent=true;await client.query('ROLLBACK');begun=false
  if(broken)throw Error()
  stage='disconnect';disconnectSent=true;await client.end()
  if(broken)throw Error('EDGE_CONNECTION_BROKEN')
  verified=true
 }catch(error){
  const transport=stage==='connectivity'?client?.transportStage?.(error):undefined
  failureStage=readinessFailureStages.includes(transport)?transport:stage
 }
 finally{
  if(begun&&!rollbackSent){rollbackSent=true;try{await client.query('ROLLBACK');begun=false}catch{cleanupFailed=true;failureStage='rollback'}}
  if(client&&!disconnectSent){disconnectSent=true;try{await client.end()}catch{cleanupFailed=true;failureStage='disconnect'}}
 }
 if(verified&&!cleanupFailed)return reply('EDGE_CONNECTION_READONLY_VERIFIED',200,identity)
 return reply(assertions&&!cleanupFailed?'EDGE_READINESS_ASSERTION_FAILED':'EDGE_READINESS_UNCONFIRMED',503,
  {failure_stage:failureStage??'disconnect',...(failureStage==='capability'?{capability_check:capabilityCheck}:{}),cleanup:cleanupFailed||failureStage==='rollback'||failureStage==='disconnect'?'unconfirmed':client?'complete':'not_required',...(assertions?{failed_assertions:assertions}:{})})
}
