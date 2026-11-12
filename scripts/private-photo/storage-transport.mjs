// Environment-neutral exact-key transport; no local policy/runtime imports.
import {BUCKET,MAX_BYTES} from './limits.mjs'
const validKey=key=>typeof key==='string'&&/^[a-f0-9-]{36}\.jpg$/.test(key)
// Fixed Cloud project only. Modern secret keys are API keys, never user JWTs.
export function createCloudPrivateStorage(key,request=fetch){
  if(typeof key!=='string'||!/^sb_secret_[A-Za-z0-9_-]+$/.test(key))throw Error('cloud_storage_key_required')
  return storageTransport('https://exampleprojectrefabc.supabase.co/storage/v1',{apikey:key},request)
}
export function storageTransport(BASE,headers,request){
  async function call(path,options={}){
    const r=await request(BASE+path,{...options,headers:{...headers,...options.headers},redirect:'error',signal:AbortSignal.timeout(5000)})
    if(!r.ok)throw Error('private_storage_unavailable')
    return r
  }
  function path(k){if(!validKey(k))throw Error('invalid_storage_key');return `/object/${BUCKET}/${k}`}
  return {
    async check(){
      const b=await (await call(`/bucket/${BUCKET}`)).json()
      if(b.id!==BUCKET||b.public!==false||Number(b.file_size_limit)!==MAX_BYTES||JSON.stringify(b.allowed_mime_types)!=='["image/jpeg"]')throw Error('private_bucket_contract')
    },
    async put(k,bytes){await call(path(k),{method:'POST',headers:{'Content-Type':'image/jpeg','x-upsert':'false','cache-control':'no-store'},body:bytes})},
    async get(k){
      const r=await call(path(k)),chunks=[];let size=0
      if(r.headers.get('content-type')?.split(';')[0]!=='image/jpeg')throw Error('private_storage_invalid')
      try{for await(const c of r.body){size+=c.length;if(size>MAX_BYTES)throw Error('private_storage_invalid');chunks.push(Buffer.from(c))}}
      catch{throw Error('private_storage_invalid')}
      return Buffer.concat(chunks)
    },
    async remove(k){
      path(k)
      await call(`/object/${BUCKET}`,{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({prefixes:[k]})})
      // Provider acknowledgment plus API absence only; not physical-erasure proof.
      const check=await request(BASE+path(k),{headers,redirect:'error',signal:AbortSignal.timeout(5000)})
      let absent=check.status===404
      if(check.status===400){try{const body=await check.json();absent=String(body.statusCode)==='404'||body.code==='NoSuchKey'}catch{/* unconfirmed */}}
      if(!absent)throw Error('private_storage_cleanup_unconfirmed')
    },
  }
}
