import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {loadTs} from './load-ts.mjs'
const {DISCLOSURE_NOTICE:notice,DISCLOSURE_NOTICE_VERSION:version}=await loadTs('../src/profile/disclosure-notice.ts')
const {readDisclosureNotice,createDisclosureEnrollmentService}=await loadTs('../src/profile/disclosure-enrollment-service.ts')
const {memberRpc}=await loadTs('../src/profile/member-rpc.ts')
const status={notice_version:version,active:false,revision:0,accepted_at:null,revoked_at:null}
const bundle=()=>({notice_version:version,notice,preview:{interests:['reading'],first_name:'Demo',age:30,bio:'Fictional.'},eligible:true,token:'00000000-0000-4000-8000-000000000001',expires_at:'2099-01-01T00:00:00Z',enrollment:status})
test('versioned notice explains reciprocal milestones, automatic sharing, independent photo consent and withdrawal',()=>{
 assert.deepEqual(notice.milestones.map(m=>[m.total,m.each]),[[5,2],[10,4],[15,6],[20,8]])
 const text=JSON.stringify(notice);for(const word of ['automatically','no confirmation button','authorized participant','do not become public','contact details','precise locations','sensitive information','remember or save','private by default','both of you','current photos','withdraw your photo approval','future authorized photo access','Pausing'])assert.ok(text.includes(word))
 assert.ok(!text.includes('Photo sharing is not available yet'))
})
const historical=await readFile(new URL('../supabase/migrations/20261015040000_informed_disclosure_enrollment.sql',import.meta.url),'utf8')
const correction=await readFile(new URL('../supabase/pending-migrations/20261022020000_disclosure_photo_notice.sql',import.meta.url),'utf8')
function sqlFunction(sql,name){
 const escaped=name.replaceAll('.','\\.')
 const match=sql.match(new RegExp('create (?:or replace )?function '+escaped+'\\([^]*?\\$\\$;','i'))
 assert.ok(match,name);return match[0]
}
test('pending forward migration serves exactly the frontend v2 notice without rewriting v1',()=>{
 assert.equal(version,'profile-disclosure-notice-v2')
 assert.deepEqual(JSON.parse(correction.match(/select \$notice\$([^]*?)\$notice\$::jsonb/)[1]),notice)
 assert.match(sqlFunction(correction,'private.disclosure_notice_version'),/select 'profile-disclosure-notice-v2'::text/)
 assert.match(historical,/select 'profile-disclosure-notice-v1'::text/)
 assert.match(historical,/Photo sharing is not available yet/)
 assert.match(correction,/if private\.disclosure_notice_version\(\) is distinct from 'profile-disclosure-notice-v1'/)
})
test('v1 eligibility and cutoff evidence retain every existing policy, revocation and provenance check',()=>{
 for(const [name,oldCondition,newCondition] of [
  ['private.profile_disclosure_active','e.notice_version=private.disclosure_notice_version()',"e.notice_version in ('profile-disclosure-notice-v1','profile-disclosure-notice-v2')"],
  ['private.disclosure_revision_at','notice_version=private.disclosure_notice_version()',"notice_version in ('profile-disclosure-notice-v1','profile-disclosure-notice-v2')"],
 ]){
  const before=sqlFunction(historical,name)
  assert.equal(before.split(oldCondition).length,2)
  assert.equal(sqlFunction(correction,name),before.replace('create function','create or replace function').replace(oldCondition,newCondition))
 }
 // This exact two-version allowlist is not an arbitrary historical-version bypass.
 for(const match of correction.matchAll(/notice_version in \(([^)]+)\)/g))assert.equal(match[1],"'profile-disclosure-notice-v1','profile-disclosure-notice-v2'")
 assert.match(correction,/e\.revoked_at is null/)
 assert.match(correction,/e\.policy_version='automatic-profile-disclosure-v1'/)
 assert.match(correction,/e\.fixture_round=rid/)
 assert.match(correction,/admitted_at<t order by admitted_at desc,revision desc/)
})
test('correction changes only four existing functions, with no consent, photo, grant or publication writes',()=>{
 assert.deepEqual([...correction.matchAll(/^create or replace function ([a-z_.]+)\(/gm)].map(m=>m[1]),[
  'private.disclosure_notice_version','private.disclosure_notice','private.profile_disclosure_active','private.disclosure_revision_at',
 ])
 assert.doesNotMatch(correction,/^\s*(?:insert|update|delete|truncate|grant|revoke|alter|drop)\b/im)
 assert.doesNotMatch(correction,/^\s*create\s+(?!or replace function)/im)
 assert.match(correction,/^begin;/m);assert.match(correction,/^commit;\s*$/m)
 assert.match(correction,/select pg_advisory_xact_lock\(2101,1\)/)
 assert.doesNotMatch(correction,/production_enabled|clean_initialized|set_conversation_photo_approval|privacy_/)
 for(const name of ['private.profile_disclosure_active','private.disclosure_revision_at']){
  const fn=sqlFunction(correction,name)
  assert.match(fn,/language sql volatile security definer set search_path=''/)
 }
})
test('new enrollment keeps exact current-version, digest, preview and affirmative-token checks',async()=>{
 const rpc=await readFile(new URL('../supabase/migrations/20261015041000_profile_discovery_conflicts.sql',import.meta.url),'utf8')
 assert.match(rpc,/p_notice_version is distinct from private\.disclosure_notice_version\(\) or p_confirm is distinct from true/)
 assert.match(historical,/n\.notice_version<>private\.disclosure_notice_version\(\)/)
 assert.match(historical,/n\.notice_digest<>private\.worker_hash\(private\.disclosure_notice\(\)\)/)
 assert.match(historical,/n\.preview_digest<>private\.worker_hash\(private\.disclosure_preview\(u\)\)/)
 assert.match(historical,/n\.user_id is distinct from u or n\.used_at is not null or n\.expires_at<=clock_timestamp\(\)/)
 assert.doesNotMatch(correction,/create or replace function (?:public\.enroll_profile_disclosure|private\.profile_disclosure_enrollment_guard)/)
 const b=bundle(),oldNotice=JSON.parse(historical.match(/select '(\{"title"[^]*?)'::jsonb\$\$/)[1])
 for(const v of [{...b,notice_version:'profile-disclosure-notice-v1'},{...b,notice:oldNotice},{...b,notice_version:'profile-disclosure-notice-v3'}])assert.throws(()=>readDisclosureNotice(v))
})
test('reading an active preserved v1 enrollment does not accept v2 or submit another enrollment',async()=>{
 const record=Object.freeze({notice_version:'profile-disclosure-notice-v1',revision:7,accepted_at:'2026-10-15T00:00:00Z',revoked_at:null})
 const before=JSON.stringify(record),calls=[]
 const current={...status,active:true,revision:record.revision,accepted_at:record.accepted_at}
 const client={auth:{async getUser(){return{data:{user:{id:'self'}},error:null}}},rpc(name){
  calls.push(name);assert.equal(name,'get_profile_disclosure_notice')
  return{async abortSignal(){return{data:{...bundle(),enrollment:current},error:null}}}
 }}
 const service=createDisclosureEnrollmentService(client,'self'),b=await service.load()
 assert.equal(b.enrollment.active,true);assert.equal(b.enrollment.revision,7)
 await assert.rejects(service.enroll(b,'new-request'))
 assert.deepEqual(calls,['get_profile_disclosure_notice'])
 assert.equal(JSON.stringify(record),before);assert.equal(record.notice_version,'profile-disclosure-notice-v1')
})
test('notice parser rejects outdated/altered notices and invalid grants, stripping all extra private preview fields',()=>{
 const b=bundle(),parsed=readDisclosureNotice({...b,user_id:'hidden',preview:{...b.preview,birth_date:'hidden',email:'hidden',city:'hidden'}})
 assert.deepEqual(parsed.preview,b.preview);assert.doesNotMatch(JSON.stringify(parsed),/hidden|birth_date|email|city/)
 for(const v of [{...b,notice_version:'old'},{...b,notice:{...notice,paragraphs:['altered']}},{...b,token:null},{...b,eligible:false},{...b,enrollment:{...status,revision:-1}}])assert.throws(()=>readDisclosureNotice(v))
})
test('self-only enrollment service sends the exact notice grant, revision, confirmation and stable request ID',async()=>{
 const calls=[];let checks=0
 const client={auth:{async getUser(){checks++;return{data:{user:{id:'self'}},error:null}}},rpc(name,args){calls.push([name,args]);return{async abortSignal(){return{data:name==='get_profile_disclosure_notice'?bundle():{...status,active:true,revision:1,accepted_at:'2026-10-15T00:00:00Z'},error:null}}}}}
 const service=createDisclosureEnrollmentService(client,'self'),b=await service.load();await service.enroll(b,'request');await service.withdraw()
 assert.deepEqual(calls.map(x=>x[0]),['get_profile_disclosure_notice','enroll_profile_disclosure','revoke_profile_disclosure_enrollment'])
 assert.deepEqual(calls[1][1],{p_notice_version:version,p_notice_token:b.token,p_expected_revision:0,p_request_id:'request',p_confirm:true});assert.equal(checks,6)
 assert.ok(!JSON.stringify(calls).includes('user_id'));client.auth.getUser=async()=>({data:{user:{id:'other'}},error:null});await assert.rejects(service.load());assert.equal(calls.length,3)
})
test('ineligible or already enrolled profiles cannot submit through the service; errors are sanitized',async()=>{
 const service=createDisclosureEnrollmentService({auth:{async getUser(){return{data:{user:{id:'self'}},error:null}}},rpc(){return{async abortSignal(){return{data:null,error:{message:'private SQL'}}}}}},'self')
 for(const b of [{...bundle(),eligible:false},{...bundle(),enrollment:{...status,active:true}}])await assert.rejects(service.enroll(b,'request'))
 await assert.rejects(service.load(),e=>!e.message.includes('private SQL'))
})
test('bounded requests cannot begin a mutation after slow identity verification times out',async()=>{
 let resolve,calls=0;const user=new Promise(r=>{resolve=r})
 const client={auth:{getUser:()=>user},rpc(){calls++;return{async abortSignal(){return{data:{},error:null}}}}}
 await assert.rejects(memberRpc(client,'self','enroll_profile_disclosure',{},15))
 resolve({data:{user:{id:'self'}},error:null});await new Promise(r=>setImmediate(r));assert.equal(calls,0)
})
test('identity change after an RPC discards the result; errors never expose backend details',async()=>{
 let checks=0
 const client={auth:{async getUser(){return{data:{user:{id:++checks===1?'self':'other'}},error:null}}},rpc(){return{async abortSignal(){return{data:{hidden:'private'},error:null}}}}}
 await assert.rejects(memberRpc(client,'self','get_profile_disclosure_notice'),e=>!e.message.includes('private'));assert.equal(checks,2)
})
