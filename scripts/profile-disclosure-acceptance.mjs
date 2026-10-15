// Owner-invoked local HTTP acceptance. No account/target arguments or credentials.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {beginFixture,authenticatedClient,finishFixture} from './chat-local-fixture.mjs'
import {enroll,prepareProfiles,checkDisclosure,fixtureAge} from './profile-disclosure-fixtures.mjs'
export function parseDisclosureCommand(args){
 if(args.length!==2||args[0]!=='--local-synthetic-disclosure'||args[1]!=='acceptance')throw Error('explicit_local_synthetic_disclosure_required')
}
async function main(){
 parseDisclosureCommand(process.argv.slice(2))
 const run=await beginFixture(),clients=[]
 let cleanup
 try{
  for(const account of run.pair)clients.push(await authenticatedClient(run,account))
  const args={p_conversation:run.match.conversation}
  assert.equal((await clients[0].rpc('get_conversation_disclosure',args)).error?.code,'42501')
  await prepareProfiles(run.f,run.match);await enroll(run.f)
  const counts=[0,0],age=await fixtureAge(run.match)
  for(const [a,b,level] of [[0,0,0],[3,2,1],[6,4,2],[9,6,3],[12,8,4]]){
   for(const [i,n] of [[0,a],[1,b]])while(counts[i]<n){
    assert.ok(!(await clients[i].rpc('send_message',{...args,p_body:'Hello!',p_request_id:randomUUID()})).error,'synthetic_send_failed');counts[i]++
   }
   for(const [i,c] of clients.entries()){
    const r=await c.rpc('get_conversation_disclosure',args)
    assert.ok(!r.error,'synthetic_disclosure_failed')
    checkDisclosure(r.data,level,{name:i?'River':'Sky',bio:i?'Quiet trails and books.':'Music and long walks.',age})
   }
   console.log(JSON.stringify({level,field_count:level<1?0:level===1?1:level===2?3:4,photo_access:false}))
  }
  assert.ok(!(await clients[1].rpc('revoke_profile_disclosure_enrollment')).error)
  for(const c of clients)assert.equal((await c.rpc('get_conversation_disclosure',args)).error?.code,'42501')
 }finally{
  try{for(const c of clients)await c.auth.signOut()}finally{cleanup=await finishFixture(run)}
 }
 console.log(JSON.stringify({manual_disclosure_passed:true,missing_and_revoked_denied:true,photos_hidden:true,synthetic_cleanup:cleanup.synthetic_cleanup,protected_accounts_unchanged:cleanup.protected_full_rows_unchanged,production_publication_enabled:false}))
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(()=>{
 console.error('Local synthetic disclosure acceptance failed safely. No credentials, identities, profile values or SQL are logged.');process.exitCode=1
})
