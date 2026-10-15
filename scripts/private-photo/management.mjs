import {createHash} from 'node:crypto'
export const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
export function createPhotoManagement({db,storage}){
  async function drain(u,rid){
    for(const a of await db('photo_debt',u,rid)){
      await storage.remove(a.key)
      await db('photo_deleted',u,rid,a.asset)
    }
    return db('photo_finish',u,rid)
  }
  async function recoverOne(u,rid){
    const state=await db('photo_abort',u,rid)
    if(['cleanup','aborting'].includes(state.state))return drain(u,rid)
    return state
  }
  return {
    async recover(){
      // Called after exclusive bind, before admitting any service requests.
      for(const op of await db('photo_recovery_list'))await recoverOne(op.user,op.request)
    },
    status:u=>db('photo_status',u),
    gallery:u=>db('photo_gallery_status',u),
    peerGallery:(u,cid)=>db('photo_peer_gallery',u,cid),
    async peerRead(u,cid,handle){
      const a=await db('photo_peer_read',u,cid,handle)
      const bytes=await storage.get(a.key)
      const current=await db('photo_peer_read',u,cid,handle)
      if(JSON.stringify(a)!==JSON.stringify(current)||bytes.length!==a.bytes||digest(bytes)!==a.hash)throw Error('photo_unavailable')
      Object.defineProperty(bytes,'peerVersion',{value:a.version})
      return bytes
    },
    async read(u,slot){
      const read=()=>slot===undefined?db('photo_read',u):db('photo_gallery_read',u,slot)
      const asset=await read()
      if(!asset)return null
      const bytes=await storage.get(asset.key)
      const current=await read()
      if(current?.asset!==asset.asset||bytes.length!==asset.bytes||digest(bytes)!==asset.hash)throw Error('photo_unavailable')
      Object.defineProperty(bytes,'photoRevision',{value:asset.revision})
      return bytes
    },
    async mutate(u,{requestId,hash,action,revision,bytes,gallery}){
      let prepared
      try{
        prepared=gallery
          ?await db('photo_gallery_prepare',u,requestId,hash,gallery.action,revision,bytes?digest(bytes):null,bytes?.length??null,JSON.stringify(gallery.details))
          :await db('photo_prepare',u,requestId,hash,action,revision,bytes?digest(bytes):null,bytes?.length??null)
        if(prepared.state==='committed')return prepared.result
        if(prepared.state==='cleanup')return (await drain(u,requestId)).result
        // In-flight retry cannot drive another execution. Startup recovery owns
        // interrupted pending operations; failed requests need a fresh request ID.
        if(prepared.state!=='new')throw Error('photo_conflict')
        if(action==='put'){
          await storage.put(prepared.key,bytes)
          const stored=await storage.get(prepared.key)
          if(digest(stored)!==digest(bytes))throw Error('photo_storage_unconfirmed')
        }
        await db('photo_apply',u,requestId)
        return (await drain(u,requestId)).result
      }catch(error){
        if(prepared?.state==='new'){
          // Handles lost DB acknowledgments: never delete an already-active asset.
          const recovered=await recoverOne(u,requestId)
          if(recovered.state==='committed')return recovered.result
        }
        throw error
      }
    },
  }
}
