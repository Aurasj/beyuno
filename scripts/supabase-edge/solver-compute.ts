// Credential-free Netlify compute port. Its only configured key is PUBLIC.
// Private signing key and all database/API credentials remain in Supabase Edge.
import {createPublicKey,verify,createHash} from 'node:crypto'
import {solveMaximumMatching} from '../../src/matching/scalable-solver'
const hash=(v:string)=>createHash('sha256').update(v).digest('hex')
export function createSolverCompute(get:(key:string)=>string|undefined,{version,now=Date.now,solve=solveMaximumMatching,allowDraft=false,dispatchAllowed=true}:{version:string,now?:()=>number,solve?:typeof solveMaximumMatching,allowDraft?:boolean,dispatchAllowed?:boolean}){
 // Bounded instance-local abuse protection; SQL leases and response-ID binding
 // provide business idempotency across instances. This is not a global nonce DB.
 const used=new Map<string,number>()
 return async(req:Request,context?:{site?:{id?:string},deploy?:{id?:string,published?:boolean}})=>{
  const reply=(code:string,status:number,extra:object={})=>Response.json({code,...extra},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
  try{
   if(!dispatchAllowed)return reply('SOLVER_DISABLED',503)
   if(get('BEYUNO_SOLVER_COMPUTE_ENABLED')!=='owner-approved')return reply('SOLVER_DISABLED',503)
   const draft=allowDraft&&context?.site?.id==='00000000-0000-4000-8000-000000000017'&&context?.deploy?.published===false&&/^[a-f0-9]{24}$/.test(context?.deploy?.id??'')
   const allowed=req.url==='https://beyuno.example.invalid/.netlify/functions/beyuno-solver'||draft&&req.url===`https://${context?.deploy?.id}--beyuno.netlify.invalid/.netlify/functions/beyuno-solver`
   if(!allowed||req.method!=='POST'||req.headers.has('origin')||req.headers.get('content-type')!=='application/json')return reply('SOLVER_DENIED',403)
   const rawKey=JSON.parse(get('BEYUNO_SOLVER_PUBLIC_KEY')??'null')
   if(!rawKey||rawKey.kty!=='OKP'||rawKey.crv!=='Ed25519'||typeof rawKey.x!=='string'||Object.keys(rawKey).some(k=>!['kty','crv','x'].includes(k)))return reply('SOLVER_KEY_REJECTED',503)
   const parts:Uint8Array[]=[];let size=0
   for await(const part of req.body??[]){size+=part.length;if(size>512000)return reply('SOLVER_INPUT_REJECTED',413);parts.push(part)}
   const text=Buffer.concat(parts).toString(),signature=req.headers.get('x-beyuno-signature')??''
   if(!/^[A-Za-z0-9_-]{86}$/.test(signature)||!verify(null,Buffer.from(text),createPublicKey({key:rawKey,format:'jwk'}),Buffer.from(signature,'base64url')))return reply('SOLVER_DENIED',403)
   const job=JSON.parse(text),at=now()
   if(Object.keys(job).sort().join(',')!=='expires,graph,id,version'||job.version!==version||!/^[a-f0-9-]{36}$/.test(job.id)
    ||!Number.isSafeInteger(job.expires)||job.expires<=at||job.expires>at+30000)return reply('SOLVER_INPUT_REJECTED',400)
   const graph=job.graph
   if(!graph||Object.keys(graph).sort().join(',')!=='edges,vertices'||!Array.isArray(graph.vertices)||graph.vertices.length>128||!Array.isArray(graph.edges)||graph.edges.length>8128)return reply('SOLVER_INPUT_REJECTED',400)
   for(const [i,v]of graph.vertices.entries())if(Object.keys(v).sort().join(',')!=='id,recentMatchCount,waitingDays'||v.id!=='v'+String(i).padStart(4,'0')||!Number.isSafeInteger(v.waitingDays)||v.waitingDays<0||!Number.isInteger(v.recentMatchCount)||v.recentMatchCount<0||v.recentMatchCount>7)return reply('SOLVER_INPUT_REJECTED',400)
   const ids=new Set(graph.vertices.map((v:{id:string})=>v.id)),edges=new Set<string>()
   for(const edge of graph.edges){
    if(!Array.isArray(edge)||edge.length!==2||edge[0]===edge[1]||!ids.has(edge[0])||!ids.has(edge[1]))return reply('SOLVER_INPUT_REJECTED',400)
    const key=[...edge].sort().join(':');if(edges.has(key))return reply('SOLVER_INPUT_REJECTED',400);edges.add(key)
   }
   for(const [id,expiry]of used)if(expiry<=at)used.delete(id)
   if(used.has(job.id))return reply('SOLVER_REPLAY_DENIED',409)
   if(used.size>=1024)return reply('SOLVER_CAPACITY_REJECTED',429)
   used.set(job.id,job.expires)
   const result=solve(graph)
   return reply('SOLVER_COMPUTED',200,{id:job.id,version,graph_hash:hash(JSON.stringify(graph)),result})
  }catch{return reply('SOLVER_UNCONFIRMED',503)}
 }
}
