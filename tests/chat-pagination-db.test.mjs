import test from 'node:test'
import assert from 'node:assert/strict'
import {messagingFixture,send,member,owner,q,setRelative,protectedData,assertMessagingClean} from '../scripts/messaging-acceptance.mjs'
import {psql} from '../scripts/matching-synthetic-publication-fixtures.mjs'
const older=(cid,cursor=null,limit=2,direction='older')=>`select public.list_messages(${q(cid)},${cursor?q(cursor):'null'},${limit},${q(direction)});`
test('reverse paging overload: registered synthetic member permissions and deterministic order',{skip:process.env.RUN_LOCAL_MATCHING_DB_TESTS!=='1',timeout:180000},async t=>{
 const before=await protectedData()
 await messagingFixture(async f=>{
  await setRelative(f,'p.activation_at');const [m,other]=f.matches,ids=[]
  for(let i=0;i<5;i++)ids.push((await send(i%2?m.high:m.low,m.conversation,`Synthetic page ${i}`)).id)
  await t.test('bounded latest page then older pages have no timestamp tie gaps or duplicate rows',async()=>{
   const p=JSON.parse(await member(m.low,older(m.conversation))),b=JSON.parse(await member(m.low,older(m.conversation,p.next_cursor))),c=JSON.parse(await member(m.low,older(m.conversation,b.next_cursor)))
   assert.deepEqual(p.messages.map(x=>x.id),ids.slice(3));assert.deepEqual(b.messages.map(x=>x.id),ids.slice(1,3));assert.deepEqual(c.messages.map(x=>x.id),ids.slice(0,1));assert.equal(c.next_cursor,null)
   for(const x of p.messages)assert.deepEqual(Object.keys(x).sort(),['body','created_at','id','sender'])
  })
  await t.test('original ascending RPC and explicit newer direction are unchanged',async()=>{
   const old=JSON.parse(await member(m.low,`select public.list_messages(${q(m.conversation)},null,2);`)),same=JSON.parse(await member(m.low,older(m.conversation,null,2,'newer')))
   assert.deepEqual(old,same);assert.deepEqual(old.messages.map(x=>x.id),ids.slice(0,2))
  })
  await t.test('foreign cursor, invalid direction/page, anonymous and nonmember reads rejected',async()=>{
   const outside=await send(other.low,other.conversation,'Synthetic foreign cursor')
   for(const sql of [older(m.conversation,outside.id),older(m.conversation,null,101),older(m.conversation,null,2,'invented')])assert.match((await member(m.low,sql,true)).stderr,/22023/)
   assert.match((await member(other.low,older(m.conversation),true)).stderr,/42501/)
   for(const role of ['anon','service_role','matching_shadow_worker'])assert.match((await psql(`set local role ${role};${older(m.conversation)}`,{role:null,raw:true})).stderr,/42501/)
  })
  await t.test('deadline and restriction checks reused, including exact E rejection',async()=>{
   await setRelative(f,'p.expires_at');assert.match((await member(m.low,older(m.conversation),true)).stderr,/42501/)
   assert.equal(await owner(`select proconfig @> array['search_path=""'] and prosecdef from pg_proc where oid='public.list_messages(uuid,uuid,integer,text)'::regprocedure;`),'t')
  })
 })
 await assertMessagingClean(before)
})
