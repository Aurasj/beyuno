import {cloudPhotoVerifier} from '../hosted-photo/auth.mjs'
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)
export function ingressVerifier(publicKey,request=fetch){
  const verify=cloudPhotoVerifier(publicKey,request)
  return async token=>{
    const user=await verify(token)
    if(!user)return null
    try{
      // Only decode AFTER Auth has verified this exact bearer. Never trust user
      // metadata or accept a client-supplied session. SQL checks auth.sessions again.
      const parts=token.split('.');if(parts.length!==3)return null
      const claims=JSON.parse(Buffer.from(parts[1],'base64url').toString('utf8'))
      if(claims.sub!==user||claims.role!=='authenticated'||!uuid(claims.session_id))return null
      return {user,session:claims.session_id}
    }catch{return null}
  }
}
