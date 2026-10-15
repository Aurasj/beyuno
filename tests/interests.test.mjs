import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {loadTs} from './load-ts.mjs'
const catalog=await loadTs('../src/profile/interests.ts')
const {readPeerDisclosure}=await loadTs('../src/chat/chat-contract.ts')
const {createInterestsService}=await loadTs('../src/profile/interests-service.ts')
test('36 stable neutral catalog IDs exactly match the SQL allowlist',async()=>{
 assert.equal(catalog.INTERESTS.length,36);assert.equal(new Set(catalog.INTERESTS.map(x=>x[0])).size,36)
 const sql=await readFile(new URL('../supabase/migrations/20261015030000_profile_interests.sql',import.meta.url),'utf8')
 const allowed=[...sql.match(/ids <@ array\[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)].map(m=>m[1])
 assert.deepEqual(allowed,catalog.INTERESTS.map(x=>x[0]));assert.equal(catalog.INTERESTS_LIMIT,8)
})
test('interest validator accepts empty and eight choices and rejects malformed/duplicate/unknown choices',()=>{
 assert.deepEqual(catalog.readInterestIds([]),[])
 assert.equal(catalog.readInterestIds(catalog.INTERESTS.slice(0,8).map(x=>x[0])).length,8)
 for(const ids of [null,{},['unknown'],['music','music'],[null],[[ 'music' ]],catalog.INTERESTS.slice(0,9).map(x=>x[0])])assert.throws(()=>catalog.readInterestIds(ids))
})
test('disclosure decoder requires actual eligible backend interests, drops hidden fields and disallows premature interests',()=>{
 const base={authorized:true,disclosure_enabled:true,policy_version:'automatic-profile-disclosure-v1',photo_access:false}
 assert.deepEqual(readPeerDisclosure({...base,unlocked_level:1,fields:{interests:['reading','hiking'],email:'hidden'}}).fields,{interests:['reading','hiking']})
 for(const [level,ids] of [[0,['music']],[1,['unknown']],[4,['music','music']],[2,{}]])assert.throws(()=>readPeerDisclosure({...base,unlocked_level:level,fields:{interests:ids}}))
})
test('interests service uses authenticated self-only RPCs, revision and two identity checks',async()=>{
 const calls=[];let checks=0
 const client={auth:{async getUser(){checks++;return {data:{user:{id:'self'}},error:null}}},rpc(name,args){calls.push([name,args]);return{async abortSignal(){return{data:{catalog_version:catalog.INTERESTS_VERSION,ids:['reading'],revision:1,hidden:'discard'},error:null}}}}}
 const service=createInterestsService(client,'self');assert.deepEqual(await service.save(['reading'],0),{catalog_version:catalog.INTERESTS_VERSION,ids:['reading'],revision:1})
 assert.deepEqual(calls,[['set_my_profile_interests',{p_ids:['reading'],p_expected_revision:0}]]);assert.equal(checks,2)
 client.auth.getUser=async()=>({data:{user:{id:'another'}},error:null});await assert.rejects(service.load());assert.equal(calls.length,1)
})
