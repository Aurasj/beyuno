// Local owner orchestrates NEW registered fixtures. Member calls use actual ACLs.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {assertLocalDocker} from './matching-worker-local-db.mjs'
import {publicationFixture,cleanupPublicationFixture,setRelative,summaries,member,protectedData,assertClean,owner,q,auth,clockSql} from './matching-synthetic-publication-fixtures.mjs'
import {publishRound} from './matching-synthetic-publication.mjs'
export {member,owner,q,setRelative,protectedData,assertClean}
export const sendSql=(cid,body,key)=>`select public.send_message(${q(cid)},${body===null?'null':q(body)},${key===null?'null':q(key)});`
export const listSql=(cid,cursor=null,limit=50)=>`select public.list_messages(${q(cid)},${cursor===null?'null':q(cursor)},${limit===null?'null':Number(limit)});`
export async function send(user,cid,body,key=randomUUID()){return JSON.parse(await member(user,sendSql(cid,body,key)))}
export async function list(user,cid,cursor=null,limit=50){return validatePage(JSON.parse(await member(user,listSql(cid,cursor,limit))))}
export function validatePage(page) {
 assert.deepEqual(Object.keys(page).sort(),['messages','next_cursor'])
 assert.ok(Array.isArray(page.messages))
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
 assert.ok(page.next_cursor===null||uuid.test(page.next_cursor))
 for(const m of page.messages) {
  assert.deepEqual(Object.keys(m).sort(),['body','created_at','id','sender'])
  assert.ok(uuid.test(m.id)&&typeof m.body==='string'&&Number.isFinite(Date.parse(m.created_at)))
  assert.ok(['self','other'].includes(m.sender))
 }
 assert.equal(new Set(page.messages.map(m=>m.id)).size,page.messages.length)
 return page
}
export async function messagingFixture(work,options={}) {
 const f=await publicationFixture({dailyFixed:true,...options})
 try {
  await publishRound(f.round);f.matches=await summaries(f)
  return await work(f)
 }finally{await cleanupPublicationFixture(f.round)}
}
export async function assertMessagingClean(before) {
 await assertClean(before)
 assert.equal(await owner(`select (select count(*) from private.messages)+(select count(*) from private.conversation_message_counters);`),'0')
 assert.equal(await owner(`select tgenabled from pg_trigger where tgrelid='private.messages'::regclass and tgname='messaging_record_guard';`),'O')
}
export function parseMessagingCommand(args) {
 if(args.length!==2||args[0]!=='--synthetic-messaging'||args[1]!=='acceptance')throw Error('explicit_synthetic_messaging_acceptance_required')
}
export async function messagingAcceptance() {
 assertLocalDocker()
 const before=await protectedData();assert.equal(before.users.count,6)
 await messagingFixture(async f=>{
  assert.equal(f.matches.length,2);const [a,b]=f.matches
  const outside=f.users.find(u=>u!==a.low&&u!==a.high)
  assert.match((await member(a.low,sendSql(a.conversation,'Synthetic before activation',randomUUID()),true)).stderr,/42501/)
  await setRelative(f,'p.activation_at')
  const nonce=randomUUID(),one=await send(a.low,a.conversation,'Synthetic first message',nonce)
  await send(a.high,a.conversation,'Synthetic reply')
  await send(a.low,a.conversation,'Synthetic third message')
  assert.deepEqual(await send(a.low,a.conversation,'Synthetic first message',nonce),one)
  assert.match((await member(a.low,sendSql(a.conversation,'Synthetic conflicting retry',nonce),true)).stderr,/22023/)
  const first=await list(a.low,a.conversation,null,2),second=await list(a.low,a.conversation,first.next_cursor,2)
  assert.equal(first.messages.length,2);assert.equal(second.messages.length,1)
  assert.deepEqual(first.messages.map(m=>m.sender),['self','other'])
  assert.equal(new Set([...first.messages,...second.messages].map(m=>m.id)).size,3)
  assert.match((await member(outside,listSql(a.conversation),true)).stderr,/42501/)
  await owner(clockSql(f,'20:01',auth(a.low,`select public.block_matching_user(${q(a.high)},1,gen_random_uuid());`)))
  for(const u of [a.low,a.high])assert.match((await member(u,listSql(a.conversation),true)).stderr,/42501/)
  assert.match((await member(a.low,sendSql(a.conversation,'Synthetic first message',nonce),true)).stderr,/42501/)
  await send(b.low,b.conversation,'Synthetic separate conversation')
  await setRelative(f,"p.expires_at-interval '1 microsecond'")
  await send(b.high,b.conversation,'Synthetic before scheduled expiration')
  assert.equal(await owner(`select bool_and(expires_at=((r.round_date+1)+time '20:00') at time zone 'Europe/Bucharest') from private.daily_matches m join private.matching_rounds r on r.id=m.round_id where m.round_id=${q(f.round)};`),'t')
  await setRelative(f,'p.expires_at')
  assert.match((await member(b.low,sendSql(b.conversation,'Synthetic at expiration',randomUUID()),true)).stderr,/42501/)
  assert.match((await member(b.high,listSql(b.conversation),true)).stderr,/42501/)
 })
 await assertMessagingClean(before)
 return {manual_messaging_passed:true,synthetic_cleanup:true,protected_accounts:6,protected_fingerprints_unchanged:true,
  production_release_enabled:false,timing:'controlled private synthetic clock; next Bucharest calendar day 20:00',
  checks:['before_A','both_senders','ordering_pagination','idempotency','nonce_conflict','nonmember','block','daily_E','atomic_cleanup']}
}
async function main() {
 parseMessagingCommand(process.argv.slice(2));console.log(JSON.stringify(await messagingAcceptance(),null,2))
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{
 // Never forward SQL, fixture identities or message bodies.
 console.error(['explicit_synthetic_messaging_acceptance_required','remote_docker_override_rejected','local_docker_socket_required','unexpected_local_project'].includes(error.message)?error.message:'Synthetic messaging acceptance failed safely.');process.exitCode=1
})
