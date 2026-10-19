import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {loadTs} from './load-ts.mjs'
const {createSecondChanceService}=await loadTs('../src/daily/participation-settings.ts')
function fixture(){const state={value:{allow_second_chances:false,revision:3},id:'self',calls:[]};return{state,auth:{async getUser(){return{data:{user:{id:state.id}},error:null}}},rpc(name,args){state.calls.push({name,args});return{abortSignal(){return Promise.resolve({data:state.value,error:null})}}}}}
test('second-chance preference displays actual saved value, never a guessed default',async()=>{
 const client=fixture(),service=createSecondChanceService(client,'self');assert.deepEqual(await service.load(),{allowed:false,revision:3})
 client.state.value={allow_second_chances:'yes',revision:0};await assert.rejects(service.load())
})
test('second-chance setting uses existing revisioned RPC and cannot enroll matching',async()=>{
 const client=fixture(),service=createSecondChanceService(client,'self'),key=randomUUID()
 await service.save(true,3,key);assert.deepEqual(client.state.calls,[{name:'set_matching_second_chances',args:{allowed:true,expected_revision:3,request_id:key,disclosure_version:'second-chances-v1'}}])
 await assert.rejects(service.save(true,-1,key));assert.equal(client.state.calls.length,1)
})
test('changed identity denies preference reads and writes without RPC access',async()=>{
 const client=fixture(),service=createSecondChanceService(client,'self');client.state.id='other'
 await assert.rejects(service.load());await assert.rejects(service.save(false,0,randomUUID()));assert.equal(client.state.calls.length,0)
})
