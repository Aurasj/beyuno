export const cloud = 'https://exampleprojectrefabc.supabase.co'
const uuid = v => typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)
export async function boundedJson(response) {
  const chunks=[];let size=0
  try {
    for await(const c of response.body){size+=c.length;if(size>65536)throw Error('response_limit');chunks.push(c)}
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } finally {for(const c of chunks)c.fill(0)}
}
export function cloudPhotoVerifier(publicKey, request=fetch) {
  if(!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publicKey??''))throw Error('PHOTO_PUBLIC_KEY_REJECTED')
  return async token=>{
    if(typeof token!=='string'||!/^[-A-Za-z0-9._~]{1,4096}$/.test(token))return null
    const headers={apikey:publicKey,Authorization:`Bearer ${token}`}
    try {
      const userResponse=await request(cloud+'/auth/v1/user',{headers,redirect:'error',signal:AbortSignal.timeout(5000)})
      if(!userResponse.ok){await userResponse.body?.cancel();return null}
      const user=await boundedJson(userResponse)
      if(!uuid(user.id)||user.role!=='authenticated'||user.is_anonymous!==false||!user.email_confirmed_at)return null
      // M55 get_my_notifications -> push_actor checks signed JWT session_id in
      // auth.sessions + privacy/safety/onboarding. Pure read; no opt-in or lease.
      const session=await request(cloud+'/rest/v1/rpc/get_my_notifications',{
        method:'POST',headers:{...headers,'Content-Type':'application/json'},body:'{}',
        redirect:'error',signal:AbortSignal.timeout(5000),
      })
      if(!session.ok){await session.body?.cancel();return null}
      const value=await boundedJson(session)
      if(typeof value?.available!=='boolean'||typeof value.enabled!=='boolean'||typeof value.dismissed!=='boolean')return null
      return user.id
    }catch{return null}
  }
}
