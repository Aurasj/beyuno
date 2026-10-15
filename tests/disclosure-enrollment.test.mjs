import test from 'node:test'
import assert from 'node:assert/strict'
import {loadTs} from './load-ts.mjs'
const {DISCLOSURE_NOTICE:notice,DISCLOSURE_NOTICE_VERSION:version}=await loadTs('../src/profile/disclosure-notice.ts')
const {readDisclosureNotice,createDisclosureEnrollmentService}=await loadTs('../src/profile/disclosure-enrollment-service.ts')
const {memberRpc}=await loadTs('../src/profile/member-rpc.ts')
const status={notice_version:version,active:false,revision:0,accepted_at:null,revoked_at:null}
const bundle=()=>({notice_version:version,notice,preview:{interests:['reading'],first_name:'Demo',age:30,bio:'Fictional.'},eligible:true,token:'00000000-0000-4000-8000-000000000001',expires_at:'2099-01-01T00:00:00Z',enrollment:status})
test('versioned notice explains reciprocal milestones, automatic sharing, independent photo consent and withdrawal',()=>{
 assert.deepEqual(notice.milestones.map(m=>[m.total,m.each]),[[5,2],[10,4],[15,6],[20,8]])
 const text=JSON.stringify(notice);for(const word of ['automatically','no confirmation button','authorized participant','do not become public','contact details','precise locations','sensitive information','remember or save','both people','particular conversation','Pausing'])assert.ok(text.includes(word))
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
