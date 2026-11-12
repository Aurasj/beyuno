// Server-only exact-key transport. No env reads, automatic retries or public URLs.
const base='https://exampleprojectrefabc.supabase.co/storage/v1'
const valid=o=>o&&['private-profile-photos','private-photo-quarantine'].includes(o.bucket)&&typeof o.key==='string'&&(o.bucket==='private-profile-photos'?/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.jpg$/:/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.bin$/).test(o.key)
const fail=()=>{throw Error('PMD_STORAGE_UNCONFIRMED')}
async function json(r){
 if(!/^application\/json(?:\s*;|$)/i.test(r.headers.get('content-type')??'')){await r.body?.cancel();fail()}
 const reader=r.body?.getReader();if(!reader)fail();let length=0;const parts=[]
 try{while(true){const v=await reader.read();if(v.done)break;length+=v.value.byteLength;if(length>16384){await reader.cancel();fail()}parts.push(v.value)}const all=new Uint8Array(length);let offset=0;for(const p of parts){all.set(p,offset);offset+=p.length}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(all))}
 catch{fail()}finally{reader.releaseLock()}
}
export function createManagedPhotoStorage({secret,verifyAuthority,request=fetch}){
 if(typeof secret!=='string'||!/^sb_secret_[A-Za-z0-9_-]+$/.test(secret)||typeof verifyAuthority!=='function')throw Error('PMD_STORAGE_CONFIGURATION_REJECTED')
 let authority=false
 async function call(path,{signal,...options}){if(!signal||signal.aborted)fail();return request(base+path,{...options,headers:{apikey:secret,...options.headers},redirect:'error',cache:'no-store',signal})}
 return {
  async verifyAuthority(job,{signal}){
   // Integration must verify the actual secret's full private-object authority;
   // merely possessing a bucket-readable browser key is not sufficient.
   authority=false;const evidence=await verifyAuthority(job,{signal});if(evidence?.authority_verified!==true||evidence?.positive_control_passed!==true)fail()
   for(const bucket of ['private-profile-photos','private-photo-quarantine']){
    const r=await call('/bucket/'+bucket,{signal,method:'GET'});if(r.status!==200){await r.body?.cancel();fail()}
    const b=await json(r);if(b?.id!==bucket||b.public!==false)fail()
   }
   authority=true;return {authority_verified:true,positive_control_passed:true}
  },
  async removeExact(o,{signal}){
   if(!authority||!valid(o))fail()
   const r=await call('/object/'+o.bucket,{signal,method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({prefixes:[o.key]})})
   if(!r.ok){await r.body?.cancel();fail()}
   const rows=await json(r)
   // An empty result is only accepted AFTER an authoritative typed absence check.
   // It acknowledges exact DELETE dispatch, not independent physical removal.
   if(!Array.isArray(rows)||rows.length>1||rows.some(row=>row?.name!==o.key))fail()
   return {provider_acknowledged:true,physical_erasure_verified:false}
  },
  async observeAbsence(o,{signal}){
   if(!authority||!valid(o))fail()
   const r=await call('/object/'+o.bucket+'/'+o.key,{signal,method:'GET'})
   if(![400,404].includes(r.status)){await r.body?.cancel();fail()}
   const value=await json(r)
   // No generic404, RLS denial, HTML fallback, missing/ambiguous fields or auth error
   // may be recast as object absence. Authority is independently checked above.
   const codes=[value?.code,value?.error].filter(v=>v!==undefined)
   const status=value?.statusCode??value?.httpStatusCode
   if(!value||!codes.length||codes.some(v=>!['NoSuchKey','not_found'].includes(v))||new Set(codes).size!==1
    ||(status!==undefined&&String(status)!=='404')||(status===undefined&&r.status!==404))fail()
   return {namespace_absent:true,semantics:'typed_authenticated_object_absence',physical_erasure_verified:false}
  }
 }
}
