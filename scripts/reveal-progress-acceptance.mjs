// Owner-invoked ONLY. Actual local GoTrue accounts/JWTs and authenticated RPCs.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {beginFixture,authenticatedClient,finishFixture} from './chat-local-fixture.mjs'
export function parseRevealCommand(args) {
 if(args.length!==2||args[0]!=='--local-synthetic-reveal'||args[1]!=='acceptance')throw Error('explicit_local_synthetic_reveal_required')
}
async function main() {
 parseRevealCommand(process.argv.slice(2))
 const run=await beginFixture(),clients=[]
 let result
 try {
  for(const account of run.pair)clients.push(await authenticatedClient(run,account))
  const args={p_conversation:run.match.conversation},counts=[0,0]
  for(const [a,b,level] of [[0,0,0],[3,2,1],[6,4,2],[9,6,3],[12,8,4]]) {
   for(const [i,target] of [[0,a],[1,b]])while(counts[i]<target){
    const sent=await clients[i].rpc('send_message',{...args,p_body:'Hello!',p_request_id:randomUUID()})
    assert.ok(!sent.error,'synthetic_send_failed');counts[i]++
   }
   for(const [i,client] of clients.entries()) {
    const progress=await client.rpc('get_conversation_reveal_progress',args),disclosure=await client.rpc('get_conversation_disclosure',args)
    assert.ok(!progress.error,'synthetic_progress_read_failed')
    assert.equal(progress.data.unlocked_level,level)
    assert.deepEqual(progress.data.qualifying_messages,{total:a+b,self:i?b:a,other:i?a:b})
    // This progress-only fixture deliberately has no disclosure enrollment.
    assert.equal(disclosure.error?.code,'42501')
   }
   console.log(JSON.stringify({self:a,other:b,total:a+b,unlocked_level:level,personal_fields_returned:0,photo_access:false}))
  }
 }finally{
  try{for(const client of clients)await client.auth.signOut()}finally{result=await finishFixture(run)}
 }
 console.log(JSON.stringify({manual_reveal_acceptance_passed:true,synthetic_cleanup:result.synthetic_cleanup,
  protected_full_rows_unchanged:result.protected_full_rows_unchanged,production_release_enabled:false}))
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{
 if(error.message==='local_gateway_port_mismatch'||error.cause?.code==='ECONNREFUSED')console.error('Local Supabase API 127.0.0.1:55321 is unavailable. Restore its local port binding before retrying; this tool does not change network configuration.')
 console.error('Local synthetic reveal acceptance failed. No credentials, identities, message bodies or SQL are logged. Do not reset or remove unrelated data.');process.exitCode=1
})
