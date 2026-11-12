// Controlled reference ports only. Not a production journal/Storage adapter.
import {randomBytes} from 'node:crypto'
import {createIngressKeys,CHUNK_BYTES} from '../../scripts/photo-ingress/crypto.mjs'
import {createPhotoIngress} from '../../scripts/photo-ingress/protocol.mjs'
import {digest} from '../../scripts/private-photo/management.mjs'
export const user='00000000-0000-4000-8000-000000000001',session='00000000-0000-4000-8000-000000000002',id='00000000-0000-4000-8000-000000000003'
export function ingressFixture({processor}={}){
  const rows=new Map(),objects=new Map(),processed=new Map(),photoOps=new Map(),events=[]
  let time=1000000,revision=0,enabled=true,deleted=false,putHook=async()=>{},removeFails=false,commitAckLost=false
  const actor={user,session},keys=createIngressKeys(randomBytes(32),{now:()=>time}),copy=v=>structuredClone(v)
  function authorized(j,a,t){if(!enabled||deleted||a.user!==j.user||a.session!==j.session||t>=j.expires)throw Error('INGRESS_SESSION_REJECTED')}
  function processing(j,a,f,t){
    authorized(j,a,t)
    const ownCommit=photoOps.get(j.id)?.state==='committed'&&photoOps.get(j.id).result.revision===revision
    if(j.state!=='processing'||j.fence!==f||t>=j.processingUntil||(j.revision!==revision&&!ownCommit))throw Error('INGRESS_CONFLICT')
  }
  const journal={
    async read(k){return rows.has(k)?copy(rows.get(k)):null},
    async reserve(j){
      authorized(j,actor,time)
      const old=rows.get(j.id)
      if(old){
        for(const field of ['id','user','session','hash','hashes','total','revision','action','slot'])if(JSON.stringify(old[field])!==JSON.stringify(j[field]))throw Error('INGRESS_CONFLICT')
        return copy(old)
      }
      if(j.revision!==revision)throw Error('INGRESS_CONFLICT')
      if([...rows.values()].some(r=>r.user===j.user&&(['uploading','processing','uncertain'].includes(r.state)||r.cleanup==='uncertain')))throw Error('INGRESS_BUSY')
      if([...rows.values()].filter(r=>r.user===j.user&&r.created>time-3600000).length>=10)throw Error('INGRESS_RATE_LIMIT')
      rows.set(j.id,{...copy(j),requests:0});return copy(j)
    },
    async consume(k,a,t){const j=rows.get(k);authorized(j,a,t);if(++j.requests>30)throw Error('INGRESS_RATE_LIMIT')},
    async beginChunk(k,a,i,h,size,t){
      const j=rows.get(k);authorized(j,a,t)
      if(j.state!=='uploading'||j.chunks[i].state!=='empty'||j.revision!==revision)throw Error('INGRESS_CONFLICT')
      Object.assign(j.chunks[i],{state:'writing',cipherHash:h,bytes:size});j.cleanup='pending';events.push('write_intent')
    },
    async received(k,a,i,h,t){
      const j=rows.get(k);authorized(j,a,t)
      if(j.state!=='uploading'||j.chunks[i].cipherHash!==h||j.revision!==revision)throw Error('INGRESS_CONFLICT')
      j.chunks[i].state='received'
    },
    async chunkUncertain(k,i){const j=rows.get(k);if(j.chunks[i].state==='writing')j.chunks[i].state='uncertain';j.cleanup='uncertain'},
    async claim(k,a,t){
      const j=rows.get(k);authorized(j,a,t)
      if(j.state!=='uploading'||j.chunks.some(c=>c.state!=='received')||j.revision!==revision)throw Error('INGRESS_CONFLICT')
      j.state='processing';j.fence++;j.processingUntil=Math.min(j.expires,t+30000);return copy(j)
    },
    async assertProcessing(k,a,f,t){processing(rows.get(k),a,f,t)},
    async photoIntent(k,a,f,h,t){processing(rows.get(k),a,f,t);rows.get(k).photoHash=h},
    async photo(k,a,f,name,args,t){
      const j=rows.get(k);processing(j,a,f,t)
      if(args[0]!==j.user||args[1]!==j.id)throw Error('INGRESS_SCOPE_REJECTED')
      events.push(name)
      if(name==='photo_gallery_prepare'){
        if(args[2]!==j.photoHash||args[4]!==revision)throw Error('INGRESS_CONFLICT')
        const old=photoOps.get(k)
        if(old?.state==='committed')return copy(old)
        const key=k+'.jpg';photoOps.set(k,{key,state:'pending'});return {state:'new',key}
      }
      if(name==='photo_apply'){
        const op=photoOps.get(k);if(!processed.has(op.key))throw Error('photo_storage_unconfirmed')
        revision++;op.state='committed';op.result={revision,has_photo:true,cleanup_pending:false};return {state:'cleanup'}
      }
      if(name==='photo_debt')return []
      if(name==='photo_finish'||name==='photo_abort')return copy(photoOps.get(k))
      throw Error('INGRESS_SCOPE_REJECTED')
    },
    async committed(k,a,f,result,t){
      // Real RPC must allow this exact committed receipt after its own revision
      // bump, while still checking session/account/lease/fence and receipt hash.
      const j=rows.get(k);authorized(j,a,t)
      if(j.state!=='processing'||j.fence!==f||t>=j.processingUntil||JSON.stringify(result)!==JSON.stringify(photoOps.get(k)?.result))throw Error('INGRESS_CONFLICT')
      j.state='committed';j.result=copy(result);j.wrapped=null
      if(commitAckLost)throw Error('lost journal acknowledgment')
    },
    async terminate(k,state){
      const j=rows.get(k);if(!j)return
      if(!['committed','uncertain'].includes(j.state))j.state=j.photoHash?'uncertain':state
      j.fence++;j.wrapped=null;j.cleanup='pending'
    },
    async cleanup(k,value){rows.get(k).cleanup=value;events.push('cleanup_'+value)},
    async due(t,limit){return [...rows.values()].filter(j=>j.cleanup==='uncertain'||(['uploading','processing'].includes(j.state)&&(t>=j.expires||t>=j.processingUntil||!enabled||deleted))||(['committed','cancelled','expired','failed','uncertain'].includes(j.state)&&j.cleanup==='pending')).slice(0,limit).map(copy)},
  }
  const quarantine={
    async put(k,b){events.push('put');await putHook(k,b);const j=[...rows.values()].find(r=>r.chunks.some(c=>c.key===k))
      if(!j||j.state!=='uploading'||!enabled||deleted||time>=j.expires)throw Error('late_write_fenced')
      objects.set(k,Buffer.from(b))
    },
    async get(k){if(!objects.has(k))throw Error('provider_missing_not_proof');return Buffer.from(objects.get(k))},
    async remove(k){events.push('remove');if(removeFails)throw Error('provider_unavailable');objects.delete(k)},
    async absent(k){return !objects.has(k)},
  }
  const processedStorage={async put(k,b){processed.set(k,Buffer.from(b))},async get(k){return Buffer.from(processed.get(k))},async remove(k){processed.delete(k)}}
  const deps={authenticate:async token=>enabled&&!deleted&&token==='valid'?copy(actor):null,journal,quarantine,keys,processedStorage,now:()=>time,...(processor?{processor}:{})}
  return {create:()=>createPhotoIngress(deps),deps,rows,objects,processed,photoOps,events,keys,
    spec(bytes,patch={}){return {id,total:bytes.length,hash:digest(bytes),hashes:Array.from({length:Math.ceil(bytes.length/CHUNK_BYTES)},(_,i)=>digest(bytes.subarray(i*CHUNK_BYTES,(i+1)*CHUNK_BYTES))),revision,action:'add',slot:1,...patch}},
    advance(ms){time+=ms},revoke(){enabled=false},changeSession(){actor.session='00000000-0000-4000-8000-000000000099'},changeRevision(){revision++},
    async deleteAccount(){deleted=true;for(const row of rows.values())await journal.terminate(row.id,'cancelled')},
    putHook(fn){putHook=fn},failCleanup(){removeFails=true},loseCommitAck(){commitAckLost=true},
  }
}
