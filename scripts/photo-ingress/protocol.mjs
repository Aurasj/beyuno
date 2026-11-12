// The protocol owns no credentials or timers; database ports supply atomic fences.
import {randomUUID} from 'node:crypto'
import {processPhoto} from '../private-photo/processor.mjs'
import {createPhotoManagement,digest} from '../private-photo/management.mjs'
import {MAX_ORIGINAL,CHUNK_BYTES,LEASE_MS} from './crypto.mjs'
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const live=(job,actor,now)=>job.user===actor.user&&job.session===actor.session&&now<job.expires
const publicState=job=>({upload:job.id,state:job.state,cleanup:job.cleanup,expires_at:job.expires,
  received:job.chunks.map(c=>c.state==='received'),physical_erasure_verified:false})
export function createPhotoIngress({authenticate,journal,quarantine,keys,processedStorage,processor=processPhoto,now=Date.now}){
  async function actor(token){const a=await authenticate(token);if(!a||!uuid(a.user)||!uuid(a.session))throw Error('INGRESS_SESSION_REJECTED');return a}
  async function owned(token,id){
    const a=await actor(token),j=await journal.read(id,a)
    if(!j||j.user!==a.user||j.session!==a.session)throw Error('INGRESS_SCOPE_REJECTED')
    return {a,j}
  }
  async function cleanup(id){
    // Exact journal keys only. Operator cleanup does not need a revoked user's
    // token, decrypt data, or traverse/list a bucket. No physical proof claimed.
    const job=journal.cleanupClaim?await journal.cleanupClaim(id):await journal.read(id)
    if(!job||!['committed','cancelled','failed','uncertain','expired'].includes(job.state))return
    let pending=false
    for(const c of job.chunks){
      if(c.state==='empty')continue
      try{
        await quarantine.remove(c.key)
        const absent=await quarantine.absent(c.key)
        // An unacknowledged PUT can still arrive after a DELETE/404. Preserve
        // debt until an operator establishes that write's final outcome.
        if(absent!==true||c.state!=='received')pending=true
      }catch{pending=true}
    }
    await journal.cleanup(id,pending?'uncertain':'acknowledged_absent',job.cleanupToken)
  }
  async function terminal(id,state){await journal.terminate(id,state);await cleanup(id)}
  return {
    async reserve(token,spec){
      const a=await actor(token)
      if(!spec||Object.keys(spec).sort().join(',')!=='action,hash,hashes,id,revision,slot,total'
        ||!uuid(spec.id)||!Number.isInteger(spec.total)||spec.total<1||spec.total>MAX_ORIGINAL
        ||!hash(spec.hash)||!Array.isArray(spec.hashes)||spec.hashes.length!==Math.ceil(spec.total/CHUNK_BYTES)||!spec.hashes.every(hash)
        ||!Number.isSafeInteger(spec.revision)||spec.revision<0||!['add','replace'].includes(spec.action)||![1,2,3].includes(spec.slot))throw Error('INGRESS_INPUT_REJECTED')
      const created=journal.time?await journal.time(a):now()
      const job={...structuredClone(spec),user:a.user,session:a.session,created,expires:created+LEASE_MS,
        state:'uploading',fence:0,cleanup:'not_required',photoHash:null,result:null,
        chunks:spec.hashes.map(()=>({key:randomUUID()+'.bin',state:'empty',cipherHash:null}))}
      job.wrapped=keys.wrap(job)
      // Atomic reservation checks account eligibility, gallery revision, one
      // active/debt reservation per user and exact immutable replay parameters.
      const stored=await journal.reserve(job)
      return publicState(stored)
    },
    async status(token,id){const {j}=await owned(token,id);return publicState(j)},
    async chunk(token,id,index,input){
      const {a,j}=await owned(token,id)
      if(!live(j,a,now())){await terminal(id,'expired');throw Error('INGRESS_EXPIRED')}
      if(j.state!=='uploading'||![0,1].includes(index)||index>=j.chunks.length||!Buffer.isBuffer(input)
        ||input.length!==Math.min(CHUNK_BYTES,j.total-index*CHUNK_BYTES)||digest(input)!==j.hashes[index])throw Error('INGRESS_CHUNK_REJECTED')
      await journal.consume(id,a,now())
      const old=j.chunks[index]
      let packet
      try{
        if(old.state!=='empty'){
          // Reconciliation is read-only at the provider. Never resend an
          // uncertain PUT, overwrite a chunk, or generate a new key on retry.
          packet=await quarantine.get(old.key)
          if(digest(packet)!==old.cipherHash)throw Error('INGRESS_TAMPERED')
          const plain=keys.decrypt(j,index,packet)
          try{if(digest(plain)!==j.hashes[index])throw Error('INGRESS_TAMPERED')}finally{plain.fill(0)}
        }else{
          packet=keys.encrypt(j,index,input)
          await journal.beginChunk(id,a,index,digest(packet),packet.length,now())
          // Required durable intent BEFORE dispatch. Provider writes must have
          // immutable keys, no upsert and the pending-migration Storage fence.
          await quarantine.put(old.key,packet)
          const stored=await quarantine.get(old.key)
          try{if(digest(stored)!==digest(packet))throw Error('INGRESS_TAMPERED')}finally{stored.fill(0)}
        }
        const current=await actor(token)
        await journal.received(id,current,index,digest(packet),now())
        return publicState(await journal.read(id,current))
      }catch(error){
        if(error.message==='INGRESS_TAMPERED')await terminal(id,'failed')
        else await journal.chunkUncertain(id,index)
        throw Error(error.message==='INGRESS_TAMPERED'?'INGRESS_TAMPERED':'INGRESS_CHUNK_UNCONFIRMED')
      }finally{packet?.fill(0)}
    },
    async finalize(token,id,{signal}={}){
      const {a,j}=await owned(token,id)
      if(j.state==='committed')return {result:j.result,...publicState(j)}
      if(!live(j,a,now())){await terminal(id,'expired');throw Error('INGRESS_EXPIRED')}
      const claim=await journal.claim(id,a,now()),parts=[]
      let input,output,commitStarted=false
      try{
        for(let index=0;index<claim.chunks.length;index++){
          const c=claim.chunks[index],packet=await quarantine.get(c.key)
          try{
            if(digest(packet)!==c.cipherHash)throw Error('INGRESS_TAMPERED')
            const plain=keys.decrypt(claim,index,packet)
            if(plain.length!==Math.min(CHUNK_BYTES,claim.total-index*CHUNK_BYTES)||digest(plain)!==claim.hashes[index]){plain.fill(0);throw Error('INGRESS_TAMPERED')}
            parts.push(plain)
          }finally{packet.fill(0)}
        }
        input=Buffer.concat(parts)
        if(input.length!==claim.total||digest(input)!==claim.hash)throw Error('INGRESS_TAMPERED')
        // Optional delegated processor receives the already-authorized claim;
        // the existing native processor ignores it. Claims never reach clients.
        output=await processor(input,{signal,claim})
        if(signal?.aborted)throw Error('INGRESS_INTERRUPTED')
        const current=await actor(token)
        await journal.assertProcessing(id,current,claim.fence,now())
        const h=digest(Buffer.concat([Buffer.from(`${claim.action}:${claim.revision}:slot:${claim.slot}:`),input]))
        await journal.photoIntent(id,current,claim.fence,h,now())
        const management=createPhotoManagement({
          // Production port must check ingress/session/fence and delegate to the
          // existing photo function INSIDE ONE SQL transaction, never check-then-write.
          db:async(name,...args)=>journal.photo(id,await actor(token),claim.fence,name,args,now()),
          storage:journal.storage?Object.fromEntries(['put','get','remove'].map(name=>[name,async(key,...args)=>{
            await journal.storage(id,await actor(token),claim.fence,name,key)
            return processedStorage[name](key,...args)
          }])):processedStorage,
        })
        commitStarted=true
        const result=await management.mutate(current.user,{requestId:id,hash:h,action:'put',revision:claim.revision,bytes:output,
          gallery:{action:claim.action,details:{slot:claim.slot}}})
        await journal.committed(id,current,claim.fence,result,now())
        await cleanup(id)
        return {result,...publicState(await journal.read(id,current))}
      }catch{
        // After photo intent/dispatch, an error is not rollback proof. The old
        // gallery may already be committed; never blindly republish or delete it.
        await terminal(id,commitStarted?'uncertain':'failed')
        throw Error(commitStarted?'INGRESS_PROCESSING_UNCONFIRMED':'INGRESS_PROCESSING_REJECTED')
      }finally{input?.fill(0);output?.fill(0);for(const p of parts)p.fill(0)}
    },
    async cancel(token,id){const {a,j}=await owned(token,id);if(j.state!=='committed')await terminal(id,'cancelled');return publicState(await journal.read(id,a))},
    // Operator-only port; no timer, public route, arbitrary bucket or global
    // photo recovery. The journal returns at most limit exact owned uploads.
    async reconcile({limit=10}={}){
      if(!Number.isInteger(limit)||limit<1||limit>20)throw Error('INGRESS_BATCH_REJECTED')
      const jobs=await journal.due(now(),limit)
      if(!Array.isArray(jobs)||jobs.length>limit)throw Error('INGRESS_BATCH_REJECTED')
      for(const job of jobs){
        if(['uploading','processing'].includes(job.state))await journal.terminate(job.id,job.state==='processing'?'uncertain':'expired')
        await cleanup(job.id)
      }
      return {inspected:jobs.length,physical_erasure_verified:false}
    },
    cleanup,
  }
}
