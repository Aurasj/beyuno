import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {loadTs} from './load-ts.mjs'
import {deliverSafetyEmails} from '../scripts/safety-email-boundary.mjs'
import {readTestTotals,safetyAcceptanceTests} from '../scripts/beyuno-safety-acceptance.mjs'
const {readSafetyCenter,readModerationQueue,readSafetyContext,createSafetyService,reportReasons}=await loadTs('../src/safety/safety-service.ts')
const id=randomUUID(),instant='2026-10-20T17:00:00Z'
test('owner acceptance has an explicit safe inventory and never counts skips as passes',()=>{
 assert.equal(safetyAcceptanceTests.length,8);assert.ok(safetyAcceptanceTests.every(p=>p.startsWith('tests/safety')))
 assert.deepEqual(readTestTotals('# tests 5\n# pass 3\n# fail 1\n# skipped 1\n# cancelled 0'),{tests:5,passed:3,failed:1,skipped:1,cancelled:0})
 assert.throws(()=>readTestTotals('missing totals'))
})
test('safe self decoder drops reporter identities, notes, evidence and undeclared Auth fields',()=>{
 const input={restricted:true,can_moderate:false,next_cursor:null,notices:[{id,event:'sanction',kind:'24h',expires_at:instant,independent_review:null,created_at:instant,reporter_id:'hidden',note:'hidden'}],sanctions:[{id,kind:'24h',state:'active',started_at:instant,expires_at:instant,appealed:false,email:'hidden'}],votes:'hidden'}
 const output=readSafetyCenter(input);assert.equal(JSON.stringify(output).includes('hidden'),false);assert.equal(output.sanctions[0].appealed,false)
 for(const invalid of [null,{}, {...input,restricted:'true'}, {...input,notices:Array(51).fill(input.notices[0])}])assert.throws(()=>readSafetyCenter(invalid))
})
test('moderation and context decoders permit only bounded case evidence, never profiles/photos',()=>{
 const value=readModerationQueue({reports:[{id,reason:'privacy',description:'Synthetic concern',created_at:instant,status:'new',revision:1,assigned_to_you:null,user_id:'hidden',photo:'hidden'}],appeals:[]})
 assert.equal(value.reports[0].assigned_to_you,false);assert.equal(JSON.stringify(value).includes('hidden'),false)
 const message={id,sequence:1,body:'Synthetic evidence',created_at:instant,speaker:'reporter',sender_id:'hidden',photo_url:'hidden'}
 assert.equal(JSON.stringify(readSafetyContext({messages:[message]})).includes('hidden'),false)
 assert.throws(()=>readSafetyContext({messages:Array(21).fill(message)}));assert.throws(()=>readSafetyContext({messages:[{...message,speaker:'moderator'}]}))
 assert.equal(new Set(reportReasons.map(x=>x[0])).size,7)
})
test('self-service transport verifies identity twice, derives no arbitrary target and uses durable requests',async()=>{
 const calls=[];let identity='self',checks=0
 const client={auth:{async getUser(){checks++;return{data:{user:{id:identity}},error:null}}},rpc(name,args){calls.push({name,args});return{async abortSignal(){return{data:{received:true},error:null}}}}}
 const service=createSafetyService(client,'self'),request=randomUUID(),signal=new AbortController().signal
 await service.report(id,'privacy','',request,signal)
 assert.deepEqual(calls,[{name:'submit_safety_report',args:{p_conversation:id,p_reason:'privacy',p_description:'',p_request_id:request}}]);assert.equal(checks,2)
 identity='another';await assert.rejects(service.report(id,'privacy','',request,signal));assert.equal(calls.length,1)
})
test('email boundary requires a backend, emits generic content and respects durable provider idempotency',async()=>{
 await assert.rejects(deliverSafetyEmails({}),/not_configured/)
 const job={id:randomUUID(),token:randomUUID(),to:'synthetic@fixture.invalid',template:'account_update',path:'/app/safety'},sent=[],finished=[]
 const result=await deliverSafetyEmails({claim:async()=>[job],finish:async(...args)=>finished.push(args),provider:{send:async value=>sent.push(value)}})
 assert.deepEqual(result,{claimed:1,delivered:1,failed:0,unconfirmed:0});assert.equal(sent[0].idempotencyKey,job.id);assert.equal(sent[0].subject.includes('ban'),false);assert.deepEqual(finished,[[job.id,job.token,true]])
 assert.equal(Object.keys(sent[0]).some(k=>/reason|reporter|evidence/.test(k)),false)
})
test('email failures never leak provider errors; lost acknowledgement remains unconfirmed for fenced retry',async()=>{
 const job={id:randomUUID(),token:randomUUID(),to:'synthetic@fixture.invalid',template:'account_update',path:'/app/safety'}
 let outcome
 const failed=await deliverSafetyEmails({claim:async()=>[job],finish:async(_id,_token,sent)=>{outcome=sent},provider:{send:async()=>{throw Error('private provider details')}}})
 assert.equal(outcome,false);assert.equal(failed.failed,1)
 const lost=await deliverSafetyEmails({claim:async()=>[job],finish:async()=>{throw Error('private database details')},provider:{send:async()=>{}}});assert.equal(lost.unconfirmed,1)
 await assert.rejects(deliverSafetyEmails({claim:async()=>[{...job,to:'unsafe\r\nheader'}],finish:async()=>{},provider:{send:async()=>{}}}),/invalid_private/)
})
