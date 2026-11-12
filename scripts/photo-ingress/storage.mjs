const base='https://exampleprojectrefabc.supabase.co/storage/v1',bucket='private-photo-quarantine'
const valid=k=>typeof k==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.bin$/.test(k)
async function bounded(r,limit){
  const chunks=[];let size=0
  try{for await(const c of r.body){size+=c.length;if(size>limit)throw Error('limit');chunks.push(Buffer.from(c))}return Buffer.concat(chunks)}
  finally{for(const c of chunks)c.fill(0)}
}
export function createQuarantineStorage(secret,request=fetch){
  if(!/^sb_secret_[A-Za-z0-9_-]+$/.test(secret??''))throw Error('INGRESS_STORAGE_CONFIGURATION')
  async function call(key,options={}){
    if(!valid(key))throw Error('INGRESS_SCOPE_REJECTED')
    return request(base+'/object/'+bucket+'/'+key,{...options,headers:{apikey:secret,...options.headers},redirect:'error',signal:AbortSignal.timeout(5000)})
  }
  async function json(r){const bytes=await bounded(r,16384);try{return JSON.parse(bytes.toString())}finally{bytes.fill(0)}}
  return {
    async check(){
      const r=await request(base+'/bucket/'+bucket,{headers:{apikey:secret},redirect:'error',signal:AbortSignal.timeout(5000)})
      if(!r.ok){await r.body?.cancel();throw Error('INGRESS_STORAGE_UNCONFIRMED')}
      const b=await json(r)
      if(b.id!==bucket||b.public!==false||Number(b.file_size_limit)!==2500028||JSON.stringify(b.allowed_mime_types)!=='["application/octet-stream"]')throw Error('INGRESS_STORAGE_CONFIGURATION')
    },
    async put(key,bytes){
      if(!Buffer.isBuffer(bytes)||bytes.length<29||bytes.length>2500028)throw Error('INGRESS_CHUNK_REJECTED')
      const r=await call(key,{method:'POST',body:bytes,headers:{'Content-Type':'application/octet-stream','x-upsert':'false','cache-control':'no-store'}})
      const ok=r.ok;await r.body?.cancel();if(!ok)throw Error('INGRESS_STORAGE_UNCONFIRMED')
    },
    async get(key){
      const r=await call(key)
      if(!r.ok||r.headers.get('content-type')?.split(';')[0]!=='application/octet-stream'){await r.body?.cancel();throw Error('INGRESS_STORAGE_UNCONFIRMED')}
      return bounded(r,2500028)
    },
    async remove(key){
      if(!valid(key))throw Error('INGRESS_SCOPE_REJECTED')
      const r=await request(base+'/object/'+bucket,{method:'DELETE',headers:{apikey:secret,'Content-Type':'application/json'},body:JSON.stringify({prefixes:[key]}),redirect:'error',signal:AbortSignal.timeout(5000)})
      if(!r.ok){await r.body?.cancel();throw Error('INGRESS_STORAGE_UNCONFIRMED')}
      const result=await json(r)
      if(!Array.isArray(result)||result.length>1||result.some(x=>x.name!==key))throw Error('INGRESS_STORAGE_UNCONFIRMED')
    },
    async absent(key){
      const r=await call(key)
      if(![400,404].includes(r.status)){await r.body?.cancel();return false}
      const v=await json(r)
      // API-level absence only. A generic gateway 404/empty body is not evidence.
      return String(v.statusCode)==='404'||['NoSuchKey','not_found'].includes(v.code)
    },
  }
}
