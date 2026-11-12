import {RestrictedClient as Client} from './postgres.mjs'
import {readFile,readdir} from 'node:fs/promises'
import {hostedConfig,createHostedTransport} from '../hosted-matching/transport.mjs'
import {createMatchingBackend} from '../matching-backend-adapter.mjs'
import {iterateMatching} from '../matching-iteration.mjs'
import {decodeOperationalManifest} from '../hosted-matching/manifest.mjs'
import {hash,runBoundedSolver} from '../matching-worker-core.mjs'
import {checkLedger} from './ledger.mjs'
export async function serverlessSolverDigest(){
  const root=new URL('../../',import.meta.url),paths=[]
  async function walk(url,prefix){for(const e of await readdir(url,{withFileTypes:true})){if(e.isDirectory())await walk(new URL(e.name+'/',url),prefix+e.name+'/');else if(/\.(ts|js)$/.test(e.name))paths.push(prefix+e.name)}}
  await walk(new URL('src/matching/',root),'src/matching/')
  paths.push('src/onboarding/profile.ts','src/preferences/preferences.ts','scripts/matching-worker-core.mjs','scripts/matching-worker-solver.mjs','scripts/matching-iteration.mjs',
    'scripts/hosted-matching/manifest.mjs','scripts/serverless/matching.mjs','scripts/matching-oracle.mjs','tests/load-ts.mjs','package-lock.json')
  const sources=await Promise.all(paths.sort().map(async p=>[p,await readFile(new URL(p,root),'utf8')]))
  return hash(JSON.stringify({namespace:'beyuno-hosted-solver-v1',sources,runtime:{node:process.version,v8:process.versions.v8,platform:process.platform,arch:process.arch}}))
}
export async function runMatchingTick(env,{ClientClass=Client,configure=hostedConfig,iterate=iterateMatching,identity=serverlessSolverDigest,solve=runBoundedSolver,now=Date.now}={}){
  if(env.BEYUNO_MATCHING_ENABLED!=='owner-approved')return {status:'disabled',publication:'not_dispatched'}
  const deadline=now()+23000;let client,publicationMayHaveRun=false
  const release=env.BEYUNO_MATCHING_PUBLICATION_ENABLED==='owner-approved'
  try{
    const config=await configure(env);client=new ClientClass({...config,query_timeout:Math.min(config.query_timeout??8000,8000)})
    const transport=createHostedTransport(client);await client.connect();await transport.check()
    await client.query('BEGIN READ ONLY');try{await checkLedger((...a)=>client.query(...a),{requirePrivacy:true});await client.query('ROLLBACK')}catch{await client.query('ROLLBACK').catch(()=>{});throw Error('ledger')}
    const transaction=work=>{
      if(now()>=deadline)throw Error('budget_exhausted')
      return transport.transaction(c=>work({query:(...args)=>{if(now()>=deadline)throw Error('budget_exhausted');return c.query(...args)}}))
    }
    const backend=createMatchingBackend({transaction})
    // Source support only: both independent owner flags AND DB release seals
    // are required. Time, eligibility, ownership and publication stay in SQL.
    publicationMayHaveRun=release
    const result=await iterate({backend,root:null,release,identity,decode:decodeOperationalManifest,
      solve:data=>{const budget=Math.min(8000,deadline-now()-2000);if(budget<1)throw Error('solver_timeout');return solve(data,{timeoutMs:budget})}})
    if(transport.uncertain)throw Error('uncertain')
    if(!['disabled','waiting','busy','completed','failed','cancelled','recovery_pending','history_blocked','prepared','retryable_failure'].includes(result?.status))throw Error('protocol')
    if(result.pair_count!==undefined&&(!release||result.status!=='completed'||!Number.isSafeInteger(result.pair_count)||result.pair_count<0))throw Error('protocol')
    return {status:result.status,publication:result.pair_count!==undefined?'committed':'not_dispatched',...(result.pair_count!==undefined?{pair_count:result.pair_count}:{})}
  }catch{return {status:'unconfirmed',publication:publicationMayHaveRun?'unconfirmed':'not_dispatched',action:'inspect_durable_lease_no_automatic_replay'}}
  finally{await client?.end().catch(()=>{})}
}
